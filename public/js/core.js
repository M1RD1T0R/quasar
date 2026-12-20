/* ── shared state, storage, API and DOM helpers ───────────────────────── */

export const S = {
  token: null,
  user: null,
  rooms: [],
  friends: { friends: [], incoming: [], outgoing: [], blocked: [] },
  code: null,            // open room code
  room: null,            // open room meta
  members: [],
  permissions: {},
  messages: [],
  polls: {},
  emoji: [],
  allEmoji: [],          // BOOST: every custom emoji on the site
  lastReadSeq: 0,
  unreadMarker: null,
  hasMore: false,
  seq: 0, rev: -1,
  replyTo: null,
  uploads: [],           // pending attachments
  editing: null,
  thread: null,          // open thread {id,name,root}
  threadMessages: [],
  view: 'empty',         // empty | chat | friends | saved
  friendTab: 'online',
  rightPanel: null,      // members | threads | pins | search | thread
  typing: new Map(),
  ws: null, inbox: null,
  pollTimer: null, wsRetry: null, pingTimer: null,
  inboxRetry: null, inboxPing: null,
  syncing: false,
  nativePush: false,
  prefs: { theme: 'dark', sound: true, compact: false, showAvatars: true,
           desktopNotifications: false, reduceMotion: false, fontScale: 1,
           sendOnEnter: true, showMemberList: true },
  timedOutUntil: null,
  notify: 'all',
};

/* ── storage ─────────────────────────────────────────────────────────── */

const KEY = 'quasar.';
export const store = {
  get(k, fallback = null) {
    try { const v = localStorage.getItem(KEY + k); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(KEY + k); } catch { /* ignore */ } },
};

/* ── DOM ─────────────────────────────────────────────────────────────── */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;          // only server-rendered HTML
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ── time ────────────────────────────────────────────────────────────── */

const pad = n => String(n).padStart(2, '0');
export function clockTime(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function shortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate())
    - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  if (days === 0) return clockTime(ts);
  if (days === 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
export function fullTime(ts) {
  return new Date(ts).toLocaleString(undefined, {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}
/** Conversation header stamp: "Today at 16:12", "Yesterday at 16:12", else date. */
export function messageTime(ts) {
  const d = new Date(ts), now = new Date();
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate())
    - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  if (days === 0) return `Today at ${clockTime(ts)}`;
  if (days === 1) return `Yesterday at ${clockTime(ts)}`;
  return `${d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' })} ${clockTime(ts)}`;
}

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function dayLabel(ts) {
  const d = new Date(ts), now = new Date();
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate())
    - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}
export function relTime(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
export function fileSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

/* ── API ─────────────────────────────────────────────────────────────── */

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
    this.serverMessage = message;
    this.rateLimited = status === 429;
  }
}

export async function api(path, { method = 'GET', body, raw, headers = {}, auth = true } = {}) {
  const h = { ...headers };
  if (auth && S.token) h.Authorization = 'Bearer ' + S.token;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try {
    res = await fetch(path, { method, headers: h, body: payload });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection.', 0);
  }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : null;
  if (!res.ok) {
    if (res.status === 401 && auth && S.token) {
      window.dispatchEvent(new CustomEvent('quasar:unauthorized'));
    }
    if (res.status === 403 && data?.banned) {
      window.dispatchEvent(new CustomEvent('quasar:banned', { detail: data.banned }));
    }
    const message = res.status === 429 ? '' : (data?.error || `Request failed (${res.status})`);
    throw new ApiError(message, res.status);
  }
  return data;
}


/* ── BOOST ───────────────────────────────────────────────────────────── */

/** Real limits, refreshed from /api/nitro after sign-in. */
export const NITRO = {
  enabled: false, maxBytes: 8 * 1024 * 1024, partBytes: 4 * 1024 * 1024, quotaMb: 200,
  unlimited: false, quotaUnlimited: false,
  emojiPerRoom: 50, emojiAnywhere: false, bannerPicture: false, animatedAvatar: false,
  nitroMaxBytes: Number.MAX_SAFE_INTEGER, profileMaxBytes: 150 * 1024 * 1024,
  profileQuotaMb: 250, messageChars: 2000, boostUnlockPending: false,
};

