import { query, one, many } from './db.mjs';
import {
  json, fail, body, publicUser, privateUser, presenceOf, pushUser, push, bumpRev, holdsNitro,
} from './core.mjs';
import {
  normUsername, normUsernameDisplay, usernameError, normDisplayName, normBio, normPronouns, normColor, normEmoji,
  normStatus, normStatusText, normStatusEmoji, normPrefs, LIMITS,
} from './validate.mjs';

/* ── friendship helpers ───────────────────────────────────────────────── */

/** Relationship from viewer -> other, accounting for both row directions. */
export async function relation(viewerId, otherId) {
  const rows = await many(
    `SELECT * FROM friendships
      WHERE (requester_id = $1 AND addressee_id = $2)
         OR (requester_id = $2 AND addressee_id = $1)`,
    [viewerId, otherId]
  );
  for (const r of rows) {
    if (r.state === 'blocked') {
      return String(r.requester_id) === String(viewerId) ? 'blocked' : 'blocked_by';
    }
  }
  for (const r of rows) {
    if (r.state === 'accepted') return 'friends';
    if (r.state === 'pending') {
      return String(r.requester_id) === String(viewerId) ? 'outgoing' : 'incoming';
    }
  }
  return 'none';
}

export async function isBlockedEither(a, b) {
  const rel = await relation(a, b);
  return rel === 'blocked' || rel === 'blocked_by';
}

const shapeFriend = (r, now) => ({
  ...publicUser(r),
  presence: presenceOf(r, now),
  since: new Date(r.since || r.created_at).getTime(),
  requestId: String(r.fid),
  direction: r.direction,
});

export async function listFriends(userId) {
  const rows = await many(
    `SELECT f.id AS fid, f.state, f.created_at, f.requester_id, f.addressee_id,
            u.id, u.username, u.username_display, u.is_owner, u.is_staff, u.has_nitro, u.display_name, u.emoji, u.color, u.banner, u.banner_key, u.avatar_key,
            u.bio, u.pronouns, u.status, u.status_text, u.status_emoji, u.last_seen
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
      WHERE (f.requester_id = $1 OR f.addressee_id = $1) AND u.deleted_at IS NULL
      ORDER BY u.display_name`,
    [userId]
  );
  const now = Date.now();
  const out = { friends: [], incoming: [], outgoing: [], blocked: [] };
  for (const r of rows) {
    const mine = String(r.requester_id) === String(userId);
    const entry = shapeFriend({ ...r, direction: mine ? 'outgoing' : 'incoming' }, now);
    if (r.state === 'accepted') out.friends.push(entry);
    else if (r.state === 'pending') (mine ? out.outgoing : out.incoming).push(entry);
    else if (r.state === 'blocked' && mine) out.blocked.push(entry);
  }
  return out;
}

/* ── profile ──────────────────────────────────────────────────────────── */

const PROFILE_CHANGE_DAY_MS = 86400000;

function profileChangeAvailableAt(value, days) {
  return value ? new Date(new Date(value).getTime() + days * PROFILE_CHANGE_DAY_MS).getTime() : null;
}

