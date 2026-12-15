import { el } from './core.js?v=3.5.14';

function timeLabel(value) {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function audioPlayerNode(src, label = 'Play audio') {
  const audio = el('audio', { preload: 'metadata', playsinline: 'true' });
  if (src) audio.src = src;

  const icon = el('span', { class: 'audio-play-icon', text: '▶', 'aria-hidden': 'true' });
  const playButton = el('button', {
    class: 'audio-play-btn',
    type: 'button',
    title: label,
    'aria-label': label,
  }, icon);
  const progress = el('input', {
    class: 'audio-progress',
    type: 'range',
    min: '0',
    max: '1000',
    value: '0',
    step: '1',
    'aria-label': 'Audio progress',
  });
  const time = el('span', { class: 'audio-time', text: '0:00' });
  const player = el('div', { class: 'audio-player' }, playButton, progress, time, audio);

  const setPlaying = playing => {
    player.classList.toggle('playing', playing);
    icon.textContent = playing ? '❚❚' : '▶';
    const nextLabel = playing ? 'Pause audio' : label;
    playButton.title = nextLabel;
    playButton.setAttribute('aria-label', nextLabel);
  };

  const updateProgress = () => {
    const duration = Number(audio.duration);
    const current = Number(audio.currentTime);
    progress.value = String(Number.isFinite(duration) && duration > 0
      ? Math.round((current / duration) * 1000)
      : 0);
    time.textContent = timeLabel(current);
  };

  playButton.addEventListener('click', () => {
    if (audio.paused) {
      audio.play().catch(() => {
        player.classList.add('unavailable');
        time.textContent = 'Unavailable';
      });
    } else {
      audio.pause();
    }
  });

  progress.addEventListener('input', () => {
    const duration = Number(audio.duration);
    if (Number.isFinite(duration) && duration > 0) {
      audio.currentTime = duration * (Number(progress.value) / 1000);
      updateProgress();
    }
  });

  audio.addEventListener('play', () => setPlaying(true));
  audio.addEventListener('pause', () => setPlaying(false));
  audio.addEventListener('ended', () => {
    audio.currentTime = 0;
    setPlaying(false);
    updateProgress();
  });
  audio.addEventListener('loadedmetadata', updateProgress);
  audio.addEventListener('durationchange', updateProgress);
  audio.addEventListener('timeupdate', updateProgress);
  audio.addEventListener('error', () => {
    player.classList.add('unavailable');
    playButton.disabled = true;
    time.textContent = 'Unavailable';
  });

  return player;
}