export async function loadNitro() {
  try {
    const info = await api('/api/nitro');
    NITRO.maxBytes = info.uploads?.maxBytes ?? NITRO.maxBytes;
    NITRO.partBytes = info.uploads?.partBytes ?? NITRO.partBytes;
    NITRO.quotaMb = info.uploads?.quotaUnlimited ? null : (info.uploads?.quotaMb ?? NITRO.quotaMb);
    NITRO.unlimited = info.uploads?.unlimited === true;
    NITRO.quotaUnlimited = info.uploads?.quotaUnlimited === true;
    NITRO.profileMaxBytes = info.uploads?.profileMaxBytes ?? NITRO.profileMaxBytes;
    NITRO.profileQuotaMb = info.uploads?.profileQuotaMb ?? NITRO.profileQuotaMb;
    NITRO.emojiPerRoom = info.emojiPerRoom ?? NITRO.emojiPerRoom;
    NITRO.messageChars = info.enabled ? (info.messageChars ?? 4000) : 2000;
    NITRO.enabled = info.enabled === true;
    NITRO.emojiAnywhere = info.emojiAnywhere === true;
    NITRO.bannerPicture = info.bannerPicture === true;
    NITRO.animatedAvatar = info.animatedAvatar === true;
    NITRO.nitroMaxBytes = info.uploads?.nitroMaxBytes ?? NITRO.nitroMaxBytes;
    NITRO.canGift = info.canGift === true;
    NITRO.boostUnlockPending = info.boostUnlockPending === true;
  } catch { /* defaults are fine */ }
  return NITRO;
}

export const mb = n => (n / 1048576).toFixed(n % 1048576 ? 1 : 0);

/** Red STAFF badge. Server-derived, like the owner badge. */
export function staffTag(opts = {}) {
  const shield = String.fromCodePoint(0x1F6E1);
  return el('span', {
    class: 'staff-tag' + (opts.small ? ' small' : ''),
    title: 'Staff — helps run this QUASAR site',
    text: opts.small ? shield : shield + ' STAFF',
  });
}

/** The original QUASAR BOOST emblem: a comet lifting through an orbit. */
export function boostEmblem(opts = {}) {
  const size = opts.hero ? 'hero' : (opts.large ? 'large' : (opts.small ? 'small' : ''));
  return el('span', {
    class: 'boost-emblem ' + size,
    'aria-hidden': 'true',
    html: `<svg viewBox="0 0 64 64" role="img">
      <defs>
        <linearGradient id="boostCore" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#67e8f9"/><stop offset=".48" stop-color="#a78bfa"/><stop offset="1" stop-color="#f472b6"/>
        </linearGradient>
      </defs>
      <ellipse cx="32" cy="32" rx="27" ry="11" fill="none" stroke="url(#boostCore)" stroke-width="2.2" opacity=".52" transform="rotate(-28 32 32)"/>
      <path d="M35.8 7.5 18.2 34.1h10.2L25.9 56.5 46.2 28.1H35.6z" fill="url(#boostCore)"/>
      <circle cx="32" cy="32" r="5.2" fill="#fff" opacity=".9"/>
    </svg>`,
  });
}

/** The BOOST badge. Gifted by the owner or staff. */
export function boostTag(opts = {}) {
  return el('span', {
    class: 'boost-tag nitro-tag' + (opts.small ? ' small' : ''),
    title: 'BOOST — gifted by the owner or staff',
  }, boostEmblem({ small: opts.small }), opts.small ? null : el('span', { text: 'BOOST' }));
}

/** Compatibility alias for older modules and tests. */
export const nitroTag = boostTag;

/** Every custom emoji, this chat's first. BOOST lets you use them anywhere. */
export function emojiCatalogue() {
  const out = [];
  const seen = new Set();
  // Without BOOST you can use this chat's emoji only (you can still SEE others).
  const pool = NITRO.emojiAnywhere ? [...(S.emoji || []), ...(S.allEmoji || [])] : (S.emoji || []);
  for (const e of pool) {
    if (!e || seen.has(e.name)) continue;
    seen.add(e.name);
    out.push(e);
  }
  return out;
}

export async function refreshEmoji() {
  try { S.allEmoji = (await api('/api/emoji')).emoji || []; }
  catch { /* keep what we have */ }
  return S.allEmoji;
}

