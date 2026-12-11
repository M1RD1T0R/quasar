import { query, one, many } from './db.mjs';
import { json, fail, body, publicUser, pushUser, bumpRev, push, holdsNitro } from './core.mjs';
import { normUsername } from './validate.mjs';

/* ── site staff ───────────────────────────────────────────────────────────
 * The owner runs the site; staff help. Both are global, server-side flags.
 * Staff usernames are seeded from SITE_STAFF_USERNAMES (default "realghxzt")
 * on signup/login/me, exactly like the owner flag, so the badge cannot be
 * forged from a browser.
 * --------------------------------------------------------------------- */

export const STAFF_USERNAMES = String(process.env.SITE_STAFF_USERNAMES || 'realghxzt')
  .split(/[\s,;]+/).map(v => v.trim().toLowerCase()).filter(Boolean);

export const isOwner = u => !!u?.is_owner;
export const isStaff = u => !!u?.is_staff;
/** Owner and staff may moderate the whole site. */
export const isModerator = u => isOwner(u) || isStaff(u);

export async function softDeleteUser(userId) {
  const id = String(userId);
  await query(
    `UPDATE users SET deleted_at=now(), display_name='Deleted user', bio='', pronouns='',
            status_text='', status_emoji='', avatar_key=NULL, banner_key=NULL,
            password_hash='disabled', is_owner=false, is_staff=false, has_nitro=false,
            username='deleted_' || id, username_display='deleted_' || id
      WHERE id=$1`,
    [id]);
  await query('DELETE FROM sessions WHERE user_id=$1', [id]);
  await query('DELETE FROM friendships WHERE requester_id=$1 OR addressee_id=$1', [id]);
  const joined = await many('SELECT room_id FROM room_members WHERE user_id=$1', [id]);
  await query('DELETE FROM room_members WHERE user_id=$1', [id]);
  for (const row of joined) {
    await bumpRev(row.room_id);
    push(row.room_id, { type: 'poke' });
  }
}

/** Staff may remove regular accounts; staff and the app owner are protected. */
export async function deleteAccountByStaff(req, actor, routeUsername = null) {
  if (!isModerator(actor)) return fail('Only the owner or staff can delete accounts.', 403);
  const b = await body(req);
  const target = await targetUser(routeUsername || b.username);
  if (!target) return fail('No account with that username.', 404);
  if (String(target.id) === String(actor.id)) return fail('Use Account settings to delete your own account.', 400);
  if (isOwner(target)) return fail('The App Owner cannot be deleted.', 403);
  if (isStaff(target) && !isOwner(actor)) return fail('Staff cannot delete another Staff account.', 403);
  if (String(b.confirm || '') !== target.username) return fail('Type the username exactly to confirm deletion.');
  await softDeleteUser(target.id);
  pushUser(target.id, { type: 'me' });
  return json({ ok: true, username: target.username });
}

export async function claimSiteStaff(user) {
  if (!user || user.is_staff) return user;
  if (!STAFF_USERNAMES.includes(String(user.username || '').toLowerCase())) return user;
  try {
    await query('UPDATE users SET is_staff = true WHERE id = $1', [user.id]);
    return { ...user, is_staff: true };
  } catch {
    return user;
  }
}

async function targetUser(username) {
  const clean = normUsername(username);
  if (!clean) return null;
  return one('SELECT * FROM users WHERE username = $1 AND deleted_at IS NULL', [clean]);
}

/** Owner only: hand out or take back the staff role. */
export async function setStaff(req, actor) {
  if (!isOwner(actor)) return fail('Only the site owner can change staff.', 403);
  const b = await body(req);
  const target = await targetUser(b.username);
  if (!target) return fail('No account with that username.', 404);
  if (target.is_owner) return fail('The owner already has every permission.', 400);
  const on = b.on !== false;
  const updated = await one('UPDATE users SET is_staff = $2 WHERE id = $1 RETURNING *', [target.id, on]);
  pushUser(target.id, { type: 'me' });
  return json({ ok: true, user: publicUser(updated), staff: on });
}

/* ── gifting BOOST ───────────────────────────────────────────────────── */

/** Owner and staff may gift BOOST to anybody, and take it back. */
export async function setNitro(req, actor) {
  if (!isModerator(actor)) return fail('Only the owner or staff can gift BOOST.', 403);
  const b = await body(req);
  const target = await targetUser(b.username);
  if (!target) return fail('No account with that username.', 404);
  const on = b.on !== false;
  const newUnlock = on && !holdsNitro(target);
  const updated = await one(
    `UPDATE users SET has_nitro = $2,
            nitro_gifted_by = CASE WHEN $2 THEN $3::bigint ELSE NULL END,
            nitro_gifted_at = CASE WHEN $2 THEN now() ELSE NULL END,
            boost_unlock_seen_at = CASE WHEN $4 THEN NULL ELSE boost_unlock_seen_at END
      WHERE id = $1 RETURNING *`,
    [target.id, on, actor.id, newUnlock]);
  pushUser(target.id, { type: 'me' });
  if (newUnlock) {
    pushUser(target.id, {
      type: 'boost-unlocked',
      giftedBy: actor.username_display || actor.username,
    });
  }
  return json({ ok: true, user: publicUser(updated), nitro: on, boost: on });
}

export async function nitroRoster(req, actor) {
  if (!isModerator(actor)) return fail('Only the owner or staff can see this.', 403);
  const rows = await many(
    `SELECT u.*, g.username AS gifted_by_name
       FROM users u LEFT JOIN users g ON g.id = u.nitro_gifted_by
      WHERE u.deleted_at IS NULL AND (u.has_nitro OR u.is_owner OR u.is_staff)
      ORDER BY u.is_owner DESC, u.is_staff DESC, u.display_name`);
  return json({
    people: rows.map(r => ({
      ...publicUser(r),
      giftedBy: r.gifted_by_name || null,
      giftedAt: r.nitro_gifted_at ? new Date(r.nitro_gifted_at).getTime() : null,
    })),
  });
}