function profileCooldownMessage(what, availableAt) {
  const date = new Date(availableAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return `You can change your ${what} again on ${date}.`;
}

export async function updateProfile(req, user) {
  const b = await body(req);

  let username = user.username;
  let usernameDisplay = user.username_display || user.username;
  let usernameChanged = false;
  if (b.username != null) {
    const rawUsername = String(b.username ?? '').trim();
    const usernameProblem = usernameError(rawUsername);
    if (usernameProblem) return fail(usernameProblem);
    const nextUsername = normUsername(rawUsername);
    const nextUsernameDisplay = normUsernameDisplay(rawUsername) || nextUsername;
    usernameChanged = nextUsername !== user.username
      || nextUsernameDisplay !== (user.username_display || user.username);
    if (usernameChanged) {
      const availableAt = profileChangeAvailableAt(user.username_changed_at, 30);
      if (availableAt && availableAt > Date.now()) {
        return fail(profileCooldownMessage('username', availableAt), 429);
      }
      const taken = await one('SELECT 1 FROM users WHERE username=$1 AND id<>$2', [nextUsername, user.id]);
      if (taken) return fail('That username is taken. Try another one.', 409);
      username = nextUsername;
      usernameDisplay = nextUsernameDisplay;
    }
  }

  const displayName = b.displayName != null ? normDisplayName(b.displayName, user.display_name) : user.display_name;
  const displayNameChanged = displayName !== user.display_name;
  if (displayNameChanged) {
    const availableAt = profileChangeAvailableAt(user.display_name_changed_at, 14);
    if (availableAt && availableAt > Date.now()) {
      return fail(profileCooldownMessage('display name', availableAt), 429);
    }
  }

  const emoji = b.emoji != null ? normEmoji(b.emoji) : user.emoji;
  const color = b.color != null ? normColor(b.color, user.color) : user.color;
  const banner = b.banner != null ? normColor(b.banner, user.banner) : user.banner;
  const bio = b.bio != null ? normBio(b.bio) : user.bio;
  const pronouns = b.pronouns != null ? normPronouns(b.pronouns) : user.pronouns;
  const status = b.status != null ? normStatus(b.status) : user.status;
  const statusText = b.statusText != null ? normStatusText(b.statusText) : user.status_text;
  const statusEmoji = b.statusEmoji != null ? normStatusEmoji(b.statusEmoji) : user.status_emoji;

  let avatarKey = user.avatar_key;
  if (b.avatarKey === null) avatarKey = null;
  else if (typeof b.avatarKey === 'string' && b.avatarKey) {
    const owned = await one('SELECT key, mime FROM uploads WHERE key = $1 AND user_id = $2', [b.avatarKey, user.id]);
    if (!owned) return fail('Upload the image first.');
    if (owned.mime === 'image/gif' && !holdsNitro(user)) {
      return fail('An animated profile picture needs BOOST. A still picture works for everyone.', 403);
    }
    avatarKey = owned.key;
  }

  let bannerKey = user.banner_key;
  if (b.bannerKey === null) bannerKey = null;
  else if (typeof b.bannerKey === 'string' && b.bannerKey) {
    const owned = await one('SELECT key, mime FROM uploads WHERE key = $1 AND user_id = $2', [b.bannerKey, user.id]);
    if (!owned) return fail('Upload the image first.');
    if (!String(owned.mime).startsWith('image/')) return fail('A banner must be an image.');
    if (!holdsNitro(user)) return fail('A banner picture needs BOOST. Ask the owner or staff to gift it to you.', 403);
    bannerKey = owned.key;
  }

  const updated = await one(
    `UPDATE users SET username=$1, username_display=$2, display_name=$3, emoji=$4, color=$5, banner=$6,
            bio=$7, pronouns=$8, status=$9, status_text=$10, status_emoji=$11, avatar_key=$12, banner_key=$13,
            username_changed_at=CASE WHEN $14::boolean THEN now() ELSE username_changed_at END,
            display_name_changed_at=CASE WHEN $15::boolean THEN now() ELSE display_name_changed_at END
      WHERE id=$16 RETURNING *`,
    [username, usernameDisplay, displayName, emoji, color, banner, bio, pronouns, status, statusText,
      statusEmoji, avatarKey, bannerKey, usernameChanged, displayNameChanged, user.id]
  );

  const rooms = await many('SELECT room_id FROM room_members WHERE user_id = $1', [user.id]);
  for (const r of rooms) { await bumpRev(r.room_id); push(r.room_id, { type: 'poke' }); }
  const friends = await listFriends(user.id);
  for (const f of friends.friends) pushUser(f.id, { type: 'friends' });

  return json({ user: privateUser(updated) });
}

export async function updatePrefs(req, user) {
  const b = await body(req);
  const prefs = normPrefs(b.prefs ?? b);
  const merged = { ...(user.prefs || {}), ...prefs };
  const updated = await one('UPDATE users SET prefs = $1 WHERE id = $2 RETURNING *',
    [JSON.stringify(merged), user.id]);
  return json({ prefs: updated.prefs });
}

export async function userProfile(req, user, url, username) {
  const target = await one('SELECT * FROM users WHERE username = $1 AND deleted_at IS NULL',
    [normUsername(username)]);
  if (!target) return fail('No account with that username.', 404);
  const rel = await relation(user.id, target.id);
  if (rel === 'blocked_by') return fail('No account with that username.', 404);

  const mutual = await many(
    `SELECT r.code, r.name FROM rooms r
       JOIN room_members a ON a.room_id = r.id AND a.user_id = $1
       JOIN room_members b ON b.room_id = r.id AND b.user_id = $2
      WHERE r.kind = 'group' ORDER BY r.name LIMIT 20`,
    [user.id, target.id]
  );
  return json({
    user: { ...publicUser(target), presence: presenceOf(target), createdAt: new Date(target.created_at).getTime() },
    relation: rel,
    mutualRooms: mutual.map(r => ({ code: r.code, name: r.name })),
  });
}

/* ── friend actions ───────────────────────────────────────────────────── */

async function targetUser(b) {
  if (b.userId) return one('SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL', [String(b.userId)]);
  const username = normUsername(b.username);
  if (!username) return null;
  return one('SELECT * FROM users WHERE username = $1 AND deleted_at IS NULL', [username]);
}

export async function friendRequest(req, user) {
  const b = await body(req);
  const other = await targetUser(b);
  if (!other) return fail('No account with that username.', 404);
  if (String(other.id) === String(user.id)) return fail('You cannot add yourself.');

  const rel = await relation(user.id, other.id);
  if (rel === 'friends') return fail('You are already friends.');
  if (rel === 'blocked') return fail('Unblock them first.');
  if (rel === 'blocked_by') return fail('You cannot send a request to this account.', 403);
  if (rel === 'outgoing') return fail('Request already sent.');

  // An incoming request is accepted rather than duplicated.
  if (rel === 'incoming') {
    await query(`UPDATE friendships SET state='accepted', updated_at=now()
                  WHERE requester_id=$1 AND addressee_id=$2`, [other.id, user.id]);
    pushUser(other.id, { type: 'friends' });
    return json({ ok: true, state: 'friends' });
  }

  const pending = await one(
    `SELECT count(*)::int AS n FROM friendships
      WHERE requester_id=$1 AND state='pending'`, [user.id]);
  if (pending && pending.n >= 100) return fail('You have too many pending requests.', 429);

  await query(
    `INSERT INTO friendships (requester_id, addressee_id, state) VALUES ($1,$2,'pending')
     ON CONFLICT (requester_id, addressee_id) DO UPDATE SET state='pending', updated_at=now()`,
    [user.id, other.id]
  );
  pushUser(other.id, { type: 'friends' });
  return json({ ok: true, state: 'outgoing' }, 201);
}

export async function friendAccept(req, user) {
  const b = await body(req);
  const other = await targetUser(b);
  if (!other) return fail('No such account.', 404);
  const row = await one(
    `SELECT * FROM friendships WHERE requester_id=$1 AND addressee_id=$2 AND state='pending'`,
    [other.id, user.id]);
  if (!row) return fail('There is no request from them.', 404);
  await query(`UPDATE friendships SET state='accepted', updated_at=now() WHERE id=$1`, [row.id]);
  pushUser(other.id, { type: 'friends' });
  return json({ ok: true, state: 'friends' });
}

export async function friendRemove(req, user) {
  const b = await body(req);
  const other = await targetUser(b);
  if (!other) return fail('No such account.', 404);
  await query(
    `DELETE FROM friendships
      WHERE state IN ('pending','accepted')
        AND ((requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1))`,
    [user.id, other.id]);
  pushUser(other.id, { type: 'friends' });
  return json({ ok: true, state: 'none' });
}

export async function friendBlock(req, user) {
  const b = await body(req);
  const other = await targetUser(b);
  if (!other) return fail('No such account.', 404);
  if (String(other.id) === String(user.id)) return fail('You cannot block yourself.');
  await query(
    `DELETE FROM friendships
      WHERE (requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1)`,
    [user.id, other.id]);
  await query(`INSERT INTO friendships (requester_id, addressee_id, state) VALUES ($1,$2,'blocked')`,
    [user.id, other.id]);
  pushUser(other.id, { type: 'friends' });
  return json({ ok: true, state: 'blocked' });
}

export async function friendUnblock(req, user) {
  const b = await body(req);
  const other = await targetUser(b);
  if (!other) return fail('No such account.', 404);
  await query(`DELETE FROM friendships WHERE requester_id=$1 AND addressee_id=$2 AND state='blocked'`,
    [user.id, other.id]);
  return json({ ok: true, state: 'none' });
}

export async function friendsList(req, user) {
  return json(await listFriends(user.id));
}