const UPLOAD_MIME_ALIASES = new Map([
  ['video/mkv', 'video/x-matroska'],
  ['video/x-mkv', 'video/x-matroska'],
  ['video/matroshka', 'video/x-matroska'],
  ['video/x-matroska', 'video/x-matroska'],
]);

export function normalizeUploadMime(mime, filename) {
  const clean = String(mime || '').split(';')[0].trim().toLowerCase();
  const name = String(filename || '').trim().toLowerCase();
  if (name.endsWith('.apk')) return 'application/vnd.android.package-archive';
  if (name.endsWith('.mkv')) return 'video/x-matroska';
  return UPLOAD_MIME_ALIASES.get(clean) || clean;
}

/**
 * Upload one file. Small files go in a single request; anything bigger is cut
 * into parts because Netlify caps one request at about 6 MB. The server joins
 * them, so a 50 MB video works the same as a 1 MB picture.
 */
export async function uploadBlob(file, { room = null, onProgress = null, purpose = 'file' } = {}) {
  const mime = normalizeUploadMime(file.type, file.name) || 'application/octet-stream';
  const report = f => { if (onProgress) { try { onProgress(Math.min(1, f)); } catch { /* ignore */ } } };
  const profile = purpose === 'profile';
  const maxBytes = profile ? NITRO.profileMaxBytes : NITRO.maxBytes;

  if (file.size > maxBytes) {
    const what = profile ? 'Profile pictures and backgrounds' : 'Files';
    throw new ApiError(`${file.name} is ${mb(file.size)} MB. ${what} max out at ${mb(maxBytes)} MB.`, 413);
  }
  if (profile && !mime.startsWith('image/')) {
    throw new ApiError('Profile pictures and backgrounds must be images.', 415);
  }

  if (file.size <= NITRO.partBytes) {
    const params = new URLSearchParams();
    if (room) params.set('room', room);
    if (profile) params.set('purpose', 'profile');
    const q = params.size ? `?${params}` : '';
    const res = await api('/api/upload' + q, {
      method: 'POST', raw: file,
      headers: { 'Content-Type': mime, 'X-Filename': encodeURIComponent(file.name), 'X-Upload-Purpose': purpose },
    });
    report(1);
    return res;
  }

  const start = await api('/api/upload/start', {
    method: 'POST', body: { filename: file.name, mime, size: file.size, room, purpose },
  });
  try {
    for (let i = 0; i < start.parts; i++) {
      const chunk = file.slice(i * start.partSize, Math.min(file.size, (i + 1) * start.partSize));
      await api(`/api/upload/part?id=${start.uploadId}&index=${i}`, {
        method: 'POST', raw: chunk, headers: { 'Content-Type': 'application/octet-stream', 'X-Upload-Purpose': purpose },
      });
      report((i + 1) / start.parts);
    }
    return await api('/api/upload/finish', { method: 'POST', body: { uploadId: start.uploadId } });
  } catch (err) {
    await api('/api/upload/abort', { method: 'POST', body: { uploadId: start.uploadId } }).catch(() => {});
    throw err;
  }
}


/**
 * A custom emoji image that degrades to its :name: if the file is gone.
 * Emoji are site-wide now, so one deleted file must not leave broken images
 * scattered through every chat.
 */
export function emojiImage(e) {
  const img = el('img', { src: e.url, alt: e.name, loading: 'lazy' });
  img.addEventListener('error', () => {
    img.replaceWith(el('span', { class: 'emoji-missing', text: ':' + e.name + ':' }));
  });
  return img;
}

/** Same protection for emoji inside server-rendered message HTML. */
export function guardEmojiImages(root) {
  for (const img of root.querySelectorAll('img.custom-emoji')) {
    img.addEventListener('error', () => {
      img.replaceWith(el('span', { class: 'emoji-missing', text: img.getAttribute('alt') || ':emoji:' }));
    });
  }
}


/* ── push notifications ───────────────────────────────────────────────── */

export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function urlKeyToBytes(base64) {
  const padded = (base64 + '='.repeat((4 - base64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

/** Ask permission, subscribe this device, and tell the server. */
export async function enablePush() {
  if (!pushSupported()) throw new ApiError('This browser cannot show notifications.', 0);
  let permission = Notification.permission;
  if (permission !== 'granted') permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new ApiError('Notifications are blocked for this site. Allow them in your browser settings.', 0);

  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api('/api/push/key');
  if (!publicKey) throw new ApiError('The server has no notification key yet. Try again in a moment.', 0);

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKeyToBytes(publicKey) });
  }
  await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
  return true;
}

export async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    } else {
      await api('/api/push/unsubscribe', { method: 'POST', body: {} }).catch(() => {});
    }
  } catch { /* nothing to undo */ }
  return true;
}

