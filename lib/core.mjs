import { query, one, many } from './db.mjs';
import { LIMITS } from './validate.mjs';

/* ── realtime hook ────────────────────────────────────────────────────────
 * Netlify Server registers a broadcaster so mutations reach open WebSockets
 * immediately. The serverless fallback has none and clients poll instead.
 * --------------------------------------------------------------------- */
let broadcaster = null;
export function setBroadcaster(fn) { broadcaster = fn; }

/* Lets the push sender skip people who already have the app open. */
let presenceProbe = null;
export function setPresenceProbe(fn) { presenceProbe = fn; }
export const getPresenceProbe = () => presenceProbe;
export const hasRealtime = () => !!broadcaster;

/** Push to everyone watching a room (and their inbox sockets). */
export function push(roomId, event) {
  if (!broadcaster) return;
  try { broadcaster(roomId, event); } catch (err) { console.error('[quasar] push failed:', err.message); }
}
/** Push to one user's inbox sockets only (friend requests, DM invites…). */
export function pushUser(userId, event) {
  if (!broadcaster) return;
  try { broadcaster(null, event, userId); } catch (err) { console.error('[quasar] pushUser failed:', err.message); }
}

export const ONLINE_WINDOW_MS = 60_000;
export const TYPING_WINDOW_MS = 6_000;
export const INITIAL_PAGE = 50;
export const HISTORY_PAGE = 50;
export const REACTION_WINDOW = 400;

/* ── HTTP helpers ─────────────────────────────────────────────────────── */

export const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
export const fail = (message, status = 400) => json({ error: message }, status);

