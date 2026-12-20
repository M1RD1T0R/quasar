import { S, api, el, toast, paintAvatar, ping } from './core.js?v=3.5.17';
import { sendCall, hasLiveInbox } from './realtime.js?v=3.5.17';
import {
  attachRemoteAudio, detachAllRemoteAudio, getParticipantVolume, setParticipantVolume,
  setRemoteDeafened,
} from './audio-routing.js?v=3.5.17';

/**
 * Native in-app voice calls and screen sharing.
 *
 * Audio and the shared screen travel straight between the two browsers over
 * WebRTC. The server only introduces the peers, so a call costs the site owner
 * nothing and nobody's voice is stored anywhere.
 *
 * Signalling uses "perfect negotiation": the caller is the impolite peer, the
 * person who answers is polite. That is what lets either side start or stop a
 * screen share mid-call without the two offers colliding.
 */

let pc = null;                 // RTCPeerConnection
let micStream = null;          // our microphone
let shareStream = null;        // our screen, while sharing
let call = null;               // { id, peer, role: 'caller'|'callee', state, startedAt }
let muted = false;
let deafened = false;
let mutedBeforeDeafen = null;
let iceConfig = null;
let ringTimeout = null;
let tickTimer = null;
let ringTone = null;
let pendingIce = [];
const orphanSignals = new Map();
let outbox = [];               // signals held until the server knows the call
let makingOffer = false;
let ignoreOffer = false;
let answerPending = false;
let dock = null, stage = null, ringCard = null, remoteAudio = null;

export const callSupported = () =>
  typeof window !== 'undefined' && !!window.RTCPeerConnection && !!navigator.mediaDevices?.getUserMedia;

export const shareSupported = () => !!navigator.mediaDevices?.getDisplayMedia;

export const inCall = () => !!call;
export const callState = () => call?.state || 'idle';
export const isMuted = () => muted;
export const isSharing = () => !!shareStream;

/* ── signalling ──────────────────────────────────────────────────────── */

function signal(action, extra = {}) {
  if (!call) return false;
  const frame = { action, callId: call.id, to: String(call.peer.id), ...extra };
  // The invite itself, and hanging up, always go out immediately; only the
  // offer and ICE candidates wait for the server to acknowledge the invite.
  const immediate = action === 'invite' || action === 'end' || action === 'decline';
  if (!call.ready && !immediate) { outbox.push(frame); return true; }
  if (!sendCall(frame)) {
    if (immediate) return false;
    outbox.push(frame);
  }
  return true;
}

// A rotated socket must not swallow an offer or an ICE candidate.
window.addEventListener('quasar:inbox-open', () => { if (call?.ready) flushOutbox(); });

function flushOutbox() {
  const queued = outbox;
  outbox = [];
  for (const frame of queued) {
    if (!sendCall(frame)) outbox.push(frame);
  }
}

async function postCallAction(action, payload, reason = '') {
  if (!payload?.callToken) return false;
  try {
    await api('/api/push/call-action', {
      method: 'POST',
      auth: false,
      body: {
        token: payload.callToken,
        callId: payload.callId,
        callerId: payload.callerId,
        action,
        reason,
      },
    });
    return true;
  } catch {
    return false;
  }
}

async function loadConfig() {
  if (iceConfig) return iceConfig;
  try {
    const res = await api('/api/calls/config');
    iceConfig = res.iceServers?.length ? res : {
      iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }],
    };
  } catch {
    iceConfig = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
  }
  return iceConfig;
}

/* ── the call itself ─────────────────────────────────────────────────── */

function nativeCallIntent(action, payload) {
  const params = new URLSearchParams({
    action,
    token: String(payload.token || ''),
    callToken: String(payload.callToken || ''),
    callId: String(payload.callId || ''),
    peerId: String(payload.peerId || ''),
    peerName: String(payload.peerName || ''),
    peerAvatar: String(payload.peerAvatar || ''),
    video: String(payload.video === true),
  });
  const fallback = encodeURIComponent(location.href);
  return `intent://call?${params}#Intent;scheme=quasar-call;package=app.netlify.quasar_chats.twa;S.browser_fallback_url=${fallback};end`;
}

function launchNativeCall(action, payload) {
  if (!window.__QUASAR_NATIVE_CALLS) return false;
  try {
    location.href = nativeCallIntent(action, payload);
    return true;
  } catch {
    return false;
  }
}