/** Re-register silently on load so a subscription survives browser resets. */
export async function refreshPush() {
  if (S.nativePush) return false;
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  if (S.prefs.desktopNotifications === false) return false;
  try { return await enablePush(); } catch { return false; }
}

/** Register the Firebase token passed into the app by the Android wrapper. */
export async function registerFcmToken(token) {
  const value = String(token || '').trim();
  if (!value) return false;
  await api('/api/push/fcm/subscribe', {
    method: 'POST',
    body: { token: value, platform: 'android' },
  });
  S.nativePush = true;
  await disablePush().catch(() => {});
  store.set('nativePush', true);
  return true;
}

/** Does this URL actually decode as an image? Used to catch storage failures. */
export function probeImage(url, timeoutMs = 20000) {
  return new Promise(resolve => {
    const img = new Image();
    let done = false;
    const finish = v => { if (!done) { done = true; img.src = ''; resolve(v); } };
    img.onload = () => finish(img.naturalWidth > 0);
    img.onerror = () => finish(false);
    setTimeout(() => finish(false), timeoutMs);
    img.src = url + (url.includes('?') ? '&' : '?') + 'probe=' + Date.now();
  });
}

/**
 * Make a gallery photo safe to upload.
 *  - GIFs pass through untouched so they keep animating.
 *  - Anything the browser can decode is re-encoded to JPEG when it is huge or
 *    in a format the server does not accept (Samsung HEIC/HEIF, BMP, ...).
 *  - If it cannot be decoded at all, we say so instead of uploading a file
 *    that would never display.
 */
export async function prepareImage(file, { maxEdge = 2048, maxBytes = 8 * 1024 * 1024, strictMaxBytes = false } = {}) {
  const type = (file.type || '').toLowerCase();
  if (strictMaxBytes && file.size > maxBytes) {
    throw new ApiError(`${file.name} is ${mb(file.size)} MB. Images max out at ${mb(maxBytes)} MB.`, 413);
  }
  if (type === 'image/gif') return file;
  const accepted = ['image/png', 'image/jpeg', 'image/webp', 'image/avif'];
  if (accepted.includes(type) && file.size <= maxBytes) return file;

  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    bitmap = await new Promise(resolve => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }
  if (!bitmap) {
    throw new ApiError(
      `Your phone saved this picture as ${type || 'an unknown format'}, which chat cannot show. `
      + 'Open it in your gallery, take a screenshot of it, and upload the screenshot instead.', 415);
  }
  const w = bitmap.width || bitmap.naturalWidth;
  const h = bitmap.height || bitmap.naturalHeight;
  const scale = maxEdge ? Math.min(1, maxEdge / Math.max(w, h)) : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (bitmap.close) bitmap.close();
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.9));
  if (!blob) throw new ApiError('That picture could not be read. Try a different one.', 415);
  const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
  return new File([blob], name, { type: 'image/jpeg' });
}

/** Banner as CSS: a picture when set, otherwise the chosen colour. */
export function bannerStyle(u) {
  return u?.bannerImage
    ? `background-image:url("${u.bannerImage}");background-size:cover;background-position:center`
    : `background:${u?.banner || u?.color || '#7c5cff'}`;
}

/* ── avatars ─────────────────────────────────────────────────────────── */

export const PALETTE = ['#8b5cf6', '#22d3ee', '#f472b6', '#22c55e', '#f59e0b', '#60a5fa', '#f43f5e', '#a78bfa'];

/** Render an avatar into a node: uploaded image if present, else emoji. */
export function paintAvatar(node, entity, { presence = null, size = null } = {}) {
  node.textContent = '';
  node.style.background = entity?.color || '#8b5cf6';
  node.style.position = 'relative';
  node.style.overflow = 'hidden';
  if (size) { node.style.width = size + 'px'; node.style.height = size + 'px'; }
  if (entity?.avatar) {
    const img = el('img', { src: entity.avatar, alt: '', loading: 'lazy' });
    img.style.position = 'absolute';
    img.style.inset = '0';
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.minHeight = '0';
    img.style.maxHeight = '100%';
    img.style.objectFit = 'cover';
    img.style.display = 'block';
    img.style.borderRadius = 'inherit';
    img.addEventListener('error', () => { img.remove(); node.textContent = entity.emoji || '🙂'; });
    node.append(img);
  } else {
    node.textContent = entity?.emoji || '🙂';
  }
  if (presence) {
    node.append(el('span', { class: `presence-dot presence-${presence}` }));
  }
  return node;
}