export async function body(req) {
  try {
    const text = await req.text();
    if (!text || text.length > 200_000) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

export function bearer(req) {
  const header = req.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (match) return match[1].trim();
  // <img>/<video> tags cannot send an Authorization header, so read-only GETs
  // may fall back to an httpOnly cookie set at login. Every mutation still
  // requires the Bearer token, so a cross-site form can never act for the user.
  if (req.method.toUpperCase() !== 'GET') return null;
  const cookie = req.headers.get('cookie') || '';
  const jar = /(?:^|;\s*)quasar_session=([^;]+)/.exec(cookie);
  return jar ? decodeURIComponent(jar[1]) : null;
}

/** httpOnly session cookie, so media loads natively in img/video/audio tags. */
export function sessionCookie(token, maxAgeSeconds = 60 * 60 * 24 * 60) {
  const secure = process.env.NETLIFY || process.env.QUASAR_SECURE_COOKIES ? '; Secure' : '';
  return `quasar_session=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure}`;
}
export const clearSessionCookie = () =>
  'quasar_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax';

/** Attach a Set-Cookie header to an existing JSON response. */
export function withCookie(response, cookie) {
  response.headers.append('Set-Cookie', cookie);
  return response;
}

export function clientIp(req, ctx) {
  // Netlify puts the real visitor IP in a header; ctx.ip is the proxy socket,
  // so trusting it first would make every IP ban hit the wrong address.
  return (req.headers.get('x-nf-client-connection-ip') || '').trim()
    || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || (req.headers.get('x-real-ip') || '').trim()
    || ctx?.ip
    || 'unknown';
}

/* ── shapes ───────────────────────────────────────────────────────────── */

/** Fields safe to show to anyone. */
/**
 * The account that runs this site. Configurable, defaults to the owner's handle.
 * The badge is derived from this on the SERVER, so it cannot be forged in the
 * browser, and a unique partial index guarantees only one account holds it.
 */
/**
 * BOOST used to be automatic. It is now gifted by the owner or staff, so the
 * default is off; FREE_NITRO=on restores it for everybody. Either way the
 * decision is made on the SERVER, so a client cannot grant itself perks.
 */
export const NITRO_FOR_ALL = String(process.env.FREE_NITRO || 'off').toLowerCase() === 'on';

/** BOOST is gifted, not automatic. Owner and staff always have it. */
export const holdsNitro = u => NITRO_FOR_ALL || !!u?.has_nitro || !!u?.is_owner || !!u?.is_staff;

/** A gifted BOOST is celebrated once per gift, even if the recipient was offline. */
export const boostUnlockPending = u => !!u?.has_nitro && !!u?.nitro_gifted_at
  && (!u?.boost_unlock_seen_at
    || new Date(u.boost_unlock_seen_at).getTime() < new Date(u.nitro_gifted_at).getTime());

const OWNER_RAW = (process.env.SITE_OWNER_USERNAME || 'M1RD1T0R').trim();
export const SITE_OWNER_USERNAME = OWNER_RAW.toLowerCase();

/**
 * Grant the site-owner flag to the matching account. Called on signup, login
 * and /api/me so an account created before this feature still gets the badge.
 * Returns the (possibly updated) user row.
 */
export async function claimSiteOwner(user) {
  if (!user || user.is_owner) return user;
  if (String(user.username || '').toLowerCase() !== SITE_OWNER_USERNAME) return user;
  try {
    // Also restore the intended capitalisation for accounts made before this.
    await query('UPDATE users SET is_owner = true, username_display = $2 WHERE id = $1',
      [user.id, OWNER_RAW]);
    return { ...user, is_owner: true, username_display: OWNER_RAW };
  } catch {
    // Another account already holds it (unique index) — leave this one alone.
    return user;
  }
}

export const publicUser = u => ({
  id: String(u.id),
  username: u.username,
  usernameDisplay: u.username_display || u.username,
  isOwner: !!u.is_owner,
  isStaff: !!u.is_staff,
  nitro: holdsNitro(u),
  boost: holdsNitro(u),
  displayName: u.display_name,
  emoji: u.emoji,
  color: u.color,
  banner: u.banner || '#7c5cff',
  bannerImage: u.banner_key ? `/api/files/${u.banner_key}` : null,
  avatar: u.avatar_key ? `/api/files/${u.avatar_key}` : null,
  bio: u.bio || '',
  pronouns: u.pronouns || '',
  status: u.status || 'online',
  statusText: u.status_text || '',
  statusEmoji: u.status_emoji || '',
});

/** Extra fields only the account owner may see. */
const nextProfileChange = (value, days) =>
  value ? new Date(new Date(value).getTime() + days * 86400000).getTime() : null;

export const privateUser = u => ({
  ...publicUser(u),
  boostUnlockPending: boostUnlockPending(u),
  prefs: u.prefs || {},
  createdAt: u.created_at ? new Date(u.created_at).getTime() : null,
  nextUsernameChangeAt: nextProfileChange(u.username_changed_at, 30),
  nextDisplayNameChangeAt: nextProfileChange(u.display_name_changed_at, 14),
});

/** Effective presence: 'invisible' reads as offline to everybody else. */
export function presenceOf(row, now = Date.now()) {
  const seen = row.last_seen ? new Date(row.last_seen).getTime() : 0;
  const live = now - seen < ONLINE_WINDOW_MS;
  if (!live) return 'offline';
  const s = row.status || 'online';
  return s === 'invisible' ? 'offline' : s;
}

/* ── room helpers ─────────────────────────────────────────────────────── */

export const roomByCode = code => one('SELECT * FROM rooms WHERE code = $1', [code]);
export const membership = (roomId, userId) =>
  one('SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, userId]);

export async function bumpRev(roomId) {
  await query('UPDATE rooms SET rev = rev + 1 WHERE id = $1', [roomId]);
}

export async function touchPresence(roomId, userId) {
  await query(
    `UPDATE room_members SET last_seen = now()
      WHERE room_id = $1 AND user_id = $2 AND last_seen < now() - interval '20 seconds'`,
    [roomId, userId]
  );
  await query(
    `UPDATE users SET last_seen = now()
      WHERE id = $1 AND last_seen < now() - interval '20 seconds'`,
    [userId]
  );
}

export async function membersOf(roomId, viewerId = null) {
  const rows = await many(
    `SELECT u.id, u.username, u.username_display, u.display_name, u.emoji, u.color, u.banner, u.banner_key, u.avatar_key, u.is_owner, u.is_staff, u.has_nitro,
            u.status, u.status_text, u.status_emoji, u.pronouns, u.bio, u.last_seen,
            m.last_seen AS room_seen, m.last_read_seq, m.role, m.nickname, m.notify, m.muted_until
       FROM room_members m JOIN users u ON u.id = m.user_id
      WHERE m.room_id = $1
      ORDER BY (m.role = 'owner') DESC, (m.role = 'admin') DESC, u.display_name`,
    [roomId]
  );
  const now = Date.now();
  return rows.map(r => ({
    ...publicUser(r),
    displayName: r.nickname || r.display_name,
    globalName: r.display_name,
    presence: presenceOf({ last_seen: r.last_seen, status: r.status }, now),
    online: presenceOf({ last_seen: r.last_seen, status: r.status }, now) !== 'offline',
    role: r.role,
    nickname: r.nickname || '',
    notify: viewerId && String(r.id) === String(viewerId) ? r.notify : undefined,
    mutedUntil: r.muted_until ? new Date(r.muted_until).getTime() : null,
    lastReadSeq: viewerId && String(r.id) === String(viewerId) ? Number(r.last_read_seq) : undefined,
  }));
}

export async function typingOf(roomId, exceptUserId, threadId = null) {
  const rows = await many(
    `SELECT t.user_id, u.display_name FROM typing t JOIN users u ON u.id = t.user_id
      WHERE t.room_id = $1 AND t.at > now() - interval '6 seconds' AND t.user_id <> $2`,
    [roomId, exceptUserId]
  );
  return rows.map(r => ({ userId: String(r.user_id), displayName: r.display_name }));
}

export async function reactionsFor(messageIds) {
  if (!messageIds.length) return {};
  const rows = await many(
    'SELECT message_id, emoji, user_id FROM reactions WHERE message_id = ANY($1::bigint[])',
    [messageIds]
  );
  const map = {};
  for (const r of rows) {
    const key = String(r.message_id);
    map[key] = map[key] || {};
    (map[key][r.emoji] = map[key][r.emoji] || []).push(String(r.user_id));
  }
  return map;
}

/** Poll results with safe voter identities, ready for the View Votes modal. */
export async function pollTallyFor(messageIds) {
  const ids = [...new Set((messageIds || []).map(String).filter(Boolean))];
  const out = {};
  if (!ids.length) return out;
  const rows = await many(
    `SELECT pv.message_id, pv.option, pv.user_id,
            u.username, u.username_display, u.display_name, u.avatar_key
       FROM poll_votes pv JOIN users u ON u.id = pv.user_id
      WHERE pv.message_id = ANY($1::bigint[])
      ORDER BY pv.created_at, pv.user_id`,
    [ids]);
  for (const id of ids) out[id] = { counts: {}, voters: {}, total: 0 };
  const unique = new Map();
  for (const row of rows) {
    const key = String(row.message_id);
    const tally = out[key];
    if (!tally) continue;
    const option = String(row.option);
    tally.counts[option] = (tally.counts[option] || 0) + 1;
    const voter = {
      id: String(row.user_id),
      username: row.username,
      usernameDisplay: row.username_display || row.username,
      displayName: row.display_name || row.username,
      avatar: row.avatar_key ? `/api/files/${row.avatar_key}` : null,
    };
    (tally.voters[option] = tally.voters[option] || []).push(voter);
    unique.set(`${key}:${String(row.user_id)}`, true);
  }
  for (const [key, tally] of Object.entries(out)) {
    tally.total = [...unique.keys()].filter(k => k.startsWith(`${key}:`)).length;
  }
  return out;
}

export async function audit(roomId, actorId, action, targetId = null, detail = {}) {
  await query(
    'INSERT INTO audit_log (room_id, actor_id, action, target_id, detail) VALUES ($1, $2, $3, $4, $5)',
    [roomId, actorId, action, targetId, JSON.stringify(detail)]
  );
}

/* ── message shaping ──────────────────────────────────────────────────── */

export const MESSAGE_SELECT = `
  SELECT m.*, u.username, u.username_display, u.display_name, u.emoji, u.color, u.avatar_key, u.is_owner, u.is_staff, u.has_nitro,
         rm.nickname, rm.role,
         r.id AS reply_id, r.body AS reply_body, r.deleted_at AS reply_deleted_at,
         r.attachments AS reply_attachments,
         ru.display_name AS reply_display_name, ru.emoji AS reply_emoji
    FROM messages m
    JOIN users u ON u.id = m.user_id
    LEFT JOIN room_members rm ON rm.room_id = m.room_id AND rm.user_id = m.user_id
    LEFT JOIN messages r ON r.id = m.reply_to
    LEFT JOIN users ru ON ru.id = r.user_id`;

export function shapeMessage(row, reactionMap, viewerId = null) {
  const deleted = !!row.deleted_at;
  const replyDeleted = !!row.reply_deleted_at;
  const meta = row.meta || {};
  return {
    id: String(row.id),
    seq: Number(row.seq),
    roomId: row.room_id ? String(row.room_id) : undefined,
    threadId: row.thread_id ? String(row.thread_id) : null,
    userId: String(row.user_id),
    username: row.username,
    usernameDisplay: row.username_display || row.username,
    isOwner: !!row.is_owner,
    isStaff: !!row.is_staff,
    nitro: holdsNitro(row),
    boost: holdsNitro(row),
    displayName: row.nickname || row.display_name,
    emoji: row.emoji,
    color: row.color,
    avatar: row.avatar_key ? `/api/files/${row.avatar_key}` : null,
    role: row.role || 'member',
    kind: row.kind || 'chat',
    body: deleted ? '' : row.body,
    html: deleted ? '' : (row.html ?? undefined),
    deleted,
    editedAt: row.edited_at ? new Date(row.edited_at).getTime() : null,
    pinned: !!row.pinned_at,
    ts: new Date(row.created_at).getTime(),
    replyTo: row.reply_id ? {
      id: String(row.reply_id),
      displayName: row.reply_display_name,
      emoji: row.reply_emoji,
      deleted: replyDeleted,
      body: replyDeleted ? '' : String(row.reply_body || '').slice(0, 160),
      hasAttachment: Array.isArray(row.reply_attachments) && row.reply_attachments.length > 0,
    } : null,
    mentions: (row.mentions || []).map(String),
    mentionEveryone: !!row.mention_everyone,
    mentioned: viewerId
      ? (row.mentions || []).some(id => String(id) === String(viewerId))
      : false,
    attachments: deleted ? [] : (row.attachments || []),
    reactions: reactionMap[String(row.id)] || {},
    replyCount: Number(row.reply_count || 0),
    meta: deleted ? {} : meta,
    bookmarked: undefined,
  };
}

export async function fetchMessages(roomId, { since = 0, before = null, limit = INITIAL_PAGE, threadId = null, viewerId = null } = {}) {
  // Build the parameter list in order so placeholder numbers always line up.
  const params = [roomId];
  let threadClause = 'AND m.thread_id IS NULL';
  if (threadId) {
    params.push(threadId);
    threadClause = `AND m.thread_id = $${params.length}`;
  }
  const add = value => { params.push(value); return `$${params.length}`; };

  let sql;
  if (before != null) {
    const cursor = add(before), lim = add(limit);
    sql = `${MESSAGE_SELECT} WHERE m.room_id = $1 AND m.seq < ${cursor} ${threadClause} ORDER BY m.seq DESC LIMIT ${lim}`;
  } else if (since === 0) {
    const lim = add(limit);
    sql = `${MESSAGE_SELECT} WHERE m.room_id = $1 ${threadClause} ORDER BY m.seq DESC LIMIT ${lim}`;
  } else {
    const cursor = add(since), lim = add(limit);
    sql = `${MESSAGE_SELECT} WHERE m.room_id = $1 AND m.seq > ${cursor} ${threadClause} ORDER BY m.seq ASC LIMIT ${lim}`;
  }
  const rows = await many(sql, params);
  if (before != null || since === 0) rows.reverse();
  const reactionMap = await reactionsFor(rows.map(r => r.id));
  return rows.map(r => shapeMessage(r, reactionMap, viewerId));
}

/** Load one message with its reactions, for push payloads. */
export async function messageById(id, viewerId = null) {
  const row = await one(`${MESSAGE_SELECT} WHERE m.id = $1`, [id]);
  if (!row) return null;
  const map = await reactionsFor([row.id]);
  return shapeMessage(row, map, viewerId);
}

export { LIMITS };
