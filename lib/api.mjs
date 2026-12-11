import { query, one, many, dbHealth } from './db.mjs';
import {
  hashPassword, verifyPassword, createSession, userFromToken, destroySession,
  destroyOtherSessions, checkThrottle, recordFailure, clearFailures, listSessions, revokeSession,
} from './auth.mjs';
import {
  json, fail, body, bearer, clientIp, publicUser, privateUser, setBroadcaster, hasRealtime, claimSiteOwner,
  push, pushUser, bumpRev, roomByCode, membership, sessionCookie, clearSessionCookie, withCookie, LIMITS,
  NITRO_FOR_ALL, holdsNitro, boostUnlockPending,
} from './core.mjs';
import {
  normUsername, normUsernameDisplay, usernameError, passwordError, normDisplayName, normEmoji, normColor,
} from './validate.mjs';
import * as social from './social.mjs';
import * as rooms from './rooms.mjs';
import * as msgs from './messages.mjs';
import * as files from './files.mjs';
import { storageHealth } from './storage.mjs';
import * as admin from './admin.mjs';
import * as calls from './calls.mjs';
import * as webpush from './push.mjs';
import * as fcm from './fcm.mjs';
import * as nativeReply from './native-reply.mjs';
import * as nativeCall from './native-call.mjs';
import crypto from 'node:crypto';

export { setBroadcaster };

/* ── auth ─────────────────────────────────────────────────────────────── */