/* ── site-wide bans ───────────────────────────────────────────────────────
 * A ban can cover an account, an IP, or both, and can be timed (1 hour, a
 * day, a custom number of minutes) or permanent. Enforcement happens in
 * api.mjs before any authenticated route, and on signup/login for IP bans.
 * --------------------------------------------------------------------- */

const MAX_BAN_MINUTES = 60 * 24 * 365 * 10;   // ten years is "permanent enough"

export function banMinutes(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;         // null = permanent
  return Math.min(MAX_BAN_MINUTES, Math.floor(n));
}

export async function activeBanFor(userId, ip) {
  if (!userId && !ip) return null;
  return one(
    `SELECT * FROM site_bans
      WHERE lifted_at IS NULL
        AND (expires_at IS NULL OR expires_at > now())
        AND (($1::bigint IS NOT NULL AND user_id = $1) OR ($2::text IS NOT NULL AND ip = $2))
      ORDER BY expires_at NULLS FIRST LIMIT 1`,
    [userId ? String(userId) : null, ip || null]);
}

export function banPayload(ban) {
  if (!ban) return null;
  const until = ban.expires_at ? new Date(ban.expires_at).getTime() : null;
  return {
    reason: ban.reason || '',
    until,
    permanent: !until,
    ip: !!ban.ip,
  };
}

export function banMessage(ban) {
  const p = banPayload(ban);
  if (!p) return 'You are banned from this site.';
  const when = p.permanent ? 'permanently' : `until ${new Date(p.until).toUTCString()}`;
  return `You are banned from this site ${when}.${p.reason ? ' Reason: ' + p.reason : ''}`;
}

export async function banUser(req, actor, ip) {
  if (!isModerator(actor)) return fail('Only the owner or staff can ban people.', 403);
  const b = await body(req);
  const target = await targetUser(b.username);
  if (!target) return fail('No account with that username.', 404);
  if (String(target.id) === String(actor.id)) return fail('You cannot ban yourself.', 400);
  if (isOwner(target)) return fail('You cannot ban the site owner.', 400);
  if (isStaff(target) && !isOwner(actor)) return fail('Only the owner can ban staff.', 403);

  const minutes = banMinutes(b.minutes);
  const reason = String(b.reason || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 300);
  const alsoIp = b.ip === true;

  // Their most recent IP, so an IP ban actually covers the person.
  let targetIp = null;
  if (alsoIp) {
    const sess = await one(
      `SELECT ip FROM sessions WHERE user_id = $1 AND ip IS NOT NULL AND ip <> ''
        ORDER BY created_at DESC LIMIT 1`, [target.id]);
    targetIp = sess?.ip || null;
  }

  const expires = minutes ? new Date(Date.now() + minutes * 60000) : null;
  const ban = await one(
    `INSERT INTO site_bans (user_id, ip, reason, banned_by, expires_at)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [target.id, targetIp, reason, actor.id, expires]);

  // Tell their open devices at once. Sessions stay in place: every request is
  // refused with the reason while the ban lasts, and a timed ban simply stops
  // being enforced when it expires.
  pushUser(target.id, { type: 'banned', ban: banPayload(ban) });

  return json({
    ok: true,
    ban: { id: String(ban.id), username: target.username, ...banPayload(ban), ip: targetIp },
    ipRequested: alsoIp,
    ipFound: !!targetIp,
  }, 201);
}

export async function unbanUser(req, actor) {
  if (!isModerator(actor)) return fail('Only the owner or staff can lift bans.', 403);
  const b = await body(req);
  let rows;
  if (b.id) {
    rows = await many(
      `UPDATE site_bans SET lifted_at = now(), lifted_by = $2
        WHERE id = $1 AND lifted_at IS NULL RETURNING *`, [String(b.id), actor.id]);
    const ban = rows[0];
    if (ban && !isOwner(actor)) {
      const target = ban.user_id ? await one('SELECT is_staff FROM users WHERE id=$1', [ban.user_id]) : null;
      if (target?.is_staff) return fail('Only the owner can lift a ban on staff.', 403);
    }
  } else {
    const target = await targetUser(b.username);
    if (!target) return fail('No account with that username.', 404);
    if (isStaff(target) && !isOwner(actor)) return fail('Only the owner can lift a ban on staff.', 403);
    rows = await many(
      `UPDATE site_bans SET lifted_at = now(), lifted_by = $2
        WHERE user_id = $1 AND lifted_at IS NULL RETURNING *`, [target.id, actor.id]);
    pushUser(target.id, { type: 'me' });
  }
  return json({ ok: true, lifted: rows.length });
}

export async function listBans(req, actor) {
  if (!isModerator(actor)) return fail('Only the owner or staff can see bans.', 403);
  const rows = await many(
    `SELECT b.*, u.username, u.display_name, a.username AS by_name
       FROM site_bans b
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN users a ON a.id = b.banned_by
      WHERE b.lifted_at IS NULL AND (b.expires_at IS NULL OR b.expires_at > now())
      ORDER BY b.created_at DESC LIMIT 200`);
  return json({
    bans: rows.map(r => ({
      id: String(r.id),
      username: r.username || null,
      displayName: r.display_name || null,
      ip: r.ip || null,
      by: r.by_name || null,
      createdAt: new Date(r.created_at).getTime(),
      ...banPayload(r),
    })),
  });
}