async function handCallToNative(peer, video = false) {
  if (!window.__QUASAR_NATIVE_CALLS) return false;
  try {
    const result = await api('/api/calls/native-token', {
      method: 'POST',
      body: { to: String(peer.id), video: video === true },
    });
    return launchNativeCall('start', {
      token: result.token,
      callId: result.callId,
      peerId: result.peer?.id || peer.id,
      peerName: result.peer?.displayName || peer.displayName || 'Someone',
      peerAvatar: result.peer?.avatar || peer.avatar || '',
      video: result.video === true,
    });
  } catch {
    return false;
  }
}

/** Ring a friend. `peer` needs at least { id, displayName }. */
export async function startCall(peer) {
  if (!peer?.id) { toast('Could not find that person.', 'err'); return; }
  if (window.__QUASAR_NATIVE_CALLS && await handCallToNative(peer, false)) return;
  if (!callSupported()) { toast('This browser cannot make calls. Try Chrome, Edge, Firefox or Safari.', 'err'); return; }
  if (call) { toast('You are already in a call.', 'err'); return; }
  if (!hasLiveInbox()) { toast('Reconnecting… try the call again in a moment.', 'err'); return; }

  call = {
    id: 'c' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
    peer, role: 'caller', state: 'ringing', startedAt: 0, ready: false, actionToken: null,
    remoteOfferApplied: false, initialAnswering: false,
  };
  outbox = [];
  muted = false; deafened = false;
  renderDock();

  try {
    micStream = await getMicrophone();
  } catch (err) {
    toast(micMessage(err), 'err');
    return teardown('mic');
  }
  if (!call) return;                       // hung up while the permission box was open

  await buildPeer();
  attachMicrophone();
  signal('invite', { video: false });
  ringTimeout = setTimeout(() => {
    if (call?.state === 'ringing') {
      toast(`${call.peer.displayName} did not answer.`);
      hangUp('no-answer');
    }
  }, 45_000);
}

/** Answer the ringing card. */
export async function acceptCall() {
  if (!call || call.state !== 'incoming') return;
  stopRingTone();
  try {
    micStream = await getMicrophone();
  } catch (err) {
    toast(micMessage(err), 'err');
    signal('decline', { reason: 'mic' });
    return teardown('mic');
  }
  clearTimeout(ringTimeout);
  call.state = 'connecting';
  call.initialAnswering = true;
  dismissRing();
  renderDock();
  await buildPeer();
  attachMicrophone();
  signal('accept');
  // The offer and its candidates may already be waiting; apply them in order.
  const queuedOffer = call.pendingOffer;
  const queuedIce = call.pendingIce || [];
  call.pendingOffer = null; call.pendingIce = [];
  try {
    if (queuedOffer) { pendingIce.push(...queuedIce); await applyOffer(queuedOffer); }
    else pendingIce.push(...queuedIce);
  } finally {
    if (call) call.initialAnswering = false;
  }
}

export function openIncomingPushCall(payload) {
  if (!payload?.callId || !payload?.callerId || call) return false;
  const queued = orphanSignals.get(String(payload.callId)) || [];
  orphanSignals.delete(String(payload.callId));
  call = {
    id: String(payload.callId),
    peer: {
      id: String(payload.callerId),
      displayName: String(payload.callerName || 'Someone'),
      avatar: payload.callerAvatar || null,
    },
    role: 'callee',
    state: 'incoming',
    startedAt: 0,
    ready: true,
    pendingIce: [],
    pendingOffer: null,
    actionToken: payload.callToken || null,
    remoteOfferApplied: false,
    initialAnswering: false,
    video: payload.video === true || payload.video === 'true',
  };
  for (const ev of queued) {
    if (ev.sdp?.type === 'offer') call.pendingOffer = ev.sdp;
    else if (ev.candidate) (call.pendingIce ||= []).push(ev.candidate);
  }
  outbox = [];
  muted = false; deafened = false;
  showRing();
  ringTimeout = setTimeout(() => {
    if (call?.state === 'incoming') {
      const missed = {
        callId: call.id,
        callerId: call.peer.id,
        callToken: call.actionToken,
      };
      if (!signal('decline', { reason: 'missed' })) {
        void postCallAction('missed', missed);
      }
      teardown('missed');
    }
  }, 45_000);
  return true;
}