/** Gold site-owner badge. `isOwner` always comes from the server. */
export function ownerTag(opts = {}) {
  const crown = String.fromCodePoint(0x1F451);
  return el('span', {
    class: 'owner-tag' + (opts.small ? ' small' : ''),
    title: opts.title || 'Site owner \u2014 the person who runs QUASAR',
    text: opts.small ? crown : crown + ' OWNER',
  });
}

export function avatarNode(entity, cls = 'ci-avatar', presence = null) {
  return paintAvatar(el('div', { class: cls }), entity, { presence });
}

/* ── toasts ──────────────────────────────────────────────────────────── */

export function toast(message, kind = '') {
  if (!message) return;
  const node = el('div', { class: 'toast ' + kind, text: message });
  $('#toasts').append(node);
  setTimeout(() => {
    node.style.transition = 'opacity .25s, transform .25s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(8px)';
    setTimeout(() => node.remove(), 260);
  }, kind === 'err' ? 4200 : 2600);
}

/* ── sound ───────────────────────────────────────────────────────────── */

let audioCtx = null;
export function ping(kind = 'in') {
  if (!S.prefs.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.type = 'sine';
    const base = kind === 'out' ? 660 : kind === 'mention' ? 880 : 520;
    osc.frequency.setValueAtTime(base, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(base * 1.35, audioCtx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.09, audioCtx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.22);
    osc.start(); osc.stop(audioCtx.currentTime + 0.24);
  } catch { /* audio blocked */ }
}

/* ── preferences ─────────────────────────────────────────────────────── */

export function applyPrefs() {
  const p = S.prefs;
  document.documentElement.dataset.theme = p.theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.motion = p.reduceMotion ? 'reduced' : 'full';
  document.documentElement.style.setProperty('--font-scale', String(p.fontScale || 1));
  document.body.classList.toggle('compact', !!p.compact);
  document.body.classList.toggle('no-avatars', p.showAvatars === false);
}

export async function savePrefs(patch) {
  S.prefs = { ...S.prefs, ...patch };
  applyPrefs();
  store.set('prefs', S.prefs);
  try { await api('/api/me/prefs', { method: 'POST', body: { prefs: patch } }); }
  catch { /* offline: local copy still applies */ }
}

/* ── context menu ────────────────────────────────────────────────────── */

export function contextMenu(x, y, items) {
  const menu = $('#ctxMenu');
  menu.textContent = '';
  for (const item of items) {
    if (item.sep) { menu.append(el('div', { class: 'ctx-sep' })); continue; }
    if (item.label && !item.action) { menu.append(el('div', { class: 'ctx-label', text: item.label })); continue; }
    menu.append(el('button', {
      class: 'ctx-item' + (item.danger ? ' danger' : ''),
      onclick: () => { hideContextMenu(); item.action(); },
    }, item.icon || '', item.label));
  }
  menu.classList.remove('hidden');
  const rect = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, window.innerWidth - rect.width - 8) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - rect.height - 8) + 'px';
}
export function hideContextMenu() { $('#ctxMenu').classList.add('hidden'); }

document.addEventListener('click', e => {
  if (!e.target.closest('#ctxMenu')) hideContextMenu();
});
document.addEventListener('scroll', hideContextMenu, true);

/* ── misc ────────────────────────────────────────────────────────────── */

export function hashCode() {
  const m = /^#\/(?:r|t)\/([a-z0-9-]+)/i.exec(location.hash);
  return m ? m[1].toLowerCase() : null;
}

export function isScrolledNearBottom(node, px = 140) {
  return node.scrollHeight - node.scrollTop - node.clientHeight < px;
}

export function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/** Username → member lookup for the open room. */
export function memberByUsername(username) {
  return S.members.find(m => m.username === String(username).toLowerCase());
}
export function memberById(id) {
  return S.members.find(m => String(m.id) === String(id));
}