async function signup(req, ctx) {
  const b = await body(req);
  const username = normUsername(b.username);
  const uErr = usernameError(b.username);
  if (uErr) return fail(uErr);
  const pErr = passwordError(b.password);
  if (pErr) return fail(pErr);

  const required = process.env.INVITE_CODE;
  if (required && String(b.inviteCode || '') !== required) {
    return fail('This QUASAR is invite-only. Ask the owner for the invite code.', 403);
  }
  if (await one('SELECT id FROM users WHERE username = $1', [username])) {
    return fail('That username is taken. Try another one.', 409);
  }

  const displayName = normDisplayName(b.displayName, username);
  const passwordHash = await hashPassword(String(b.password));
  let user;
  try {
    user = await one(
      `INSERT INTO users (username, username_display, password_hash, display_name, emoji, color, banner)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [username, normUsernameDisplay(b.username) || username, passwordHash, displayName,
       normEmoji(b.emoji), normColor(b.color), normColor(b.banner)]);
  } catch (err) {
    if (err.code === '23505') return fail('That username is taken. Try another one.', 409);
    throw err;
  }
  user = await admin.claimSiteStaff(await claimSiteOwner(user));
  const session = await createSession(user.id, req.headers.get('user-agent') || '', clientIp(req, ctx));
  return withCookie(json({
    token: session.token, expiresAt: session.expiresAt,
    user: privateUser(user), rooms: [], friends: await social.listFriends(user.id),
  }, 201), sessionCookie(session.token));
}

async function login(req, ctx) {
  const b = await body(req);
  const username = normUsername(b.username);
  const password = String(b.password ?? '');
  if (!username || !password) return fail('Enter your username and password.');

  const ip = clientIp(req, ctx);
  const keys = [`u:${username}`, `ip:${ip}`];
  for (const key of keys) {
    const t = await checkThrottle(key);
    if (t.blocked) return fail(`Too many attempts. Try again in ${Math.ceil(t.retryIn / 60)} minute(s).`, 429);
  }
  let user = await one('SELECT * FROM users WHERE username=$1 AND deleted_at IS NULL', [username]);
  const okPassword = user ? await verifyPassword(password, user.password_hash) : false;
  if (!user || !okPassword) {
    for (const key of keys) await recordFailure(key);
    return fail('Wrong username or password.', 401);
  }
  for (const key of keys) await clearFailures(key);
  // A banned account gets the reason and the expiry, not a silent wrong-password.
  const loginBan = await admin.activeBanFor(user.id, ip);
  if (loginBan) return json({ error: admin.banMessage(loginBan), banned: admin.banPayload(loginBan) }, 403);
  user = await admin.claimSiteStaff(await claimSiteOwner(user));
  await query('UPDATE users SET last_seen=now() WHERE id=$1', [user.id]);
  const session = await createSession(user.id, req.headers.get('user-agent') || '', clientIp(req, ctx));
  return withCookie(json({
    token: session.token, expiresAt: session.expiresAt, user: privateUser(user),
    rooms: await rooms.listRooms(user.id), friends: await social.listFriends(user.id),
  }), sessionCookie(session.token));
}

async function changePassword(req, user) {
  const b = await body(req);
  const pErr = passwordError(b.next);
  if (pErr) return fail(pErr);
  const row = await one('SELECT password_hash FROM users WHERE id=$1', [user.id]);
  if (!await verifyPassword(String(b.current ?? ''), row.password_hash)) {
    return fail('Your current password is not right.', 403);
  }
  await query('UPDATE users SET password_hash=$1 WHERE id=$2', [await hashPassword(String(b.next)), user.id]);
  if (b.signOutOthers) await destroyOtherSessions(user.id, bearer(req));
  return json({ ok: true });
}

async function me(req, user) {
  user = await admin.claimSiteStaff(await claimSiteOwner(user));
  const friends = await social.listFriends(user.id);
  return json({
    user: privateUser(user),
    rooms: await rooms.listRooms(user.id),
    friends,
    pendingCount: friends.incoming.length,
  });
}

async function exportData(req, user) {
  const messages = await many(
    `SELECT r.code AS room, m.body, m.created_at FROM messages m
       JOIN rooms r ON r.id=m.room_id
      WHERE m.user_id=$1 AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 5000`, [user.id]);
  const profile = privateUser(user);
  delete profile.prefs;
  return json({
    exportedAt: new Date().toISOString(),
    account: profile,
    friends: await social.listFriends(user.id),
    rooms: await rooms.listRooms(user.id),
    messages: messages.map(m => ({ room: m.room, body: m.body, ts: new Date(m.created_at).getTime() })),
  });
}

async function deleteAccount(req, user) {
  const b = await body(req);
  const row = await one('SELECT password_hash FROM users WHERE id=$1', [user.id]);
  if (!await verifyPassword(String(b.password ?? ''), row.password_hash)) {
    return fail('Enter your password to confirm.', 403);
  }
  // Soft-delete the account, scrub the profile, keep room history intact but
  // anonymised so other people's conversations do not break.
  await admin.softDeleteUser(user.id);
  return json({ ok: true });
}

/* ── router ───────────────────────────────────────────────────────────── */

export async function handle(req, ctx = {}) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  try {
    if (path === '/api/health') {
      // Always answers, even with no database, so it can be used to diagnose.
      const diag = await dbHealth();
      const storage = await storageHealth();
      return json({
        ok: diag.db === 'connected', name: 'QUASAR',
        realtime: hasRealtime(), users: diag.users ?? 0, ...diag, storage,
      }, diag.db === 'connected' ? 200 : 503);
    }
    /* Android app: proves the APK belongs to this site so it opens without an
       address bar. Paste the SHA-256 from PWABuilder into the Netlify variable
       ANDROID_CERT_FINGERPRINTS, then redeploy — no file editing needed. */
    if (path === '/.well-known/assetlinks.json' && method === 'GET') {
      const fingerprints = String(process.env.ANDROID_CERT_FINGERPRINTS || '')
        .split(/[\s,;]+/).map(v => v.trim().toUpperCase()).filter(v => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(v));
      const pkg = String(process.env.ANDROID_PACKAGE_NAME || 'app.netlify.quasar_chats.twa').trim();
      return json(fingerprints.length ? [{
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fingerprints },
      }] : []);
    }
    /* Site bans. An IP ban stops signup and login too, so a banned person
       cannot simply make a fresh account from the same connection. */
    const ip = clientIp(req, ctx);
    const ipBan = await admin.activeBanFor(null, ip);
    if (ipBan && (path.startsWith('/api/auth/') || path === '/api/health')) {
      if (path !== '/api/health') {
        return json({ error: admin.banMessage(ipBan), banned: admin.banPayload(ipBan) }, 403);
      }
    }
    if (path === '/api/auth/signup' && method === 'POST') return await signup(req, ctx);
    if (path === '/api/auth/login' && method === 'POST') return await login(req, ctx);
    if (path === '/api/push/native-reply' && method === 'POST') return await nativeReply.handle(req, ctx);
    if (path === '/api/push/call-action' && method === 'POST') return await nativeCall.handle(req, ctx);

    if (path === '/api/calls/config' && method === 'GET') {
      const nativeToken = req.headers.get('x-quasar-native-call-token') || '';
      if (nativeToken && await webpush.verifyNativeCallToken(nativeToken)) {
        return json(calls.iceConfig());
      }
    }

    const user = await userFromToken(bearer(req));
    if (!user) return fail('Please sign in again.', 401);

    const userBan = await admin.activeBanFor(user.id, ip);
    if (userBan) {
      // Sessions are kept so the answer is a clear 403 with the reason, and so
      // a timed ban lets them straight back in when it expires.
      return json({ error: admin.banMessage(userBan), banned: admin.banPayload(userBan) }, 403);
    }

    /* account */
    if (path === '/api/auth/logout' && method === 'POST') {
      await destroySession(bearer(req));
      return withCookie(json({ ok: true }), clearSessionCookie());
    }
    if (path === '/api/me' && method === 'GET') return await me(req, user);
    if (path === '/api/me/profile' && method === 'POST') return await social.updateProfile(req, user);
    if (path === '/api/me/prefs' && method === 'POST') return await social.updatePrefs(req, user);
    if (path === '/api/me/password' && method === 'POST') return await changePassword(req, user);
    if (path === '/api/me/export' && method === 'GET') return await exportData(req, user);
    if (path === '/api/me/delete' && method === 'POST') return await deleteAccount(req, user);
    if (path === '/api/me/sessions' && method === 'GET') return json({ sessions: await listSessions(user.id, bearer(req)) });
    if (path === '/api/me/sessions/revoke' && method === 'POST') {
      const b = await body(req);
      await revokeSession(user.id, b.id, bearer(req));
      return json({ ok: true });
    }

    /* owner & staff */
    if (path === '/api/admin/whoami' && method === 'GET') {
      return json({
        owner: admin.isOwner(user), staff: admin.isStaff(user),
        moderator: admin.isModerator(user), nitro: holdsNitro(user), boost: holdsNitro(user),
        canGiftNitro: admin.isModerator(user), canGiftBoost: admin.isModerator(user),
        canBan: admin.isModerator(user),
        canManageStaff: admin.isOwner(user),
        canDeleteUsers: admin.isModerator(user),
      });
    }
    if (path === '/api/admin/staff' && method === 'POST') return await admin.setStaff(req, user);
    if (path === '/api/admin/nitro' && method === 'POST') return await admin.setNitro(req, user);
    if (path === '/api/admin/nitro' && method === 'GET') return await admin.nitroRoster(req, user);
    if (path === '/api/admin/ban' && method === 'POST') return await admin.banUser(req, user, ip);
    if (path === '/api/admin/unban' && method === 'POST') return await admin.unbanUser(req, user);
    if (path === '/api/admin/bans' && method === 'GET') return await admin.listBans(req, user);
    const adminDeleteRoute = /^\/api\/admin\/users\/([A-Za-z0-9_]{3,20})\/delete$/.exec(path);
    if (adminDeleteRoute && method === 'POST') {
      return await admin.deleteAccountByStaff(req, user, adminDeleteRoute[1]);
    }

    /* push notifications */
    if (path === '/api/calls/config' && method === 'GET') return json(calls.iceConfig());
    if (path === '/api/calls/native-token' && method === 'POST') return await nativeCallToken(req, user);
    if (path === '/api/push/key' && method === 'GET') return await webpush.pushKey(req);
    if (path === '/api/push/subscribe' && method === 'POST') return await webpush.subscribe(req, user);
    if (path === '/api/push/unsubscribe' && method === 'POST') return await webpush.unsubscribe(req, user);
    if (path === '/api/push/devices' && method === 'GET') return await webpush.listSubscriptions(req, user);
    if (path === '/api/push/test' && method === 'POST') return await webpush.testPush(req, user);
    if (path === '/api/push/fcm/subscribe' && method === 'POST') return await fcm.subscribe(req, user);
    if (path === '/api/push/fcm/unsubscribe' && method === 'POST') return await fcm.unsubscribe(req, user);
    if (path === '/api/push/fcm/devices' && method === 'GET') return await fcm.listDevices(req, user);

    /* social */
    if (path === '/api/friends' && method === 'GET') return await social.friendsList(req, user);
    if (path === '/api/friends/request' && method === 'POST') return await social.friendRequest(req, user);
    if (path === '/api/friends/accept' && method === 'POST') return await social.friendAccept(req, user);
    if (path === '/api/friends/decline' && method === 'POST') return await social.friendRemove(req, user);
    if (path === '/api/friends/remove' && method === 'POST') return await social.friendRemove(req, user);
    if (path === '/api/friends/block' && method === 'POST') return await social.friendBlock(req, user);
    if (path === '/api/friends/unblock' && method === 'POST') return await social.friendUnblock(req, user);
    if (path === '/api/users/lookup' && method === 'GET') {
      const found = await one('SELECT * FROM users WHERE username=$1 AND deleted_at IS NULL',
        [normUsername(url.searchParams.get('username'))]);
      if (!found) return fail('No account with that username.', 404);
      return json({ user: publicUser(found) });
    }
    // Accept any casing: handles are displayed with the owner's capitalisation.
    const userRoute = /^\/api\/users\/([A-Za-z0-9_]{3,20})$/.exec(path);
    if (userRoute && method === 'GET') {
      return await social.userProfile(req, user, url, userRoute[1].toLowerCase());
    }

    /* rooms */
    if (path === '/api/rooms' && method === 'GET') return json({ rooms: await rooms.listRooms(user.id) });
    if (path === '/api/rooms' && method === 'POST') return await rooms.createRoom(req, user);
    if (path === '/api/rooms/join' && method === 'POST') return await rooms.joinRoom(req, user);
    if (path === '/api/dm' && method === 'POST') return await rooms.startDm(req, user);
    if (path === '/api/search' && method === 'GET') return await msgs.search(req, user, url);
    if (path === '/api/bookmarks' && method === 'GET') return await msgs.listBookmarks(req, user);

    /* BOOST: what it unlocks, and the real upload limits */
    if (path === '/api/nitro' && method === 'GET') {
      const limits = await files.uploadLimits(user).json();
      return json({
        enabled: holdsNitro(user),
        forEveryone: NITRO_FOR_ALL,
        gifted: !!user.has_nitro,
        canGift: admin.isModerator(user),
        canGiftBoost: admin.isModerator(user),
        boostUnlockPending: boostUnlockPending(user),
        messageChars: holdsNitro(user) ? LIMITS.message : 2000,
        emojiPerRoom: holdsNitro(user) ? Number(process.env.EMOJI_PER_ROOM || 200) : 50,
        emojiAnywhere: holdsNitro(user),
        bannerPicture: holdsNitro(user),
        animatedAvatar: holdsNitro(user),
        uploads: limits,
      });
    }
    if ((path === '/api/boost/unlock-seen' || path === '/api/nitro/unlock-seen') && method === 'POST') {
      await query(
        `UPDATE users SET boost_unlock_seen_at = now()
          WHERE id = $1
            AND has_nitro
            AND nitro_gifted_at IS NOT NULL
            AND (boost_unlock_seen_at IS NULL OR boost_unlock_seen_at < nitro_gifted_at)`,
        [user.id]);
      return json({ ok: true });
    }
    /* every custom emoji on the site, usable in any chat */
    if (path === '/api/emoji' && method === 'GET') {
      const rows = await many(
        `SELECT e.name, e.blob_key, r.code, r.name AS room_name
           FROM custom_emoji e JOIN rooms r ON r.id = e.room_id
          ORDER BY e.created_at, e.id LIMIT 2000`);
      const seen = new Set();
      const emoji = [];
      for (const r of rows) {
        if (seen.has(r.name)) continue;
        seen.add(r.name);
        emoji.push({ name: r.name, url: `/api/files/${r.blob_key}`, room: r.code, roomName: r.room_name });
      }
      return json({ emoji });
    }

    /* files */
    if (path === '/api/upload' && method === 'POST') return await files.upload(req, user, url);
    if (path === '/api/upload/limits' && method === 'GET') return files.uploadLimits(user);
    if (path === '/api/upload/start' && method === 'POST') return await files.uploadStart(req, user);
    if (path === '/api/upload/part' && method === 'POST') return await files.uploadPart(req, user, url);
    if (path === '/api/upload/finish' && method === 'POST') return await files.uploadFinish(req, user);
    if (path === '/api/upload/abort' && method === 'POST') return await files.uploadAbort(req, user);
    const fileRoute = /^\/api\/files\/([A-Za-z0-9_.-]{1,80})$/.exec(path);
    if (fileRoute) {
      if (method === 'GET') return await files.serveFile(req, user, fileRoute[1]);
      if (method === 'DELETE') return await files.deleteUpload(req, user, fileRoute[1]);
    }

    /* messages by id */
    const msgRoute = /^\/api\/messages\/(\d{1,19})\/([a-z]+)$/.exec(path);
    if (msgRoute && method === 'POST') {
      const [, id, action] = msgRoute;
      if (action === 'edit') return await msgs.editMessage(req, user, id);
      if (action === 'delete') return await msgs.deleteMessage(req, user, id);
      if (action === 'pin') return await msgs.pinMessage(req, user, id);
      if (action === 'bookmark') return await msgs.toggleBookmark(req, user, id);
      if (action === 'vote') return await msgs.votePoll(req, user, id);
    }
    if (msgRoute && method === 'GET' && msgRoute[2] === 'history') return await msgs.messageHistory(req, user, msgRoute[1]);

    /* threads */
    const threadRoute = /^\/api\/threads\/(\d{1,19})\/([a-z]+)$/.exec(path);
    if (threadRoute) {
      const [, id, action] = threadRoute;
      if (action === 'state' && method === 'GET') return await msgs.threadState(req, user, url, id);
      if (action === 'messages' && method === 'POST') {
        const thread = await one('SELECT r.code FROM threads t JOIN rooms r ON r.id=t.room_id WHERE t.id=$1', [id]);
        if (!thread) return fail('Thread not found.', 404);
        return await msgs.sendMessage(req, user, thread.code, id);
      }
      if (action === 'archive' && method === 'POST') return await msgs.archiveThread(req, user, id);
    }

    /* room-scoped */
    const roomRoute = /^\/api\/rooms\/([a-z0-9-]{1,40})\/([a-z-]+)(?:\/([a-z-]+))?$/.exec(path);
    if (roomRoute) {
      const [, code, action, sub] = roomRoute;
      if (method === 'GET') {
        if (action === 'state') return await rooms.roomState(req, user, url, code);
        if (action === 'history') return await rooms.roomHistory(req, user, url, code);
        if (action === 'pins') return await msgs.listPins(req, user, code);
        if (action === 'threads') return await msgs.listThreads(req, user, code);
        if (action === 'invites') return await rooms.listInvites(req, user, code);
        if (action === 'audit') return await rooms.auditLog(req, user, code);
        if (action === 'bans') return await rooms.listBans(req, user, code);
        if (action === 'around') return await msgs.around(req, user, url, code);
      }
      if (method === 'POST') {
        if (action === 'messages') return await msgs.sendMessage(req, user, code);
        if (action === 'react') return await msgs.react(req, user, code);
        if (action === 'typing') return await msgs.setTyping(req, user, code);
        if (action === 'read') return await msgs.markRead(req, user, code);
        if (action === 'settings' || action === 'rename') return await rooms.updateRoom(req, user, code);
        if (action === 'nickname') return await rooms.setNickname(req, user, code);
        if (action === 'notify') return await rooms.setNotify(req, user, code);
        if (action === 'leave') return await rooms.leaveRoom(req, user, code);
        if (action === 'delete') return await rooms.deleteRoom(req, user, code);
        if (action === 'threads') return await msgs.createThread(req, user, code);
        if (action === 'invites') return await rooms.createInvite(req, user, code);
        if (action === 'revoke-invite') return await rooms.revokeInvite(req, user, code);
        if (action === 'emoji') return await rooms.addEmoji(req, user, code);
        if (action === 'remove-emoji') return await rooms.removeEmoji(req, user, code);
        if (action === 'add-member') return await rooms.addDmMember(req, user, code);
        if (action === 'members' && sub === 'kick') return await rooms.kickMember(req, user, code);
        if (action === 'members' && sub === 'ban') return await rooms.banMember(req, user, code);
        if (action === 'members' && sub === 'unban') return await rooms.unbanMember(req, user, code);
        if (action === 'members' && sub === 'timeout') return await rooms.timeoutMember(req, user, code);
        if (action === 'members' && sub === 'role') return await rooms.setRole(req, user, code);
      }
      if (method === 'POST' && action === 'channels') return await rooms.createChannel(req, user, code);
    }

    return fail('Not found.', 404);
  } catch (err) {
    console.error('[quasar] request failed:', err);
    const message = /No database connection/.test(err.message)
      ? 'The database is not connected. In Netlify open Data & Storage > Database, then redeploy. See /api/health for details.'
      : 'Something went wrong on our side. Try again.';
    return fail(message, 500);
  }
}

async function nativeCallToken(req, user) {
  const b = await body(req);
  const to = String(b.to || '').replace(/[^0-9]/g, '').slice(0, 19);
  const video = b.video === true;
  if (!/^\d{1,19}$/.test(to) || to === String(user.id)) return fail('Could not find that person.');
  if (!await calls.canCall(user.id, to)) return fail('You can only call friends or people in your chats.');
  const peer = await calls.callerCard(to);
  if (!peer) return fail('Could not find that person.');
  const requested = String(b.callId || '');
  const callId = /^[A-Za-z0-9_-]{6,40}$/.test(requested)
    ? requested
    : 'n' + crypto.randomBytes(12).toString('hex');
  const token = await webpush.makeNativeCallToken(user.id, to, callId, video, 300);
  return json({ token, callId, peer, video });
}