export async function acceptPushCall(payload) {
  if (!payload?.callId || !payload?.callerId) return false;
  if (!call && !openIncomingPushCall(payload)) return false;
  if (String(call.id) !== String(payload.callId)) return false;
  if (call.state === 'incoming') await acceptCall();
  return call?.state === 'connecting' || call?.state === 'active';
}

export function declineCall() {
  if (!call) return;
  const declined = {
    callId: call.id,
    callerId: call.peer.id,
    callToken: call.actionToken,
  };
  if (!signal('decline', { reason: 'declined' })) {
    void postCallAction('decline', declined);
  }
  teardown('declined');
}

export function hangUp(reason = 'hangup') {
  if (!call) return;
  signal('end', { reason });
  const name = call.peer.displayName;
  teardown('ended');
  if (reason === 'hangup') toast(`Call with ${name} ended.`);
}

function micMessage(err) {
  const n = err?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Allow the microphone in your browser to make a call.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No microphone was found on this device.';
  if (n === 'NotReadableError') return 'Another app is using your microphone.';
  return 'Could not start the microphone.';
}

async function getMicrophone() {
  const constraints = {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: { ideal: 1 },
      sampleRate: { ideal: 48000 },
      sampleSize: { ideal: 16 },
    },
    video: false,
  };
  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    if (err?.name !== 'OverconstrainedError' && err?.name !== 'NotReadableError') throw err;
    return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  }
}

function attachMicrophone() {
  if (!pc || !micStream) return;
  for (const track of micStream.getAudioTracks()) {
    try { track.contentHint = 'speech'; } catch { /* optional */ }
    track.enabled = !muted;
    track.onended = () => {
      if (call?.state === 'active') {
        toast('The microphone disconnected. Reconnecting audio…', 'err');
        void getMicrophone().then(next => {
          micStream = next;
          attachMicrophone();
        }).catch(() => {});
      }
    };
    const sender = pc.getSenders().find(s => s.track?.kind === 'audio');
    if (sender && sender.track !== track) sender.replaceTrack(track).catch(() => {});
    else if (!sender) pc.addTrack(track, micStream);
  }
}

async function buildPeer() {
  const cfg = await loadConfig();
  pc = new RTCPeerConnection({
    iceServers: cfg.iceServers,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
    iceCandidatePoolSize: 8,
  });
  pendingIce = [];
  makingOffer = false; ignoreOffer = false; answerPending = false;

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) signal('signal', { candidate: candidate.toJSON() });
  };
  pc.ontrack = ev => {
    if (ev.track.kind === 'audio') {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      attachRemoteAudio(call?.peer?.id || 'remote', stream);
      ev.track.onmute = () => renderDock();
      ev.track.onunmute = () => renderDock();
      ev.track.onended = () => renderDock();
    } else {
      showStage(ev.streams[0] || new MediaStream([ev.track]), 'remote');
      ev.track.onended = () => hideStage();
    }
  };
  pc.onnegotiationneeded = async () => {
    // The callee adds its microphone while accepting. It must answer the
    // caller's offer instead of racing it with a second offer.
    if (call?.role === 'callee' && (call.initialAnswering || !call.remoteOfferApplied)) return;
    try {
      makingOffer = true;
      await pc.setLocalDescription();
      signal('signal', { sdp: pc.localDescription.toJSON() });
    } catch { /* the call ended mid-renegotiation */ }
    finally { makingOffer = false; }
  };
  pc.onconnectionstatechange = () => {
    if (!pc || !call) return;
    const st = pc.connectionState;
    if (st === 'connected') {
      if (call.state !== 'active') {
        call.state = 'active';
        call.startedAt = Date.now();
        startTick();
        ping('mention');
      }
      attachMicrophone();
      renderDock();
    } else if (st === 'failed') {
      toast('Could not connect the call. A strict network may be blocking direct calls.', 'err');
      hangUp('failed');
    } else if (st === 'disconnected') {
      renderDock();
      setTimeout(() => { if (pc?.connectionState === 'disconnected') hangUp('lost'); }, 8000);
    }
  };
}

