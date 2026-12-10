const entries = new Map();
const volumes = new Map();
let context = null;
let masterGain = null;
let deafened = false;

function ensureContext() {
  if (context) return context;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  context = new AudioCtx();
  masterGain = context.createGain();
  masterGain.gain.value = deafened ? 0 : 1;
  masterGain.connect(context.destination);
  return context;
}

function resumeContext() {
  const ctx = ensureContext();
  if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function volumeFor(id, fallback = 100) {
  const key = String(id);
  if (!volumes.has(key)) {
    const saved = Number(localStorage.getItem('quasar.volume.' + key));
    volumes.set(key, Number.isFinite(saved) ? Math.max(0, Math.min(200, saved)) : fallback);
  }
  return volumes.get(key);
}

export function getParticipantVolume(id) {
  return volumeFor(id);
}

export function setParticipantVolume(id, percent) {
  const key = String(id);
  const value = Math.max(0, Math.min(200, Number(percent) || 0));
  volumes.set(key, value);
  try { localStorage.setItem('quasar.volume.' + key, String(value)); } catch {}
  const entry = entries.get(key);
  if (entry?.gain) entry.gain.gain.value = value / 100;
  if (entry?.audio) entry.audio.volume = Math.min(1, value / 100);
  return value;
}

export function attachRemoteAudio(id, stream) {
  const key = String(id);
  detachRemoteAudio(id);
  const audio = new Audio();
  audio.autoplay = true;
  audio.playsInline = true;
  audio.srcObject = stream;
  audio.style.display = 'none';
  document.body.append(audio);
  const entry = { audio, source: null, gain: null, stream };
  const ctx = resumeContext();
  if (ctx && masterGain) {
    try {
      entry.source = ctx.createMediaStreamSource(stream);
      entry.gain = ctx.createGain();
      entry.gain.gain.value = volumeFor(key) / 100;
      entry.source.connect(entry.gain);
      entry.gain.connect(masterGain);
      audio.volume = 0;
    } catch {
      entry.source = null;
      entry.gain = null;
      audio.volume = Math.min(1, volumeFor(key) / 100);
    }
  } else {
    audio.volume = Math.min(1, volumeFor(key) / 100);
  }
  entries.set(key, entry);
  audio.play().catch(() => {});
  return entry;
}

export function detachRemoteAudio(id) {
  const entry = entries.get(String(id));
  if (!entry) return;
  try { entry.source?.disconnect(); } catch {}
  try { entry.gain?.disconnect(); } catch {}
  try { entry.audio.srcObject = null; entry.audio.remove(); } catch {}
  entries.delete(String(id));
}

export function detachAllRemoteAudio() {
  for (const id of [...entries.keys()]) detachRemoteAudio(id);
}

export function setRemoteDeafened(on) {
  deafened = !!on;
  if (masterGain) masterGain.gain.value = deafened ? 0 : 1;
  for (const entry of entries.values()) {
    if (!entry.gain) entry.audio.muted = deafened;
  }
}

export function remoteAudioCount() {
  return entries.size;
}
