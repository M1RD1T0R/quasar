import { S, el, api, toast, paintAvatar } from './core.js?v=3.5.15';
import { sendVoice } from './realtime.js?v=3.5.15';
import {
  attachRemoteAudio, detachAllRemoteAudio, detachRemoteAudio,
  getParticipantVolume, setParticipantVolume, setRemoteDeafened,
} from './audio-routing.js?v=3.5.15';

const peers = new Map();
const peerJobs = new Map();
let active = null;
let panel = null;

const idLess = (a, b) => {
  const left = String(a), right = String(b);
  return left.length === right.length ? left < right : left.length < right.length;
};

function participantMap() {
  return active?.participants || new Map();
}

function selfParticipant() {
  return {
    id: String(S.user?.id || ''),
    username: S.user?.username || '',
    displayName: S.user?.displayName || S.user?.display_name || 'You',
    avatar: S.user?.avatar || (S.user?.avatarKey ? `/api/files/${S.user.avatarKey}` : ''),
    muted: !!active?.muted || !!active?.deafened,
    deafened: !!active?.deafened,
  };
}

function renderPanel() {
  if (!panel || !active) return;
  panel.textContent = '';
  const people = [...participantMap().values()];
  const all = [selfParticipant(), ...people.filter(p => String(p.id) !== String(S.user?.id))];
  const title = el('div', { class: 'voice-title' },
    el('div', { class: 'voice-title-row' },
      el('strong', { text: active.room?.name || 'Public' }),
      el('span', { class: 'voice-badge', text: 'VOICE' })),
    el('p', { text: 'Drop-in room · join and talk whenever you like. Joining never rings anyone.' }));
  const list = el('div', { class: 'voice-participants' });
  for (const person of all) {
    const mine = String(person.id) === String(S.user?.id);
    const row = el('div', { class: 'voice-participant' + (mine ? ' me' : '') },
      paintAvatar(el('div', { class: 'ci-avatar' }), person),
      el('div', { class: 'voice-person' },
        el('strong', { text: mine ? `${person.displayName} (you)` : person.displayName || 'Someone' }),
        el('span', {
          class: 'voice-state',
          text: person.deafened ? 'Deafened' : person.muted ? 'Muted' : 'Listening',
        })),
      mine ? el('span', { class: 'voice-local', text: 'You' }) : (() => {
        const value = getParticipantVolume(person.id);
        const label = el('span', { class: 'voice-volume-label', text: `${value}%` });
        const slider = el('input', {
          class: 'voice-volume', type: 'range', min: '0', max: '200', step: '1',
          value: String(value), 'aria-label': `${person.displayName || 'Participant'} volume`,
        });
        slider.oninput = () => {
          setParticipantVolume(person.id, slider.value);
          label.textContent = `${slider.value}%`;
        };
        return el('div', { class: 'voice-volume-row' }, label, slider);
      })());
    list.append(row);
  }
  const controls = el('div', { class: 'voice-controls' },
    active.joined
      ? el('button', {
        class: 'call-btn' + (active.muted ? ' off' : ''),
        onclick: () => toggleVoiceMute(),
      }, active.muted ? 'Unmute' : 'Mute')
      : el('button', { class: 'call-btn on', onclick: () => joinVoiceChannel() }, 'Join voice'),
    active.joined ? el('button', {
      class: 'call-btn' + (active.deafened ? ' off' : ''),
      onclick: () => toggleVoiceDeafen(),
    }, active.deafened ? 'Undeafen' : 'Deafen') : null,
    active.joined
      ? el('button', {
        class: 'call-btn end',
        onclick: () => leaveVoiceChannel({ detach: false, clearPanel: false }),
      }, 'Leave')
      : null);
  const status = el('div', {
    class: 'voice-status' + (active.error ? ' err' : ''),
    text: active.error || (active.joining ? 'Connecting microphone…'
      : active.joined ? `${all.length} ${all.length === 1 ? 'person' : 'people'} in voice`
        : 'You left the voice channel.'),
  });
  panel.append(title, status, list, controls);
}

function sendVoiceState() {
  if (!active) return;
  sendVoice({
    action: 'state',
    muted: !!active.muted || !!active.deafened,
    deafened: !!active.deafened,
  });
}

function applyLocalAudioState() {
  if (!active?.localStream) return;
  for (const track of active.localStream.getAudioTracks()) {
    track.enabled = !active.muted && !active.deafened;
  }
  setRemoteDeafened(!!active.deafened);
}

export function toggleVoiceMute() {
  if (!active) return;
  active.muted = !active.muted;
  applyLocalAudioState();
  sendVoiceState();
  renderPanel();
}

export function toggleVoiceDeafen() {
  if (!active) return;
  active.deafened = !active.deafened;
  applyLocalAudioState();
  sendVoiceState();
  renderPanel();
}

function closePeer(id) {
  const peer = peers.get(String(id));
  if (!peer) return;
  try { peer.pc?.close(); } catch {}
  peers.delete(String(id));
  detachRemoteAudio(id);
}