/** Perfect negotiation: the polite peer rolls back when both sides offer. */
async function applyOffer(desc) {
  if (!pc) return;
  const polite = call?.role === 'callee';
  const ready = !makingOffer && (pc.signalingState === 'stable' || answerPending);
  const collision = desc.type === 'offer' && !ready;
  ignoreOffer = !polite && collision;
  if (ignoreOffer) return;
  if (polite && collision && pc.signalingState !== 'stable') {
    try { await pc.setLocalDescription({ type: 'rollback' }); } catch { /* browser handles the collision */ }
  }
  answerPending = desc.type === 'answer';
  try {
    await pc.setRemoteDescription(desc);
    if (call) call.remoteOfferApplied = true;
  } finally { answerPending = false; }
  await flushIce();
  if (desc.type === 'offer') {
    await pc.setLocalDescription(await pc.createAnswer());
    signal('signal', { sdp: pc.localDescription.toJSON() });
  }
}

async function flushIce() {
  const queued = pendingIce;
  pendingIce = [];
  for (const c of queued) {
    try { await pc.addIceCandidate(c); } catch { /* stale candidate */ }
  }
}

/** Incoming signalling from the inbox socket. */
export async function handleCallEvent(ev) {
  const action = ev.action;

  if (action === 'invite') {
    if (window.__QUASAR_NATIVE_CALLS && ev.nativeCallToken && launchNativeCall('incoming', {
      token: ev.nativeCallToken,
      callToken: ev.callToken || '',
      callId: ev.callId,
      peerId: ev.caller?.id || ev.from,
      peerName: ev.caller?.displayName || 'Someone',
      peerAvatar: ev.caller?.avatar || '',
      video: ev.video === true,
    })) return;
    if (call) { sendCall({ action: 'decline', callId: ev.callId, to: String(ev.from), reason: 'busy' }); return; }
    if (S.user?.status === 'dnd') { sendCall({ action: 'decline', callId: ev.callId, to: String(ev.from), reason: 'dnd' }); return; }
    call = {
      id: ev.callId, peer: ev.caller || { id: ev.from, displayName: 'Someone' },
      role: 'callee', state: 'incoming', startedAt: 0, ready: true, pendingIce: [],
      actionToken: ev.callToken || null,
      remoteOfferApplied: false, initialAnswering: false,
    };
    outbox = [];
    muted = false; deafened = false;
    showRing();
    ringTimeout = setTimeout(() => {
      if (call?.state === 'incoming') {
        const missed = {
          callId: call.id,
          callerId: call.peer.id,
          callToken: call.actionToken,
        };
        if (!signal('decline', { reason: 'missed' })) {
          void postCallAction('missed', missed);
        }
        teardown('missed');
      }
    }, 45_000);
    return;
  }

  if (!call || String(ev.callId) !== String(call.id)) {
    if (action === 'signal') {
      const key = String(ev.callId || '');
      const queued = orphanSignals.get(key) || [];
      queued.push(ev);
      orphanSignals.set(key, queued.slice(-80));
    }
    return;
  }

  if (action === 'invited') {
    call.ready = true;
    flushOutbox();
    return;
  }
  if (action === 'accept') {
    clearTimeout(ringTimeout);
    stopRingTone();
    call.state = 'connecting';
    renderDock();
    return;
  }
  if (action === 'away') {
    if (dock) dock.setStatus('Ringing their phone…');
    return;
  }
  if (action === 'decline') {
    const why = ev.reason === 'busy' ? `${call.peer.displayName} is on another call.`
      : ev.reason === 'dnd' ? `${call.peer.displayName} has notifications on do not disturb.`
      : `${call.peer.displayName} declined the call.`;
    toast(why);
    teardown('declined');
    return;
  }
  if (action === 'rejected') {
    if (ev.reason !== 'rate') toast('You can only call friends or people in your chats.', 'err');
    teardown('rejected');
    return;
  }
  if (action === 'end') {
    const why = ev.reason === 'disconnected' ? `${call.peer.displayName} lost connection.`
      : ev.reason === 'no-answer' ? 'No answer.'
      : `Call with ${call.peer.displayName} ended.`;
    toast(why);
    teardown('ended');
    return;
  }
  if (action === 'state') {
    if (dock) dock.setPeerState({ muted: ev.muted === true, sharing: ev.sharing === true });
    if (ev.sharing === false) hideStage();
    return;
  }
  if (action === 'signal') {
    // An offer can arrive before the answer tap: keep it until the mic is ready.
    if (!pc) {
      if (ev.sdp?.type === 'offer') call.pendingOffer = ev.sdp;
      else if (ev.candidate) (call.pendingIce ||= []).push(ev.candidate);
      return;
    }
    try {
      if (ev.sdp) await applyOffer(ev.sdp);
      else if (ev.candidate) {
        if (!pc.remoteDescription) pendingIce.push(ev.candidate);
        else { try { await pc.addIceCandidate(ev.candidate); } catch { /* stale */ } }
      }
    } catch { /* the call is going away */ }
  }
}

