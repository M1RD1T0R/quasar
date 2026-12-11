import { WebSocketServer } from 'ws';
import { one, many, query } from './db.mjs';
import { userFromToken } from './auth.mjs';
import { canCall, callerCard } from './calls.mjs';
import { makeCallToken, makeNativeCallToken, sendToUsers, verifyNativeCallToken } from './push.mjs';

let callActionResolver = null;

export function setCallActionResolver(fn) {
  callActionResolver = typeof fn === 'function' ? fn : null;
}

export async function resolveCallAction(claim, action) {
  if (!callActionResolver) return false;
  return callActionResolver(claim, action);
}

/**
 * Two socket modes on one endpoint:
 *   /ws?token=…&room=CODE  — full events for one conversation
 *   /ws?token=…            — "inbox": activity pings for every room the user is
 *                            in, plus personal events (friend requests, DMs)
 * The inbox is what makes unread badges and mention counts update instantly.
 */
export function attachRealtime(httpServer) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const roomSockets = new Map();   // roomId -> Set<ws>
  const userSockets = new Map();   // userId -> Set<ws>
  // Calls are peer-to-peer; this map only remembers who is talking to whom so
  // signalling can be relayed and a dropped socket can end the call cleanly.
  const activeCalls = new Map();   // callId -> { a, b, at, answered }
  const voiceRooms = new Map();    // roomId -> { code, participants: Map }
  const inviteLog = new Map();     // userId -> [timestamps]
  const deadCalls = new Map();     // callId -> ts, cancelled before the invite landed
  const dropTimers = new Map();    // userId -> timeout, grace period for a reconnect

  setCallActionResolver((claim, action) => {
    const call = activeCalls.get(claim.callId);
    if (!call) return false;
    const target = String(claim.userId);
    const caller = String(claim.callerId);
    const targetIsCallee = String(call.a) === caller && String(call.b) === target;
    if (!targetIsCallee) return false;
    if (action === 'decline' || action === 'missed') {
      activeCalls.delete(claim.callId);
      deadCalls.set(claim.callId, Date.now());
      for (const peer of userSockets.get(caller) || []) {
        send(peer, {
          type: 'call',
          action: 'decline',
          callId: claim.callId,
          from: target,
          reason: action === 'missed' ? 'missed' : 'declined',
        });
      }
    }
    return true;
  });

  const send = (ws, data) => {
    if (ws.readyState === 1) { try { ws.send(JSON.stringify(data)); } catch { /* closing */ } }
  };

  httpServer.on('upgrade', async (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return socket.destroy(); }
    if (url.pathname !== '/ws') return socket.destroy();

    const token = url.searchParams.get('token') || '';
    const nativeToken = url.searchParams.get('native_call_token') || '';
    const code = (url.searchParams.get('room') || '').toLowerCase();
    let user, room, inboxRooms = null;
    try {
      if (nativeToken) {
        const claim = await verifyNativeCallToken(nativeToken);
        const nativeUser = claim && await one(
          'SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL', [claim.userId]);
        if (!nativeUser) throw new Error('no native call session');
        user = { id: nativeUser.id };
      } else {
        user = await userFromToken(token);
      }
      if (!user) throw new Error('no session');
      if (code) {
        room = await one('SELECT id FROM rooms WHERE code=$1', [code]);
        if (!room) throw new Error('no room');
        if (!await one('SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [room.id, user.id])) {
          throw new Error('not a member');
        }
      } else {
        const rows = await many('SELECT room_id FROM room_members WHERE user_id=$1', [user.id]);
        inboxRooms = new Set(rows.map(r => String(r.room_id)));
      }
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }

    wss.handleUpgrade(req, socket, head, ws => {
      ws.roomId = room ? String(room.id) : null;
      ws.inboxRooms = inboxRooms;
      ws.userId = String(user.id);
      ws.userName = String(user.username || '');
      ws.userDisplayName = String(user.display_name || user.username || 'Someone');
      ws.userAvatar = user.avatar_key ? `/api/files/${user.avatar_key}` : '';
      ws.isAlive = true;

      // A socket that rotates (Netlify closes them after ~30 minutes) must not
      // kill a live call: the media is peer-to-peer and never noticed.
      clearTimeout(dropTimers.get(ws.userId));
      dropTimers.delete(ws.userId);

      if (ws.roomId) {
        if (!roomSockets.has(ws.roomId)) roomSockets.set(ws.roomId, new Set());
        roomSockets.get(ws.roomId).add(ws);
      } else {
        if (!userSockets.has(ws.userId)) userSockets.set(ws.userId, new Set());
        userSockets.get(ws.userId).add(ws);
        for (const [id, call] of activeCalls) {
          if (call.a !== ws.userId && call.b !== ws.userId) continue;
          const queued = call.pendingSignals;
          if (!queued || !queued.length) continue;
          const other = call.a === ws.userId ? call.b : call.a;
          for (const payload of queued) {
            send(ws, { type: 'call', callId: id, from: other, ...payload });
          }
          call.pendingSignals = [];
        }
      }

      if (ws.roomId) {
        query('UPDATE room_members SET last_seen=now() WHERE room_id=$1 AND user_id=$2', [room.id, user.id]).catch(() => {});
        broadcast(ws.roomId, { type: 'poke' });
      }
      send(ws, { type: 'hello', roomId: ws.roomId, inbox: !ws.roomId });

      ws.on('pong', () => { ws.isAlive = true; });
      ws.on('message', raw => {
        ws.isAlive = true;
        let data;
        // An SDP offer is a few kilobytes, so the frame limit is the payload cap.
        try { data = JSON.parse(String(raw).slice(0, 16_000)); } catch { return; }
        if (data && data.type === 'call' && !ws.roomId) { relayCall(ws, data); return; }
        if (data && typeof data.type === 'string' && data.type.startsWith('voice-') && ws.roomId) {
          relayRoomVoice(ws, data);
          return;
        }
        if (data && data.type === 'ping') {
          send(ws, { type: 'pong' });
          if (ws.roomId) {
            query(`UPDATE room_members SET last_seen=now()
                    WHERE room_id=$1 AND user_id=$2 AND last_seen < now() - interval '20 seconds'`,
              [ws.roomId, ws.userId]).catch(() => {});
          }
          query(`UPDATE users SET last_seen=now()
                  WHERE id=$1 AND last_seen < now() - interval '20 seconds'`, [ws.userId]).catch(() => {});
        }
        // The client asks for a refresh after joining/creating/leaving a room.
        // Re-read membership from the database rather than trusting the payload.
        if (data && data.type === 'watch' && !ws.roomId) {
          many('SELECT room_id FROM room_members WHERE user_id=$1', [ws.userId])
            .then(rows => { ws.inboxRooms = new Set(rows.map(r => String(r.room_id))); })
            .catch(() => {});
        }
      });
      ws.on('close', () => {
        leaveVoiceRoom(ws, true);
        // If the last window of this account went away, give it a moment to
        // come back (a reconnect, a page refresh) before ending the call.
        const stillOpen = userSockets.get(ws.userId);
        if (!stillOpen || stillOpen.size <= 1) {
          const who = ws.userId;
          clearTimeout(dropTimers.get(who));
          dropTimers.set(who, setTimeout(() => {
            dropTimers.delete(who);
            const live = userSockets.get(who);
            if (live && live.size) return;
            for (const [id, c] of activeCalls) {
              if (c.a !== who && c.b !== who) continue;
              activeCalls.delete(id);
              const other = c.a === who ? c.b : c.a;
              for (const peer of userSockets.get(other) || []) {
                send(peer, { type: 'call', action: 'end', callId: id, from: who, reason: 'disconnected' });
              }
            }
          }, 15_000));
        }
        if (ws.roomId) {
          const set = roomSockets.get(ws.roomId);
          if (set) { set.delete(ws); if (!set.size) roomSockets.delete(ws.roomId); }
          broadcast(ws.roomId, { type: 'poke' });
        }
        const mine = userSockets.get(ws.userId);
        if (mine) { mine.delete(ws); if (!mine.size) userSockets.delete(ws.userId); }
      });
      ws.on('error', () => { try { ws.close(); } catch { /* already gone */ } });
    });
  });

  /**
   * Call signalling. Only introductions travel here — the audio and the shared
   * screen go straight between the two browsers. Permission is checked once when
   * the call starts; after that both sides must already be in the call, which
   * keeps the ICE chatter free of database work.
   */
  async function relayCall(ws, data) {
    const from = ws.userId;
    const action = String(data.action || '').slice(0, 20);
    const callId = String(data.callId || '').slice(0, 40);
    const to = String(data.to || '').replace(/[^0-9]/g, '').slice(0, 19);
    if (!callId || !/^[A-Za-z0-9_-]{6,40}$/.test(callId) || !to || to === from) return;
    const reply = extra => send(ws, { type: 'call', callId, from: to, ...extra });
    const forward = extra => {
      for (const peer of userSockets.get(to) || []) send(peer, { type: 'call', callId, from, ...extra });
    };

    if (action === 'invite') {
      const now = Date.now();
      for (const [id, ts] of deadCalls) if (now - ts > 120_000) deadCalls.delete(id);
      if (deadCalls.has(callId)) return reply({ action: 'end', reason: 'cancelled' });
      const hits = (inviteLog.get(from) || []).filter(t => now - t < 60_000);
      if (hits.length >= 8 || (hits.length && now - hits[hits.length - 1] < 1500)) {
        return reply({ action: 'rejected', reason: 'rate' });
      }
      hits.push(now);
      inviteLog.set(from, hits);
      let allowed = false;
      try { allowed = await canCall(from, to); } catch { allowed = false; }
      if (!allowed) return reply({ action: 'rejected', reason: 'not-allowed' });
      const card = await callerCard(from).catch(() => null);
      if (!card) return reply({ action: 'rejected', reason: 'not-allowed' });
      activeCalls.set(callId, { a: from, b: to, at: now, answered: false, pendingSignals: [] });
      const invite = {
        action: 'invite',
        caller: { id: card.id, username: card.username, displayName: card.displayName, avatar: card.avatar },
        video: data.video === true,
        nativeCallToken: await makeNativeCallToken(to, from, callId, data.video === true, 300),
        callToken: await makeCallToken(to, from, callId, 180),
      };
      // The caller waits for this ack before sending offers: the invite takes a
      // database round trip, and an offer that overtook it would be rejected.
      reply({ action: 'invited' });
      const peers = userSockets.get(to);
      if (peers && peers.size) {
        forward(invite);
      } else {
        // Nobody has the app open: ring their phone with a full incoming-call screen.
        reply({ action: 'away' });
        sendToUsers([to], {
          kind: 'call',
          callId,
          callerId: card.id,
          callerName: card.displayName,
          callerAvatar: card.avatar,
          video: data.video === true,
          title: `${card.displayName} is calling you`,
          body: `${card.displayName} is calling you`,
          url: `/#/call/${callId}`,
          tag: `quasar-call-${callId}`,
          icon: card.avatar || '/icons/icon-192.png',
          mention: true,
        }, { ignoreLive: true }).catch(() => {});
      }
      return;
    }

    const call = activeCalls.get(callId);
    const mine = call && ((call.a === from && call.b === to) || (call.b === from && call.a === to));
    if (!mine) {
      if (action === 'end' || action === 'decline') deadCalls.set(callId, Date.now());
      return reply({ action: 'end', reason: 'gone' });
    }

    if (action === 'accept') { call.answered = true; return forward({ action: 'accept' }); }
    if (action === 'decline' || action === 'end') {
      activeCalls.delete(callId);
      return forward({ action, reason: String(data.reason || '').slice(0, 40) });
    }
    if (action === 'signal') {
      const payload = { action: 'signal' };
      if (data.sdp) payload.sdp = { type: String(data.sdp.type || '').slice(0, 20), sdp: String(data.sdp.sdp || '').slice(0, 12_000) };
      if (data.candidate && typeof data.candidate === 'object') {
        const c = data.candidate;
        payload.candidate = {
          candidate: String(c.candidate || '').slice(0, 1200),
          sdpMid: c.sdpMid == null ? null : String(c.sdpMid).slice(0, 40),
          sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
          usernameFragment: c.usernameFragment == null ? null : String(c.usernameFragment).slice(0, 80),
        };
      }
      if (!payload.sdp && !payload.candidate) return;
      const targetSockets = userSockets.get(to);
      if (!targetSockets || !targetSockets.size) {
        (call.pendingSignals ||= []).push(payload);
        return;
      }
      return forward(payload);
    }
    if (action === 'state') {
      return forward({
        action: 'state',
        muted: data.muted === true,
        sharing: data.sharing === true,
      });
    }
  }

  function voiceParticipant(ws) {
    return {
      id: ws.userId,
      username: ws.userName,
      displayName: ws.userDisplayName,
      avatar: ws.userAvatar || null,
    };
  }

  function broadcastVoicePresence(roomId) {
    const state = voiceRooms.get(String(roomId));
    if (!state) return;
    const participants = [...state.participants.values()];
    for (const peer of roomSockets.get(String(roomId)) || []) {
      send(peer, {
        type: 'voice-presence',
        channelCode: state.code,
        participants,
      });
    }
  }

  function leaveVoiceRoom(ws, notify = true) {
    if (!ws.voiceRoomId) return;
    const roomId = String(ws.voiceRoomId);
    const state = voiceRooms.get(roomId);
    ws.voiceRoomId = null;
    if (!state) return;
    const stillHere = [...(roomSockets.get(roomId) || [])]
      .some(peer => peer !== ws && String(peer.userId) === String(ws.userId));
    if (!stillHere) state.participants.delete(String(ws.userId));
    if (notify) broadcastVoicePresence(roomId);
    if (!state.participants.size) voiceRooms.delete(roomId);
  }

  async function relayRoomVoice(ws, data) {
    const action = String(data.action || '').slice(0, 20);
    const room = await one(
      'SELECT id, code, parent_code, channel_type FROM rooms WHERE id=$1', [ws.roomId]);
    if (!room || room.parent_code !== 'void-comet-33' || room.channel_type !== 'voice') return;
    const member = await one(
      'SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [room.id, ws.userId]);
    if (!member) return;
    const roomId = String(room.id);
    if (action === 'join') {
      const state = voiceRooms.get(roomId) || { code: room.code, participants: new Map() };
      state.code = room.code;
      state.participants.set(String(ws.userId), voiceParticipant(ws));
      voiceRooms.set(roomId, state);
      ws.voiceRoomId = roomId;
      broadcastVoicePresence(roomId);
      return;
    }
    const state = voiceRooms.get(roomId);
    if (!state || !state.participants.has(String(ws.userId))) return;
    if (action === 'leave') {
      leaveVoiceRoom(ws, true);
      return;
    }
    if (action === 'state') {
      const frame = {
        type: 'voice-state',
        channelCode: room.code,
        from: String(ws.userId),
        muted: data.muted === true,
        deafened: data.deafened === true,
      };
      for (const peer of roomSockets.get(roomId) || []) {
        if (peer !== ws) send(peer, frame);
      }
      return;
    }
    if (action !== 'signal') return;
    const to = String(data.to || '').replace(/[^0-9]/g, '').slice(0, 19);
    if (!to || to === String(ws.userId) || !state.participants.has(to)) return;
    const frame = {
      type: 'voice-signal',
      channelCode: room.code,
      from: String(ws.userId),
      to,
    };
    if (data.sdp && typeof data.sdp === 'object') {
      frame.sdp = {
        type: String(data.sdp.type || '').slice(0, 20),
        sdp: String(data.sdp.sdp || '').slice(0, 12000),
      };
    }
    if (data.candidate && typeof data.candidate === 'object') {
      const c = data.candidate;
      frame.candidate = {
        candidate: String(c.candidate || '').slice(0, 1200),
        sdpMid: c.sdpMid == null ? null : String(c.sdpMid).slice(0, 40),
        sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
        usernameFragment: c.usernameFragment == null ? null : String(c.usernameFragment).slice(0, 80),
      };
    }
    if (!frame.sdp && !frame.candidate) return;
    for (const peer of roomSockets.get(roomId) || []) {
      if (String(peer.userId) === to) send(peer, frame);
    }
  }

  /**
   * broadcast(roomId, event)         → room watchers + activity to inbox watchers
   * broadcast(null, event, userId)   → that user's inbox sockets only
   */
  function broadcast(roomId, event, userId = null) {
    if (userId) {
      const sockets = userSockets.get(String(userId));
      if (sockets) for (const ws of sockets) send(ws, event);
      return;
    }
    if (!roomId) return;
    const key = String(roomId);
    const set = roomSockets.get(key);
    if (set && set.size) for (const ws of set) send(ws, event);
    // Inbox watchers get a light ping, not the whole payload.
    for (const sockets of userSockets.values()) {
      for (const ws of sockets) {
        if (ws.inboxRooms && ws.inboxRooms.has(key)) send(ws, { type: 'activity', roomId: key });
      }
    }
  }

  const heartbeat = setInterval(() => {
    // A call nobody answered, or a socket that vanished, must not linger.
    const now = Date.now();
    for (const [id, c] of activeCalls) {
      const limit = c.answered ? 4 * 60 * 60_000 : 90_000;
      if (now - c.at > limit) activeCalls.delete(id);
    }
    for (const ws of wss.clients) {
      if (!ws.isAlive) { try { ws.terminate(); } catch { /* gone */ } continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* gone */ }
    }
  }, 25_000);

  return {
    broadcast,
    /** True when this account has the app open somewhere right now. */
    isOnline(userId) {
      const set = userSockets.get(String(userId));
      return !!(set && set.size);
    },
    close() {
      clearInterval(heartbeat);
      for (const t of dropTimers.values()) clearTimeout(t);
      dropTimers.clear();
      for (const ws of wss.clients) { try { ws.terminate(); } catch { /* gone */ } }
      try { wss.close(); } catch { /* already closed */ }
    },
  };
}
