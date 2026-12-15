import { S, api } from './core.js?v=3.5.16';

/* Two sockets: one for the open conversation (full events), one "inbox" for
 * every other room (activity pings → unread badges). If WebSockets are blocked
 * or drop, the same state endpoint is polled instead. */

let handlers = { room: () => {}, inbox: () => {}, status: () => {} };

/* Every request costs the site owner credits, so the timings below are chosen
 * to be quiet rather than instant. Push notifications cover the app being
 * closed or backgrounded, so nothing needs to poll while it is out of sight. */
const POLL_MIN = 4000;        // just after something happened
const POLL_MAX = 30_000;      // nothing happening for a while
const RETRY_MIN = 5000;
const RETRY_MAX = 60_000;
let pollDelay = POLL_MIN;
let quietTicks = 0;
let roomRetryDelay = RETRY_MIN;
let inboxRetryDelay = RETRY_MIN;
let roomOpenedAt = 0;

const visible = () => typeof document === 'undefined' || !document.hidden;

export function startRealtime(h) { handlers = { ...handlers, ...h }; }

function setStatus(mode) { handlers.status(mode); }

/* ── room socket ─────────────────────────────────────────────────────── */

export function watchRoom(code) {
  closeRoomSocket();
  stopPolling();
  if (!code || !S.token) return;

  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws;
  try {
    ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(S.token)}&room=${encodeURIComponent(code)}`);
  } catch { startPolling(); return; }
  S.ws = ws;
  roomOpenedAt = Date.now();

  // If the socket has not opened quickly, assume it is blocked and poll.
  const guard = setTimeout(() => {
    if (ws.readyState !== 1) { try { ws.close(); } catch { /* ignore */ } startPolling(); }
  }, 3500);

  ws.onopen = () => {
    clearTimeout(guard);
    stopPolling();
    pollDelay = POLL_MIN;
    quietTicks = 0;
    roomRetryDelay = RETRY_MIN;
    setStatus('live');
    window.dispatchEvent(new CustomEvent('quasar:room-socket-open', { detail: { code } }));
    clearInterval(S.pingTimer);
    S.pingTimer = setInterval(() => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
    }, 20_000);
  };
  ws.onmessage = ev => {
    let data;
    try { data = JSON.parse(ev.data); } catch { return; }
    if (data.type === 'hello' || data.type === 'pong') return;
    handlers.room(data);
  };
  ws.onclose = () => {
    clearTimeout(guard);
    clearInterval(S.pingTimer);
    if (S.ws !== ws) return;
    S.ws = null;
    if (!S.code) return;
    setStatus('reconnecting');
    startPolling();
    // Netlify closes sockets after 30 minutes; reconnect quietly, and back off
    // if the socket keeps failing so a blocked connection cannot spin.
    clearTimeout(S.wsRetry);
    if (visible()) {
      S.wsRetry = setTimeout(() => { if (S.code === code) watchRoom(code); }, roomRetryDelay);
      roomRetryDelay = Math.min(RETRY_MAX, Math.round(roomRetryDelay * 1.7));
    }
  };
  ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
}

export function closeRoomSocket() {
  clearTimeout(S.wsRetry);
  clearInterval(S.pingTimer);
  S.wsRetry = S.pingTimer = null;
  if (S.ws) { try { S.ws.onclose = null; S.ws.close(); } catch { /* ignore */ } S.ws = null; }
}

/* ── polling fallback ────────────────────────────────────────────────── */

export function startPolling() {
  if (S.pollTimer) return;
  setStatus('poll');
  const tick = async () => {
    S.pollTimer = null;
    if (!S.code || !S.token) return;
    // Out of sight: do not spend the owner's credits. Push covers this case,
    // and coming back to the app refreshes it immediately.
    if (!visible()) return;
    try {
      const changed = await handlers.room({ type: 'tick' });
      if (changed === false) {
        quietTicks += 1;
        if (quietTicks >= 3) pollDelay = Math.min(POLL_MAX, Math.round(pollDelay * 1.5));
      } else {
        quietTicks = 0;
        pollDelay = POLL_MIN;
      }
    } catch {
      pollDelay = Math.min(POLL_MAX, Math.round(pollDelay * 1.6));
      setStatus('offline');
    }
    if (S.code && visible()) S.pollTimer = setTimeout(tick, pollDelay);
  };
  S.pollTimer = setTimeout(tick, 800);
}

export function stopPolling() {
  clearTimeout(S.pollTimer);
  S.pollTimer = null;
}

/* ── inbox socket ────────────────────────────────────────────────────── */

export function connectInbox() {
  closeInbox();
  if (!S.token) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws;
  try { ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(S.token)}`); }
  catch { return; }
  S.inbox = ws;

  ws.onopen = () => {
    sendWatch();
    // A call may have signalling waiting from before the socket rotated.
    window.dispatchEvent(new CustomEvent('quasar:inbox-open'));
    clearInterval(S.inboxPing);
    inboxRetryDelay = RETRY_MIN;
    S.inboxPing = setInterval(() => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
    }, 25_000);
  };
  ws.onmessage = ev => {
    let data;
    try { data = JSON.parse(ev.data); } catch { return; }
    if (data.type === 'hello' || data.type === 'pong') return;
    handlers.inbox(data);
  };
  ws.onclose = () => {
    clearInterval(S.inboxPing);
    if (S.inbox !== ws) return;
    S.inbox = null;
    if (S.token && visible()) {
      S.inboxRetry = setTimeout(connectInbox, inboxRetryDelay);
      inboxRetryDelay = Math.min(RETRY_MAX, Math.round(inboxRetryDelay * 1.7));
    }
  };
  ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
}