/* ── mute, deafen, screen share ──────────────────────────────────────── */

function setMicMuted(next) {
  muted = next;
  for (const t of micStream?.getAudioTracks() || []) t.enabled = !muted;
  signal('state', { muted, sharing: !!shareStream });
  renderDock();
}

export function toggleMute() {
  if (!call) return false;
  setMicMuted(!muted);
  return muted;
}

export function toggleDeafen() {
  if (!call) return false;
  const next = !deafened;
  if (next) {
    mutedBeforeDeafen = muted;
    deafened = true;
    setRemoteDeafened(true);
    if (!muted) setMicMuted(true);
    else renderDock();
  } else {
    deafened = false;
    setRemoteDeafened(false);
    if (mutedBeforeDeafen === false && muted) setMicMuted(false);
    else renderDock();
    mutedBeforeDeafen = null;
  }
  return deafened;
}

/** Share the whole screen, a window or a tab — the browser asks which. */
export async function toggleShare() {
  if (!call || call.state !== 'active') { toast('Start the call first.'); return; }
  if (shareStream) return stopShare();
  if (!shareSupported()) {
    toast('Screen sharing works on a computer. Open QUASAR on your PC to share.', 'err');
    return;
  }
  try {
    shareStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      audio: true,
    });
  } catch (err) {
    if (err?.name !== 'NotAllowedError') toast('Could not start screen sharing.', 'err');
    shareStream = null;
    return;
  }
  const track = shareStream.getVideoTracks()[0];
  if (!track) { stopShare(); return; }
  // The browser's own "Stop sharing" bar must end it here too.
  track.onended = () => stopShare();
  for (const t of shareStream.getTracks()) {
    try { pc.addTrack(t, shareStream); } catch { /* already added */ }
  }
  showStage(shareStream, 'local');
  signal('state', { muted, sharing: true });
  renderDock();
  toast('You are sharing your screen.');
}

export function stopShare() {
  if (!shareStream) return;
  for (const t of shareStream.getTracks()) {
    try { pc?.removeTrack(pc.getSenders().find(s => s.track === t)); } catch { /* gone */ }
    t.stop();
  }
  shareStream = null;
  hideStage();
  signal('state', { muted, sharing: false });
  renderDock();
}

/* ── teardown ────────────────────────────────────────────────────────── */

function teardown() {
  clearTimeout(ringTimeout); ringTimeout = null;
  clearInterval(tickTimer); tickTimer = null;
  stopRingTone();
  try { shareStream?.getTracks().forEach(t => t.stop()); } catch { /* gone */ }
  try { micStream?.getTracks().forEach(t => t.stop()); } catch { /* gone */ }
  try { pc?.close(); } catch { /* gone */ }
  detachAllRemoteAudio();
  pc = null; micStream = null; shareStream = null; call = null;
  pendingIce = []; outbox = []; muted = false; deafened = false; mutedBeforeDeafen = null;
  dismissRing();
  hideStage();
  dock?.remove(); dock = null;
  document.body.classList.remove('in-call');
  window.dispatchEvent(new CustomEvent('quasar:call', { detail: { state: 'idle' } }));
}

/* ── UI: the call dock ───────────────────────────────────────────────── */

function ensureAudio() {
  if (!remoteAudio) {
    remoteAudio = el('audio', { id: 'callAudio', autoplay: true, playsinline: true });
    remoteAudio.autoplay = true;
    remoteAudio.playsInline = true;
    remoteAudio.muted = false;
    remoteAudio.volume = 1;
    remoteAudio.style.display = 'none';
    document.body.append(remoteAudio);
  }
  return remoteAudio;
}

