import { S, $, el, toast } from './core.js?v=3.5.15';
import { audioPlayerNode } from './audio-player.js?v=3.5.15';

let recorder = null;
let micStream = null;
let chunks = [];
let startedAt = 0;
let timer = null;
let previewUrl = null;
let readyEntry = null;
let onFile = null;
let onSend = null;
let mounted = false;
let cancelled = false;

function bar() { return $('#voiceMessageBar'); }

function formatDuration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function releaseStream() {
  if (micStream) {
    for (const track of micStream.getTracks?.() || []) track.stop();
  }
  micStream = null;
}

function removeReadyUpload() {
  if (readyEntry && Array.isArray(S.uploads)) {
    S.uploads = S.uploads.filter(entry => entry !== readyEntry);
    window.dispatchEvent(new CustomEvent('quasar:uploads-changed'));
  }
  readyEntry = null;
}

function clearPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  readyEntry = null;
}

function button(label, onclick, className = 'btn-ghost') {
  return el('button', { class: className, type: 'button', onclick }, label);
}

function render(state, detail = '') {
  const node = bar();
  if (!node) return;
  node.textContent = '';
  node.dataset.state = state;
  node.classList.toggle('hidden', state === 'idle');
  if (state === 'idle') return;

  if (state === 'recording') {
    node.classList.add('recording');
    node.append(
      el('span', { class: 'voice-rec-dot', 'aria-hidden': 'true' }),
      el('div', { class: 'voice-message-copy' },
        el('strong', { text: 'Recording voice message' }),
        el('span', { class: 'voice-rec-time', text: formatDuration(Date.now() - startedAt) })),
      button('Cancel', cancel, 'btn-ghost danger'),
      button('Stop', stop, 'btn-primary'),
    );
    return;
  }

  node.classList.remove('recording');
  if (state === 'uploading') {
    node.append(
      el('span', { class: 'voice-message-icon', text: '🎙' }),
      el('div', { class: 'voice-message-copy' },
        el('strong', { text: 'Preparing voice message' }),
        el('span', { text: detail || 'Uploading…' })),
    );
    return;
  }

  if (state === 'preview') {
    const audio = audioPlayerNode(previewUrl, 'Play voice message preview');
    node.append(
      el('span', { class: 'voice-message-icon', text: '🎙' }),
      el('div', { class: 'voice-message-copy' },
        el('strong', { text: 'Voice message ready' }),
        el('span', { text: 'Listen, then press Send.' }),
        audio),
      button('Discard', discard, 'btn-ghost danger'),
      button('Send now', async () => {
        const sent = await onSend?.();
        if (sent !== false && readyEntry && !S.uploads.includes(readyEntry)) {
          clearPreview();
          render('idle');
        }
      }, 'btn-primary'),
    );
  }
}

function pickMime() {
  const choices = [
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
    'audio/mp4',
    'audio/webm',
  ];
  return choices.find(type => {
    try { return MediaRecorder.isTypeSupported?.(type); } catch { return false; }
  }) || '';
}

function extensionFor(type) {
  const clean = String(type || '').split(';')[0];
  if (clean === 'audio/mp4') return 'm4a';
  if (clean === 'audio/ogg') return 'ogg';
  if (clean === 'audio/wav') return 'wav';
  if (clean === 'audio/mpeg') return 'mp3';
  return 'weba';
}

async function start() {
  if (recorder) return;
  if (!S.permissions.send || S.room?.channelType === 'voice') {
    toast('You cannot record a voice message in this channel.', 'err');
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    toast('Voice messages need a browser with microphone recording support.', 'err');
    return;
  }
  removeReadyUpload();
  clearPreview();
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const mime = pickMime();
    recorder = new MediaRecorder(micStream, mime ? { mimeType: mime } : undefined);
    chunks = [];
    startedAt = Date.now();
    recorder.ondataavailable = event => {
      if (event.data?.size) chunks.push(event.data);
    };
    recorder.onerror = () => {
      cancelled = true;
      toast('The microphone recording stopped unexpectedly.', 'err');
      cleanup();
    };
    recorder.onstop = async () => {
      if (cancelled) {
        cancelled = false;
        return;
      }
      const type = recorder?.mimeType || mime || 'audio/webm';
      const blob = new Blob(chunks, { type });
      cleanup();
      if (!blob.size) {
        render('idle');
        toast('No audio was captured. Try again.', 'err');
        return;
      }
      const extension = extensionFor(type);
      const filename = `voice-message-${Date.now()}.${extension}`;
      const file = typeof File === 'function'
        ? new File([blob], filename, { type })
        : Object.assign(blob, { name: filename });
      previewUrl = URL.createObjectURL(blob);
      render('uploading');
      try {
        readyEntry = await onFile?.(file);
        render('preview');
      } catch (err) {
        render('idle');
        toast(err.message || 'Could not upload the voice message.', 'err');
      }
    };
    cancelled = false;
    recorder.start(250);
    render('recording');
    timer = setInterval(() => {
      if (recorder) render('recording');
    }, 500);
  } catch (err) {
    cleanup();
    toast(err?.name === 'NotAllowedError'
      ? 'Allow microphone access to record a voice message.'
      : 'Could not start the microphone.', 'err');
  }
}

function cleanup() {
  clearInterval(timer);
  timer = null;
  if (recorder && recorder.state !== 'inactive') {
    try { recorder.stop(); } catch { /* already stopped */ }
  }
  recorder = null;
  releaseStream();
}

function stop() {
  if (!recorder) return;
  cancelled = false;
  clearInterval(timer);
  timer = null;
  try { recorder.stop(); } catch { cleanup(); }
}

function cancel() {
  const wasRecording = !!recorder;
  cancelled = true;
  cleanup();
  chunks = [];
  removeReadyUpload();
  clearPreview();
  render('idle');
  if (wasRecording) toast('Voice message discarded.', 'ok');
}

function discard() {
  removeReadyUpload();
  clearPreview();
  render('idle');
}

export function initVoiceMessages({ upload, send }) {
  onFile = upload;
  onSend = send;
  if (mounted) return { reset: resetVoiceMessages, update: updateVoiceMessages };
  mounted = true;
  $('#voiceBtn')?.addEventListener('click', () => {
    if (recorder) stop();
    else if (bar()?.dataset.state === 'preview') {
      discard();
      start();
    } else start();
  });
  window.addEventListener('quasar:room-changed', resetVoiceMessages);
  return { reset: resetVoiceMessages, update: updateVoiceMessages };
}

export function updateVoiceMessages() {
  const buttonNode = $('#voiceBtn');
  if (!buttonNode) return;
  const cannotStart = !S.permissions.send || S.room?.channelType === 'voice';
  buttonNode.disabled = cannotStart && !recorder;
  buttonNode.classList.remove('hidden');
  buttonNode.classList.toggle('active', !!recorder);
  buttonNode.title = recorder
    ? 'Stop recording'
    : cannotStart ? 'Voice messages are unavailable here' : 'Record a voice message';
  if (!S.permissions.send && !recorder) render('idle');
}

export function resetVoiceMessages() {
  if (recorder) cancel();
  else {
    removeReadyUpload();
    clearPreview();
    render('idle');
  }
}

export function voiceMessageRecording() {
  return !!recorder;
}