/**
 * Call signalling rides the inbox socket. Returns false when it is down, so the
 * caller can say "reconnecting" instead of silently failing.
 */
export function sendCall(payload) {
  if (!S.inbox || S.inbox.readyState !== 1) return false;
  try { S.inbox.send(JSON.stringify({ type: 'call', ...payload })); return true; }
  catch { return false; }
}

/** Silent drop-in voice signalling on the currently open room socket. */
export function sendVoice(payload) {
  if (!S.ws || S.ws.readyState !== 1) return false;
  try {
    S.ws.send(JSON.stringify({
      type: 'voice-' + String(payload.action || 'signal').slice(0, 20),
      ...payload,
    }));
    return true;
  } catch {
    return false;
  }
}

/** Tell the inbox which rooms to watch (after joining/creating/leaving). */
export function sendWatch() {
  if (S.inbox && S.inbox.readyState === 1) {
    S.inbox.send(JSON.stringify({ type: 'watch', rooms: S.rooms.map(r => r.code) }));
  }
}

export function closeInbox() {
  clearTimeout(S.inboxRetry);
  clearInterval(S.inboxPing);
  S.inboxRetry = S.inboxPing = null;
  if (S.inbox) { try { S.inbox.onclose = null; S.inbox.close(); } catch { /* ignore */ } S.inbox = null; }
}

export function stopRealtime() {
  closeRoomSocket();
  closeInbox();
  stopPolling();
}


/* ── coming back to the app ──────────────────────────────────────────── */

/** Called when the tab/app becomes visible again: catch up once, then resume. */
export function resumeRealtime() {
  if (!S.token || !visible()) return;
  pollDelay = POLL_MIN;
  quietTicks = 0;
  roomRetryDelay = RETRY_MIN;
  inboxRetryDelay = RETRY_MIN;
  if (S.code && (!S.ws || S.ws.readyState !== 1)) watchRoom(S.code);
  if (!S.inbox || S.inbox.readyState !== 1) connectInbox();
}

/** Called when the app goes out of sight: stop spending credits. */
export function pauseRealtime() {
  stopPolling();
  clearTimeout(S.wsRetry);
  clearTimeout(S.inboxRetry);
  S.wsRetry = S.inboxRetry = null;
}

/** True when a live socket already covers the open conversation. */
export function hasLiveSocket() {
  return !!(S.ws && S.ws.readyState === 1);
}

/** True when the inbox socket is up, so the safety-net refresh can be skipped. */
export function hasLiveInbox() {
  return !!(S.inbox && S.inbox.readyState === 1);
}