function callIcon(name) {
  const paths = {
    mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/><path d="M8 21h8"/>',
    micOff: '<path d="m4 4 16 16"/><path d="M9 9v3a3 3 0 0 0 5.1 2.1"/><path d="M15 9V6a3 3 0 0 0-5.6-1.5"/><path d="M19 11a7 7 0 0 1-2 4.9"/><path d="M5 11a7 7 0 0 0 10.2 6.1"/><path d="M12 18v3"/><path d="M8 21h8"/>',
    deafen: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><path d="M4 14h3v5H5a1 1 0 0 1-1-1z"/><path d="M20 14h-3v5h2a1 1 0 0 0 1-1z"/><path d="m17 5 3 3"/>',
    share: '<rect x="3" y="5" width="18" height="13" rx="2"/><path d="M8 21h8"/><path d="M12 18v3"/><path d="m9 12 3-3 3 3"/><path d="M12 9v6"/>',
    end: '<path d="M5 5l14 14"/><path d="M19 5 5 19"/>',
  };
  return el('span', {
    class: 'call-btn-icon',
    'aria-hidden': 'true',
    html: `<svg viewBox="0 0 24 24">${paths[name] || paths.mic}</svg>`,
  });
}

function renderDock() {
  if (!call) { dock?.remove(); dock = null; return; }
  if (!dock) dock = buildDock();
  dock.update();
  document.body.classList.add('in-call');
  window.dispatchEvent(new CustomEvent('quasar:call', { detail: { state: call.state } }));
}

function buildDock() {
  const avatar = el('div', { class: 'ci-avatar call-avatar' });
  const name = el('strong', { class: 'call-name' });
  const status = el('span', { class: 'call-status' });
  const micBtn = el('button', { class: 'call-btn', title: 'Mute microphone  Alt+M', 'aria-label': 'Mute microphone' }, callIcon('mic'));
  const deafBtn = el('button', { class: 'call-btn', title: 'Deafen  Alt+D', 'aria-label': 'Deafen' }, callIcon('deafen'));
  const shareBtn = el('button', { class: 'call-btn', title: 'Share your screen  Alt+S', 'aria-label': 'Share your screen' }, callIcon('share'));
  const endBtn = el('button', { class: 'call-btn end', title: 'Leave call  Alt+Q', 'aria-label': 'Leave call' }, callIcon('end'));
  const volumeLabel = el('span', { class: 'call-volume-label', text: `Volume ${getParticipantVolume(call.peer.id)}%` });
  const volume = el('input', {
    class: 'call-volume', type: 'range', min: '0', max: '200', step: '1',
    value: String(getParticipantVolume(call.peer.id)),
    'aria-label': `${call.peer.displayName || 'Participant'} volume`,
  });
  volume.oninput = () => {
    setParticipantVolume(call.peer.id, volume.value);
    volumeLabel.textContent = `Volume ${volume.value}%`;
  };

  micBtn.onclick = () => toggleMute();
  deafBtn.onclick = () => toggleDeafen();
  shareBtn.onclick = () => toggleShare();
  endBtn.onclick = () => hangUp();

  const node = el('div', { class: 'call-dock', id: 'callDock', role: 'region', 'aria-label': 'Call' },
    el('div', { class: 'call-who' }, avatar, el('div', { class: 'call-meta' }, name, status)),
    el('div', { class: 'call-volume-row' }, volumeLabel, volume),
    el('div', { class: 'call-actions' }, micBtn, deafBtn, shareBtn, endBtn));
  document.body.append(node);

  const setStatus = text => { status.textContent = text; };
  return {
    node,
    setStatus,
    setPeerState({ muted: peerMuted, sharing }) {
      node.classList.toggle('peer-muted', !!peerMuted);
      node.classList.toggle('peer-sharing', !!sharing);
    },
    update() {
      paintAvatar(avatar, call.peer);
      name.textContent = call.peer.displayName || call.peer.username || 'Call';
      micBtn.classList.toggle('off', muted);
      micBtn.textContent = '';
      micBtn.append(callIcon(muted ? 'micOff' : 'mic'));
      micBtn.title = muted ? 'Unmute microphone  Alt+M' : 'Mute microphone  Alt+M';
      deafBtn.classList.toggle('off', deafened);
      shareBtn.classList.toggle('on', !!shareStream);
      shareBtn.classList.toggle('hidden', !shareSupported());
      if (call.state === 'ringing') setStatus('Ringing…');
      else if (call.state === 'connecting') setStatus('Connecting…');
      else if (call.state === 'active') setStatus(elapsed());
      node.classList.toggle('live', call.state === 'active');
    },
    remove() { node.remove(); },
  };
}