function closeAllPeers() {
  for (const id of [...peers.keys()]) closePeer(id);
  peerJobs.clear();
}

async function loadIceConfig() {
  try {
    const data = await api('/api/calls/config');
    return { iceServers: data?.iceServers || [] };
  } catch {
    return { iceServers: [] };
  }
}

async function ensurePeer(id) {
  const key = String(id);
  if (peers.has(key)) return peers.get(key);
  if (peerJobs.has(key)) return peerJobs.get(key);
  const job = (async () => {
    const config = await loadIceConfig();
    const pc = new RTCPeerConnection({
      ...config,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });
    const peer = { id: key, pc, makingOffer: false, pendingIce: [], remoteDescription: false };
    peers.set(key, peer);
    for (const track of active?.localStream?.getAudioTracks() || []) {
      try { pc.addTrack(track, active.localStream); } catch {}
    }
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) sendVoice({ action: 'signal', to: key, candidate: candidate.toJSON() });
    };
    pc.ontrack = ev => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      attachRemoteAudio(key, stream);
      renderPanel();
    };
    pc.onnegotiationneeded = async () => {
      if (!idLess(S.user?.id, key) || peer.makingOffer) return;
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        sendVoice({ action: 'signal', to: key, sdp: pc.localDescription.toJSON() });
      } catch {}
      finally { peer.makingOffer = false; }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        closePeer(key);
        syncPeers();
      }
    };
    return peer;
  })();
  peerJobs.set(key, job);
  try {
    return await job;
  } finally {
    peerJobs.delete(key);
  }
}

async function syncPeers() {
  if (!active) return;
  const wanted = new Set([...participantMap().keys()].map(String));
  wanted.delete(String(S.user?.id));
  for (const id of [...peers.keys()]) if (!wanted.has(id)) closePeer(id);
  for (const id of wanted) await ensurePeer(id);
}

async function handleSignal(payload) {
  const id = String(payload.from || '');
  if (!id || id === String(S.user?.id)) return;
  const peer = await ensurePeer(id);
  if (!peer) return;
  if (payload.sdp) {
    try {
      await peer.pc.setRemoteDescription(payload.sdp);
      peer.remoteDescription = true;
      for (const candidate of peer.pendingIce.splice(0)) {
        try { await peer.pc.addIceCandidate(candidate); } catch {}
      }
      if (payload.sdp.type === 'offer') {
        await peer.pc.setLocalDescription();
        sendVoice({ action: 'signal', to: id, sdp: peer.pc.localDescription.toJSON() });
      }
    } catch {}
  } else if (payload.candidate) {
    if (peer.remoteDescription) {
      try { await peer.pc.addIceCandidate(payload.candidate); } catch {}
    } else peer.pendingIce.push(payload.candidate);
  }
}

export function handleVoiceEvent(ev) {
  if (!active || String(ev.channelCode || '') !== String(active.code)) return;
  if (ev.type === 'voice-presence') {
    active.participants = new Map((ev.participants || []).map(p => [String(p.id), p]));
    renderPanel();
    syncPeers();
    return;
  }
  if (ev.type === 'voice-state') {
    const person = participantMap().get(String(ev.from));
    if (person) {
      person.muted = !!ev.muted;
      person.deafened = !!ev.deafened;
      renderPanel();
    }
    return;
  }
  if (ev.type === 'voice-signal') handleSignal(ev);
}

async function joinVoiceChannel() {
  if (!active || active.joining || active.joined) return;
  active.joining = true;
  active.error = '';
  renderPanel();
  try {
    active.localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    applyLocalAudioState();
  } catch {
    active.error = 'Microphone permission is needed to talk. You can still listen.';
  }
  active.joining = false;
  active.joined = true;
  sendVoice({ action: 'join' });
  sendVoiceState();
  renderPanel();
}

export function mountVoicePanel(container, room) {
  panel = container;
  if (!active || active.code !== room.code) {
    if (active) leaveVoiceChannel({ clearPanel: false });
    active = {
      code: room.code,
      room,
      participants: new Map(),
      localStream: null,
      muted: false,
      deafened: false,
      joining: false,
      joined: false,
      error: '',
    };
    joinVoiceChannel();
  } else {
    active.room = room;
    renderPanel();
  }
}

export function leaveVoiceChannel({ detach = true, clearPanel = true } = {}) {
  if (!active) return;
  sendVoice({ action: 'leave' });
  closeAllPeers();
  for (const track of active.localStream?.getTracks() || []) {
    try { track.stop(); } catch {}
  }
  setRemoteDeafened(false);
  if (detach) {
    active = null;
    if (clearPanel && panel) panel.textContent = '';
  } else {
    active.joined = false;
    active.localStream = null;
    active.muted = false;
    active.deafened = false;
    renderPanel();
  }
}

export function voiceIsActive() {
  return !!active;
}

window.addEventListener('quasar:room-socket-open', () => {
  if (!active) return;
  sendVoice({ action: 'join' });
  sendVoiceState();
});

