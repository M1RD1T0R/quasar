/* Input normalisation. Everything the client sends passes through here. */

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export const LIMITS = {
  username: { min: 3, max: 20 },
  password: { min: 8, max: 200 },
  displayName: 32,
  roomName: 40,
  message: 4000,
  bio: 190,
  pronouns: 24,
  statusText: 80,
  topic: 200,
  threadName: 60,
  nickname: 32,
  emojiName: 32,
  attachments: 10,
  pollOptions: 10,
};

export const STATUSES = ['online', 'idle', 'dnd', 'invisible'];
export const NOTIFY_LEVELS = ['all', 'mentions', 'none'];

export function normUsername(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, LIMITS.username.max);
}

/** Keep the typed capitalisation for display; uniqueness stays case-insensitive. */
export function normUsernameDisplay(value) {
  return String(value ?? '').trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, LIMITS.username.max);
}

export function usernameError(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 'Pick a username.';
  if (raw.length < LIMITS.username.min) return `Usernames need at least ${LIMITS.username.min} characters.`;
  if (raw.length > LIMITS.username.max) return `Usernames can be at most ${LIMITS.username.max} characters.`;
  if (!/^[A-Za-z0-9_]+$/.test(raw)) return 'Usernames can only use letters, numbers and underscores.';
  return null;
}

export function passwordError(value) {
  const raw = String(value ?? '');
  if (!raw) return 'Pick a password.';
  if (raw.length < LIMITS.password.min) return `Passwords need at least ${LIMITS.password.min} characters.`;
  if (raw.length > LIMITS.password.max) return 'That password is too long.';
  return null;
}

const oneLine = (value, max) =>
  String(value ?? '').replace(CONTROL, '').replace(/\s+/g, ' ').trim().slice(0, max);

export function normDisplayName(value, fallback) {
  return oneLine(value, LIMITS.displayName) || fallback;
}

export function normBio(value) {
  return String(value ?? '').replace(CONTROL, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, LIMITS.bio);
}

export const normPronouns = v => oneLine(v, LIMITS.pronouns);
export const normStatusText = v => oneLine(v, LIMITS.statusText);
export const normTopic = v => oneLine(v, LIMITS.topic);
export const normThreadName = v => oneLine(v, LIMITS.threadName);
export const normNickname = v => oneLine(v, LIMITS.nickname);
export const normRoomName = v => oneLine(v, LIMITS.roomName);

export function normStatus(value) {
  const s = String(value ?? '').toLowerCase();
  return STATUSES.includes(s) ? s : 'online';
}

export function normNotify(value) {
  const s = String(value ?? '').toLowerCase();
  return NOTIFY_LEVELS.includes(s) ? s : 'all';
}

export function normEmoji(value) {
  const clean = String(value ?? '').replace(CONTROL, '').trim().slice(0, 16);
  if (clean && /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(clean)) return clean;
  return String.fromCodePoint(0x1f525);
}

/** Status emoji may legitimately be empty. */
export function normStatusEmoji(value) {
  const clean = String(value ?? '').replace(CONTROL, '').trim().slice(0, 16);
  if (!clean) return '';
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(clean) ? clean : '';
}

export function normColor(value, fallback = '#8b7cff') {
  return /^#[0-9a-fA-F]{6}$/.test(String(value)) ? String(value).toLowerCase() : fallback;
}

export function normCode(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
}

export function normMessage(value) {
  return String(value ?? '').replace(CONTROL, '').replace(/[ \t]+$/gm, '').trim().slice(0, LIMITS.message + 1);
}

export function normEmojiName(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, LIMITS.emojiName);
}

export function normSlowmode(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(21600, Math.floor(n));
}

/** Client preferences are a small allowlisted object, never arbitrary JSON. */
export function normPrefs(value) {
  const src = value && typeof value === 'object' ? value : {};
  const out = {};
  if (typeof src.theme === 'string') out.theme = src.theme === 'light' ? 'light' : 'dark';
  if (typeof src.sound === 'boolean') out.sound = src.sound;
  if (typeof src.desktopNotifications === 'boolean') out.desktopNotifications = src.desktopNotifications;
  if (typeof src.compact === 'boolean') out.compact = src.compact;
  if (typeof src.showAvatars === 'boolean') out.showAvatars = src.showAvatars;
  if (typeof src.reduceMotion === 'boolean') out.reduceMotion = src.reduceMotion;
  if (typeof src.fontScale === 'number') out.fontScale = Math.min(1.3, Math.max(0.85, src.fontScale));
  if (typeof src.sendOnEnter === 'boolean') out.sendOnEnter = src.sendOnEnter;
  if (typeof src.showMemberList === 'boolean') out.showMemberList = src.showMemberList;
  return out;
}

const ADJ = ['cosmic', 'stellar', 'nebula', 'quasar', 'pulsar', 'nova', 'lunar', 'solar', 'astral', 'void', 'photon', 'orbit'];
const NOUN = ['comet', 'meteor', 'galaxy', 'planet', 'rocket', 'saturn', 'venus', 'orion', 'lyra', 'draco', 'atlas', 'rigel'];

export function roomCode() {
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  return `${pick(ADJ)}-${pick(NOUN)}-${Math.floor(Math.random() * 90 + 10)}`;
}

export function titleFromCode(code) {
  return code.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}