function elapsed() {
  if (!call?.startedAt) return '00:00';
  const s = Math.floor((Date.now() - call.startedAt) / 1000);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function startTick() {
  clearInterval(tickTimer);
  tickTimer = setInterval(() => {
    if (call?.state === 'active' && dock) dock.setStatus(elapsed() + (shareStream ? ' · sharing' : ''));
  }, 1000);
}

/* ── UI: incoming call ───────────────────────────────────────────────── */

function showRing() {
  dismissRing();
  const avatar = el('div', { class: 'ci-avatar ring-avatar' });
  paintAvatar(avatar, call.peer);
  const answer = el('button', { class: 'btn-primary ring-accept' }, 'Answer');
  const decline = el('button', { class: 'btn-ghost ring-decline' }, 'Decline');
  answer.onclick = () => acceptCall();
  decline.onclick = () => declineCall();
  ringCard = el('div', { class: 'call-ring', id: 'callRing', role: 'dialog', 'aria-label': 'Incoming call' },
    el('div', { class: 'ring-inner' }, avatar,
      el('div', { class: 'ring-text' },
        el('strong', { text: call.peer.displayName || 'Someone' }),
        el('span', { text: 'is calling you…' })),
      el('div', { class: 'ring-buttons' }, decline, answer)));
  document.body.append(ringCard);
  // Settings → Notifications can silence the ring without hiding the call.
  if (S.prefs?.callRing !== false) {
    startRingTone();
    try { navigator.vibrate?.([400, 200, 400, 200, 400]); } catch { /* not supported */ }
    ping('mention');
  }
}

function dismissRing() {
  ringCard?.remove();
  ringCard = null;
  stopRingTone();
  try { navigator.vibrate?.(0); } catch { /* not supported */ }
}

/* A soft two-note ring, generated so there is no sound file to download. */
function startRingTone() {
  if (S.prefs?.sound === false) return;
  stopRingTone();
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const beat = () => {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      [660, 880].forEach((hz, i) => {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.type = 'sine'; osc.frequency.value = hz;
        const t = ctx.currentTime + i * 0.22;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.06, t + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        osc.start(t); osc.stop(t + 0.22);
      });
    };
    beat();
    ringTone = { ctx, timer: setInterval(beat, 2200) };
  } catch { /* audio blocked until the next tap */ }
}

function stopRingTone() {
  if (!ringTone) return;
  clearInterval(ringTone.timer);
  try { ringTone.ctx.close(); } catch { /* already closed */ }
  ringTone = null;
}

/* ── UI: the screen-share stage ──────────────────────────────────────── */

function showStage(stream, who) {
  hideStage();
  const video = el('video', { autoplay: true, playsinline: true, muted: who === 'local' });
  video.srcObject = stream;
  const label = el('span', { class: 'stage-label', text: who === 'local' ? 'You are sharing your screen' : `${call?.peer.displayName || 'Your friend'} is sharing` });
  const stop = el('button', { class: 'btn-ghost stage-stop' }, 'Stop sharing');
  stop.onclick = () => stopShare();
  const full = el('button', { class: 'btn-ghost stage-full' }, 'Full screen');
  full.onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else video.requestFullscreen?.().catch(() => {});
  };
  stage = el('div', { class: 'call-stage', id: 'callStage' },
    el('div', { class: 'stage-head' }, label, el('div', { class: 'stage-buttons' }, full, who === 'local' ? stop : null)),
    video);
  document.body.append(stage);
  video.play().catch(() => { /* a tap will start it */ });
  document.body.classList.add('sharing-screen');
}

function hideStage() {
  stage?.remove();
  stage = null;
  document.body.classList.remove('sharing-screen');
}

/* ── keyboard, used by the desktop layout ────────────────────────────── */

export function callHotkeys(e) {
  if (!call || !e.altKey || e.ctrlKey || e.metaKey) return false;
  const k = e.key.toLowerCase();
  if (k === 'm') { e.preventDefault(); toggleMute(); return true; }
  if (k === 'd') { e.preventDefault(); toggleDeafen(); return true; }
  if (k === 's') { e.preventDefault(); toggleShare(); return true; }
  if (k === 'q') { e.preventDefault(); hangUp(); return true; }
  return false;
}

/** Ask for the microphone once, from a real tap, so calls start instantly. */
export async function primeMicrophone() {
  if (!callSupported()) return false;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach(t => t.stop());
    return true;
  } catch { return false; }
}
