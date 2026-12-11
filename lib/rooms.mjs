import crypto from 'node:crypto';
import { query, one, many, tx } from './db.mjs';
import {
  json, fail, body, publicUser, push, pushUser, bumpRev, roomByCode, membership,
  touchPresence, membersOf, typingOf, reactionsFor, pollTallyFor, fetchMessages, shapeMessage,
  MESSAGE_SELECT, INITIAL_PAGE, HISTORY_PAGE, REACTION_WINDOW, audit,
} from './core.mjs';
import { renderAll } from './messages.mjs';
import {
  can, outranks, permissionsFor, ROLES, isTimedOut,
  OFFICIAL_GROUP_CODE, isOfficialRoom, isOfficialParent,
} from './permissions.mjs';
import { plainPreview } from './markdown.mjs';
import { holdsNitro } from './core.mjs';
import { isBlockedEither, relation } from './social.mjs';
import {
  normRoomName, normCode, normUsername, normTopic, normEmoji, normSlowmode,
  normNickname, normNotify, normThreadName, roomCode, titleFromCode, LIMITS,
} from './validate.mjs';

/* ── room list ────────────────────────────────────────────────────────── */

export async function listRooms(userId) {
  await ensureOfficialChannelsForUser(userId);
  const rows = await many(
    `SELECT r.id, r.code, r.name, r.kind, r.seq, r.rev, r.topic, r.icon, r.owner_id, r.slowmode,
            r.parent_code, r.channel_type,
            m.last_read_seq, m.last_mention_seq, m.role, m.notify, m.nickname,
            lm.body AS last_body, lm.created_at AS last_at, lm.deleted_at AS last_deleted,
            lm.attachments AS last_attachments, lm.kind AS last_kind, lm.meta AS last_meta, lu.display_name AS last_by
       FROM rooms r JOIN room_members m ON m.room_id = r.id
       LEFT JOIN LATERAL (
         SELECT body, created_at, deleted_at, attachments, kind, meta, user_id FROM messages
          WHERE room_id = r.id AND thread_id IS NULL ORDER BY seq DESC LIMIT 1
       ) lm ON true
       LEFT JOIN users lu ON lu.id = lm.user_id
      WHERE m.user_id = $1 AND r.parent_code IS NULL
      ORDER BY COALESCE(lm.created_at, r.created_at) DESC`,
    [userId]
  );
  const out = [];
  for (const r of rows) {
    const members = r.kind === 'dm' ? await membersOf(r.id, userId) : null;
    const unread = Math.max(0, Number(r.seq) - Number(r.last_read_seq));
    const mentions = Number(r.last_mention_seq) > Number(r.last_read_seq)
      ? await countMentions(r.id, userId, Number(r.last_read_seq)) : 0;
    const channels = await channelList(r.id, userId);
    out.push({
      code: r.code, name: r.name, kind: r.kind,
      official: r.code === OFFICIAL_GROUP_CODE,
      parentCode: r.parent_code || null,
      channelType: r.channel_type || 'text',
      channels,
      topic: r.topic, icon: r.icon || '',
      seq: Number(r.seq), rev: Number(r.rev),
      role: r.role, notify: r.notify, myNickname: r.nickname || '',
      ownerId: r.owner_id ? String(r.owner_id) : null,
      slowmode: r.slowmode,
      unread: r.notify === 'none' ? 0 : unread,
      mentions,
      muted: r.notify === 'none',
      lastMessage: r.last_body || (r.last_attachments && r.last_attachments.length) ? {
        body: r.last_deleted ? 'Message deleted' : plainPreview(r.last_body, 120) ||
              (r.last_kind === 'voice' || r.last_meta?.voiceMessage
                ? 'Sent a voice message'
                : r.last_attachments?.length ? 'Sent an attachment' : ''),
        by: r.last_by, ts: r.last_at ? new Date(r.last_at).getTime() : null,
      } : null,
      members,
    });
  }
  return out;
}

async function channelList(roomId, userId = null) {
  const rows = await many(
    `SELECT r.id, r.code, r.name, r.channel_type, r.topic, r.icon, r.seq,
            m.last_read_seq, m.notify
       FROM rooms r LEFT JOIN room_members m ON m.room_id=r.id AND m.user_id=$2
      WHERE r.parent_code=(SELECT code FROM rooms WHERE id=$1)
      ORDER BY CASE lower(r.name) WHEN 'announcements' THEN 1 WHEN 'chat' THEN 2 WHEN 'public' THEN 3 ELSE 4 END, r.name`,
    [roomId, userId]);
  return rows.map(r => ({
    code: r.code,
    name: r.name,
    type: r.channel_type || 'text',
    topic: r.topic || '',
    icon: r.icon || '',
    unread: Math.max(0, Number(r.seq || 0) - Number(r.last_read_seq || 0)),
    muted: r.notify === 'none',
  }));
}

async function ensureOfficialChannelsForUser(userId) {
  const parent = await one('SELECT * FROM rooms WHERE code=$1', [OFFICIAL_GROUP_CODE]);
  if (!parent) return null;
  const member = await membership(parent.id, userId);
  if (!member) return null;
  await ensureOfficialChannels(parent);
  return parent;
}

export async function ensureOfficialChannels(parent) {
  if (!parent || parent.code !== OFFICIAL_GROUP_CODE) return [];
  const desired = [
    ['announcements', 'text'],
    ['chat', 'text'],
    ['Public', 'voice'],
  ];
  const existing = await many('SELECT * FROM rooms WHERE parent_code=$1', [parent.code]);
  const byName = new Map(existing.map(r => [String(r.name || '').toLowerCase(), r]));
  for (const [name, type] of desired) {
    let row = byName.get(name.toLowerCase());
    if (!row) {
      const code = `${parent.code}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      row = await one(
        `INSERT INTO rooms (code, name, kind, created_by, owner_id, topic, icon, parent_code, channel_type)
         VALUES ($1,$2,'group',$3,$3,$4,$5,$6,$7)
         ON CONFLICT (code) DO UPDATE SET parent_code=EXCLUDED.parent_code, channel_type=EXCLUDED.channel_type
         RETURNING *`,
        [code, name, parent.owner_id || parent.created_by,
         type === 'voice' ? 'Drop-in group voice' : '',
         type === 'voice' ? '🔊' : '#', parent.code, type]);
      byName.set(name.toLowerCase(), row);
    } else if (row.channel_type !== type) {
      row = await one('UPDATE rooms SET channel_type=$2 WHERE id=$1 RETURNING *', [row.id, type]);
    }
    await query(
      `INSERT INTO room_members (room_id, user_id, role)
       SELECT $1, user_id, role FROM room_members WHERE room_id=$2
       ON CONFLICT (room_id, user_id) DO UPDATE SET role=EXCLUDED.role`,
      [row.id, parent.id]);
    await query(
      'DELETE FROM room_members WHERE room_id=$1 AND user_id NOT IN (SELECT user_id FROM room_members WHERE room_id=$2)',
      [row.id, parent.id]);
  }
  const children = await many('SELECT id FROM rooms WHERE parent_code=$1', [parent.code]);
  for (const child of children) {
    await query(
      `INSERT INTO room_members (room_id, user_id, role)
       SELECT $1, user_id, role FROM room_members WHERE room_id=$2
       ON CONFLICT (room_id, user_id) DO UPDATE SET role=EXCLUDED.role`,
      [child.id, parent.id]);
    await query(
      'DELETE FROM room_members WHERE room_id=$1 AND user_id NOT IN (SELECT user_id FROM room_members WHERE room_id=$2)',
      [child.id, parent.id]);
  }
  return [...byName.values()];
}

export async function createChannel(req, user, parentCode) {
  const parent = await roomByCode(parentCode);
  if (!parent || parent.code !== OFFICIAL_GROUP_CODE) return fail('Channels are only available in the official group.', 404);
  const member = await membership(parent.id, user.id);
  if (!can(parent, member, 'createChannels', user)) return fail('Only the Group Owner, Staff, or App Owner can create channels.', 403);
  const b = await body(req);
  const name = normRoomName(b.name);
  if (!name) return fail('Give the channel a name.');
  const type = String(b.type || 'text').toLowerCase() === 'voice' ? 'voice' : 'text';
  const code = `${parent.code}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  if (await roomByCode(code)) return fail('That channel already exists.', 409);
  const row = await one(
    `INSERT INTO rooms (code, name, kind, created_by, owner_id, topic, icon, parent_code, channel_type)
     VALUES ($1,$2,'group',$3,$3,$4,$5,$6,$7) RETURNING *`,
    [code, name, user.id, type === 'voice' ? 'Drop-in group voice' : '',
     type === 'voice' ? '🔊' : '#', parent.code, type]);
  await query(
    `INSERT INTO room_members (room_id, user_id, role)
     SELECT $1, user_id, role FROM room_members WHERE room_id=$2`,
    [row.id, parent.id]);
  await bumpRev(parent.id);
  push(parent.id, { type: 'poke' });
  return json({ code: row.code, name: row.name, type }, 201);
}

async function countMentions(roomId, userId, afterSeq) {
  const row = await one(
    `SELECT count(*)::int AS n FROM messages
      WHERE room_id=$1 AND seq>$2 AND deleted_at IS NULL AND (mention_everyone OR $3 = ANY(mentions))`,
    [roomId, afterSeq, userId]);
  return row ? row.n : 0;
}

/* ── create / join ────────────────────────────────────────────────────── */

export async function createRoom(req, user) {
  const b = await body(req);
  let code = normCode(b.code) || roomCode();
  let name = normRoomName(b.name);
  for (let attempt = 0; attempt < 6; attempt++) {
    if (!await roomByCode(code)) break;
    if (b.code) return fail('That room code already exists. Join it instead, or pick another.', 409);
    code = roomCode();
  }
  if (!name) name = titleFromCode(code);
  const topic = normTopic(b.topic);
  const icon = b.icon ? normEmoji(b.icon) : String.fromCodePoint(0x1f30c);

  const room = await tx(async client => {
    const { rows } = await client.query(
      `INSERT INTO rooms (code, name, kind, created_by, owner_id, topic, icon)
       VALUES ($1,$2,'group',$3,$3,$4,$5) RETURNING *`,
      [code, name, user.id, topic, icon]);
    const r = rows[0];
    await client.query(`INSERT INTO room_members (room_id, user_id, role) VALUES ($1,$2,'owner')`, [r.id, user.id]);
    return r;
  });
  return json({ code: room.code, name: room.name, kind: room.kind }, 201);
}

export async function joinRoom(req, user, inviteCode = null) {
  const b = inviteCode ? { code: inviteCode } : await body(req);
  const code = normCode(b.code);
  if (!code) return fail('Enter a room code.');

  // An invite code and a room code both work here.
  let room = await roomByCode(code);
  let invite = null;
  if (!room) {
    invite = await one('SELECT * FROM invites WHERE code=$1 AND NOT revoked', [code]);
    if (!invite) return fail('No room or invite with that code.', 404);
    if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) return fail('That invite has expired.', 410);
    if (invite.max_uses && invite.uses >= invite.max_uses) return fail('That invite has been used up.', 410);
    room = await one('SELECT * FROM rooms WHERE id=$1', [invite.room_id]);
    if (!room) return fail('That room is gone.', 404);
  }
  if (room.kind === 'dm') return fail('That is a private conversation.', 403);
  if (room.parent_code) {
    const parent = await roomByCode(room.parent_code);
    if (!parent) return fail('That channel is no longer available.', 404);
    if (!await membership(parent.id, user.id)) return fail('Join the official group first.', 403);
    await ensureOfficialChannels(parent);
    await query(
      `INSERT INTO room_members (room_id, user_id, role)
       SELECT $1, user_id, role FROM room_members WHERE room_id=$2
       ON CONFLICT (room_id, user_id) DO UPDATE SET role=EXCLUDED.role`,
      [room.id, parent.id]);
    return json({ code: room.code, name: room.name, kind: room.kind });
  }

  const banned = await one('SELECT reason FROM room_bans WHERE room_id=$1 AND user_id=$2', [room.id, user.id]);
  if (banned) return fail(`You are banned from this room.${banned.reason ? ' Reason: ' + banned.reason : ''}`, 403);

  const already = await membership(room.id, user.id);
  if (!already) {
    await query('INSERT INTO room_members (room_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [room.id, user.id]);
    if (invite) await query('UPDATE invites SET uses = uses + 1 WHERE code=$1', [invite.code]);
    await audit(room.id, user.id, 'member.join', user.id);
    await bumpRev(room.id);
    push(room.id, { type: 'poke' });
  } else {
    await query('UPDATE room_members SET last_seen=now() WHERE room_id=$1 AND user_id=$2', [room.id, user.id]);
  }
  return json({ code: room.code, name: room.name, kind: room.kind });
}

/** DM with one person, or a group DM with several. */
export async function startDm(req, user) {
  const b = await body(req);
  const names = Array.isArray(b.usernames) ? b.usernames : [b.username];
  const clean = [...new Set(names.map(normUsername).filter(Boolean))].filter(n => n !== user.username).slice(0, 9);
  if (!clean.length) return fail('Pick at least one person.');

  const targets = await many('SELECT * FROM users WHERE username = ANY($1::text[]) AND deleted_at IS NULL', [clean]);
  if (targets.length !== clean.length) {
    const found = new Set(targets.map(t => t.username));
    const missing = clean.filter(n => !found.has(n));
    return fail(`No account called “${missing[0]}”. Ask them to sign up first.`, 404);
  }
  for (const t of targets) {
    if (await isBlockedEither(user.id, t.id)) return fail(`You cannot message ${t.display_name}.`, 403);
  }

  // Reuse an existing DM with exactly this set of people.
  const ids = [String(user.id), ...targets.map(t => String(t.id))].sort();
  const candidates = await many(
    `SELECT r.id, r.code, r.name FROM rooms r
       JOIN room_members a ON a.room_id=r.id AND a.user_id=$1
      WHERE r.kind='dm'`, [user.id]);
  for (const c of candidates) {
    const rows = await many('SELECT user_id FROM room_members WHERE room_id=$1', [c.id]);
    const set = rows.map(r => String(r.user_id)).sort();
    if (set.length === ids.length && set.every((v, i) => v === ids[i])) {
      return json({ code: c.code, name: c.name, kind: 'dm' });
    }
  }

  const code = `dm-${crypto.randomBytes(6).toString('hex')}`;
  const name = targets.map(t => t.display_name).join(', ').slice(0, LIMITS.roomName);
  const room = await tx(async client => {
    const { rows } = await client.query(
      `INSERT INTO rooms (code, name, kind, created_by, owner_id) VALUES ($1,$2,'dm',$3,$3) RETURNING *`,
      [code, name, user.id]);
    const r = rows[0];
    for (const uid of ids) {
      await client.query('INSERT INTO room_members (room_id, user_id) VALUES ($1,$2)', [r.id, uid]);
    }
    return r;
  });
  push(room.id, { type: 'poke' });
  for (const t of targets) pushUser(t.id, { type: 'rooms' });
  return json({ code: room.code, name: room.name, kind: 'dm' }, 201);
}

/** Add someone to an existing group DM. */
export async function addDmMember(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  if (room.kind !== 'dm') return fail('Use an invite link for groups.', 400);
  if (!await membership(room.id, user.id)) return fail('You are not in that conversation.', 403);
  const b = await body(req);
  const other = await one('SELECT * FROM users WHERE username=$1 AND deleted_at IS NULL', [normUsername(b.username)]);
  if (!other) return fail('No account with that username.', 404);
  if (await isBlockedEither(user.id, other.id)) return fail('You cannot add this person.', 403);
  const count = await one('SELECT count(*)::int AS n FROM room_members WHERE room_id=$1', [room.id]);
  if (count && count.n >= 10) return fail('Group conversations max out at 10 people.', 409);
  await query('INSERT INTO room_members (room_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [room.id, other.id]);
  const names = await many(
    `SELECT u.display_name FROM room_members m JOIN users u ON u.id=m.user_id
      WHERE m.room_id=$1 AND m.user_id<>$2 ORDER BY u.display_name`, [room.id, user.id]);
  const name = names.map(r => r.display_name).join(', ').slice(0, LIMITS.roomName);
  await query('UPDATE rooms SET name=$1, rev=rev+1 WHERE id=$2', [name, room.id]);
  push(room.id, { type: 'poke' });
  pushUser(other.id, { type: 'rooms' });
  return json({ ok: true, name });
}

/* ── state / history ──────────────────────────────────────────────────── */

export async function roomState(req, user, url, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!member) return fail('You are not in that room.', 403);
  if (isOfficialRoom(room)) await ensureOfficialChannels(await one('SELECT * FROM rooms WHERE code=$1', [OFFICIAL_GROUP_CODE]));
  await touchPresence(room.id, user.id);

  const since = Number(url.searchParams.get('since') || 0);
  const clientRev = Number(url.searchParams.get('rev') || -1);
  const seq = Number(room.seq), rev = Number(room.rev);
  if (clientRev === rev && since >= seq) return json({ unchanged: true, seq, rev });

  const messages = await fetchMessages(room.id, {
    since, limit: since === 0 ? INITIAL_PAGE : 200, viewerId: user.id,
  });
  await renderAll(messages, room.id);

  let hasMore = false;
  if (since === 0 && messages.length) {
    hasMore = !!(await one('SELECT 1 FROM messages WHERE room_id=$1 AND seq<$2 AND thread_id IS NULL LIMIT 1',
      [room.id, messages[0].seq]));
  }
  const recent = await many(
    `SELECT DISTINCT m.id FROM messages m JOIN reactions rx ON rx.message_id=m.id
      WHERE m.room_id=$1 AND m.seq>$2 ORDER BY m.id DESC LIMIT $3`,
    [room.id, Math.max(0, seq - REACTION_WINDOW), REACTION_WINDOW]);
  const reactionMap = await reactionsFor(recent.map(r => r.id));

  const bookmarkRows = await many(
    `SELECT message_id FROM bookmarks WHERE user_id=$1 AND message_id = ANY($2::bigint[])`,
    [user.id, messages.map(m => m.id)]);
  const bookmarked = new Set(bookmarkRows.map(r => String(r.message_id)));
  for (const m of messages) m.bookmarked = bookmarked.has(m.id);

  const emoji = await many('SELECT name, blob_key FROM custom_emoji WHERE room_id=$1 ORDER BY name', [room.id]);
  const pollIds = messages.filter(m => m.kind === 'poll').map(m => m.id);
  const polls = await pollTallyFor(pollIds);

  const pinCount = await one('SELECT count(*)::int AS n FROM messages WHERE room_id=$1 AND pinned_at IS NOT NULL', [room.id]);

  return json({
    room: {
      code: room.code, name: room.name, kind: room.kind, seq, rev,
      topic: room.topic, icon: room.icon || '', slowmode: room.slowmode,
      ownerId: room.owner_id ? String(room.owner_id) : null,
      official: isOfficialRoom(room),
      parentCode: room.parent_code || null,
      parentName: room.parent_code
        ? (await one('SELECT name FROM rooms WHERE code=$1', [room.parent_code]))?.name || room.name
        : room.name,
      channelType: room.channel_type || 'text',
      channels: await channelList(room.parent_code
        ? (await one('SELECT id FROM rooms WHERE code=$1', [room.parent_code]))?.id || room.id
        : room.id, user.id),
    },
    you: { ...publicUser(user), role: member.role, nickname: member.nickname || '' },
    permissions: permissionsFor(room, member, user),
    timedOutUntil: member.muted_until ? new Date(member.muted_until).getTime() : null,
    members: await membersOf(room.id, user.id),
    typing: await typingOf(room.id, user.id),
    messages,
    reactions: reactionMap,
    polls,
    lastReadSeq: Number(member.last_read_seq),
    notify: member.notify,
    hasMore,
    pinCount: pinCount ? pinCount.n : 0,
    emoji: emoji.map(e => ({ name: e.name, url: `/api/files/${e.blob_key}` })),
  });
}

export async function roomHistory(req, user, url, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
  const before = Number(url.searchParams.get('before') || 0);
  if (!before) return fail('Missing cursor.');
  const threadId = url.searchParams.get('threadId') || null;
  const messages = await fetchMessages(room.id, { before, limit: HISTORY_PAGE, threadId, viewerId: user.id });
  await renderAll(messages, room.id);
  const oldest = messages.length ? messages[0].seq : before;
  const more = await one('SELECT 1 FROM messages WHERE room_id=$1 AND seq<$2 AND thread_id IS NOT DISTINCT FROM $3::bigint LIMIT 1',
    [room.id, oldest, threadId]);
  return json({ messages, hasMore: !!more });
}

/* ── settings ─────────────────────────────────────────────────────────── */

export async function updateRoom(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!member) return fail('You are not in that room.', 403);
  const b = await body(req);

  // Anyone in a DM may rename it; groups need manageRoom.
  if (room.kind === 'group' && !can(room, member, 'manageRoom')) {
    return fail('Only admins can change group settings.', 403);
  }
  const name = b.name != null ? normRoomName(b.name) : room.name;
  if (!name) return fail('Give the room a name.');
  const topic = b.topic != null ? normTopic(b.topic) : room.topic;
  const icon = b.icon != null ? normEmoji(b.icon) : room.icon;
  const slowmode = b.slowmode != null ? normSlowmode(b.slowmode) : room.slowmode;
  if (b.slowmode != null && room.kind === 'group' && !can(room, member, 'manageRoom')) {
    return fail('Only admins can set slowmode.', 403);
  }

  await query('UPDATE rooms SET name=$1, topic=$2, icon=$3, slowmode=$4, rev=rev+1 WHERE id=$5',
    [name, topic, icon, slowmode, room.id]);
  if (room.kind === 'group') await audit(room.id, user.id, 'room.update', null, { name, topic, slowmode });
  push(room.id, { type: 'room', name, topic, icon, slowmode });
  return json({ ok: true, name, topic, icon, slowmode });
}

export async function setNickname(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
  const b = await body(req);
  const nickname = normNickname(b.nickname);
  await query('UPDATE room_members SET nickname=$1 WHERE room_id=$2 AND user_id=$3', [nickname, room.id, user.id]);
  await bumpRev(room.id);
  push(room.id, { type: 'poke' });
  return json({ ok: true, nickname });
}

export async function setNotify(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
  const b = await body(req);
  const notify = normNotify(b.level);
  await query('UPDATE room_members SET notify=$1 WHERE room_id=$2 AND user_id=$3', [notify, room.id, user.id]);
  return json({ ok: true, notify });
}

export async function leaveRoom(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!member) return fail('You are not in that room.', 403);

  if (room.kind === 'group' && member.role === 'owner') {
    const heirs = await many(
      `SELECT user_id FROM room_members WHERE room_id=$1 AND user_id<>$2
        ORDER BY (role='admin') DESC, joined_at ASC LIMIT 1`, [room.id, user.id]);
    if (heirs.length) {
      await query(`UPDATE room_members SET role='owner' WHERE room_id=$1 AND user_id=$2`, [room.id, heirs[0].user_id]);
      await query('UPDATE rooms SET owner_id=$1 WHERE id=$2', [heirs[0].user_id, room.id]);
      await audit(room.id, user.id, 'ownership.transfer', heirs[0].user_id, { reason: 'owner left' });
    } else {
      await query('DELETE FROM rooms WHERE id=$1', [room.id]);
      return json({ ok: true, deleted: true });
    }
  }
  await query('DELETE FROM room_members WHERE room_id=$1 AND user_id=$2', [room.id, user.id]);
  await query('DELETE FROM typing WHERE room_id=$1 AND user_id=$2', [room.id, user.id]);
  await bumpRev(room.id);
  push(room.id, { type: 'poke' });
  return json({ ok: true });
}

export async function deleteRoom(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!can(room, member, 'deleteRoom')) return fail('Only the owner can delete this group.', 403);
  const members = await many('SELECT user_id FROM room_members WHERE room_id=$1', [room.id]);
  await query('DELETE FROM rooms WHERE id=$1', [room.id]);
  for (const m of members) pushUser(m.user_id, { type: 'rooms' });
  return json({ ok: true });
}

/* ── moderation ───────────────────────────────────────────────────────── */

async function modTarget(req, user, code, action) {
  const room = await roomByCode(code);
  if (!room) return { error: fail('Room not found.', 404) };
  const actor = await membership(room.id, user.id);
  if (!actor) return { error: fail('You are not in that room.', 403) };
  if (!can(room, actor, action)) return { error: fail('You do not have permission to do that.', 403) };
  const b = await body(req);
  const targetUserRow = b.userId
    ? await one('SELECT * FROM users WHERE id=$1', [String(b.userId)])
    : await one('SELECT * FROM users WHERE username=$1', [normUsername(b.username)]);
  if (!targetUserRow) return { error: fail('No such account.', 404) };
  const target = await membership(room.id, targetUserRow.id);
  return { room, actor, target, targetUser: targetUserRow, b };
}

export async function kickMember(req, user, code) {
  const { room, actor, target, targetUser, error } = await modTarget(req, user, code, 'kick');
  if (error) return error;
  if (!target) return fail('They are not in this room.', 404);
  if (!outranks(actor, target)) return fail('You cannot remove someone with an equal or higher role.', 403);
  await query('DELETE FROM room_members WHERE room_id=$1 AND user_id=$2', [room.id, targetUser.id]);
  await audit(room.id, user.id, 'member.kick', targetUser.id);
  await bumpRev(room.id);
  push(room.id, { type: 'poke' });
  pushUser(targetUser.id, { type: 'rooms' });
  return json({ ok: true });
}

export async function banMember(req, user, code) {
  const { room, actor, target, targetUser, b, error } = await modTarget(req, user, code, 'ban');
  if (error) return error;
  if (target && !outranks(actor, target)) return fail('You cannot ban someone with an equal or higher role.', 403);
  const reason = String(b.reason || '').slice(0, 200);
  await query(`INSERT INTO room_bans (room_id, user_id, banned_by, reason) VALUES ($1,$2,$3,$4)
               ON CONFLICT (room_id, user_id) DO UPDATE SET reason=$4, banned_by=$3`,
    [room.id, targetUser.id, user.id, reason]);
  await query('DELETE FROM room_members WHERE room_id=$1 AND user_id=$2', [room.id, targetUser.id]);
  await audit(room.id, user.id, 'member.ban', targetUser.id, { reason });
  await bumpRev(room.id);
  push(room.id, { type: 'poke' });
  pushUser(targetUser.id, { type: 'rooms' });
  return json({ ok: true });
}

export async function unbanMember(req, user, code) {
  const { room, targetUser, error } = await modTarget(req, user, code, 'ban');
  if (error) return error;
  await query('DELETE FROM room_bans WHERE room_id=$1 AND user_id=$2', [room.id, targetUser.id]);
  await audit(room.id, user.id, 'member.unban', targetUser.id);
  return json({ ok: true });
}

export async function listBans(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!can(room, member, 'ban')) return fail('You do not have permission.', 403);
  const rows = await many(
    `SELECT b.*, u.username, u.display_name, u.emoji, u.color FROM room_bans b
       JOIN users u ON u.id=b.user_id WHERE b.room_id=$1 ORDER BY b.created_at DESC`, [room.id]);
  return json({ bans: rows.map(r => ({ user: publicUser(r), reason: r.reason, ts: new Date(r.created_at).getTime() })) });
}

export async function timeoutMember(req, user, code) {
  const { room, actor, target, targetUser, b, error } = await modTarget(req, user, code, 'timeout');
  if (error) return error;
  if (!target) return fail('They are not in this room.', 404);
  if (!outranks(actor, target)) return fail('You cannot time out someone with an equal or higher role.', 403);
  const minutes = Math.max(0, Math.min(40320, Number(b.minutes) || 0));
  const until = minutes ? new Date(Date.now() + minutes * 60000) : null;
  await query('UPDATE room_members SET muted_until=$1 WHERE room_id=$2 AND user_id=$3', [until, room.id, targetUser.id]);
  await audit(room.id, user.id, 'member.timeout', targetUser.id, { minutes });
  await bumpRev(room.id);
  push(room.id, { type: 'poke' });
  return json({ ok: true, until: until ? until.getTime() : null });
}

export async function setRole(req, user, code) {
  const { room, actor, target, targetUser, b, error } = await modTarget(req, user, code, 'manageRoles');
  if (error) return error;
  if (!target) return fail('They are not in this room.', 404);
  const role = String(b.role || '').toLowerCase();
  if (!ROLES.includes(role)) return fail('Unknown role.');
  if (role === 'owner') {
    if (!can(room, actor, 'transferOwnership')) return fail('Only the owner can transfer ownership.', 403);
    await query(`UPDATE room_members SET role='admin' WHERE room_id=$1 AND user_id=$2`, [room.id, user.id]);
    await query(`UPDATE room_members SET role='owner' WHERE room_id=$1 AND user_id=$2`, [room.id, targetUser.id]);
    await query('UPDATE rooms SET owner_id=$1 WHERE id=$2', [targetUser.id, room.id]);
    await audit(room.id, user.id, 'ownership.transfer', targetUser.id);
  } else {
    if (!outranks(actor, target)) return fail('You cannot change the role of someone with an equal or higher role.', 403);
    await query('UPDATE room_members SET role=$1 WHERE room_id=$2 AND user_id=$3', [role, room.id, targetUser.id]);
    await audit(room.id, user.id, 'member.role', targetUser.id, { role });
  }
  await bumpRev(room.id);
  push(room.id, { type: 'poke' });
  return json({ ok: true, role });
}

export async function auditLog(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!can(room, member, 'viewAudit')) return fail('You do not have permission.', 403);
  const rows = await many(
    `SELECT a.*, u.username, u.display_name, tu.username AS target_username, tu.display_name AS target_name
       FROM audit_log a
       LEFT JOIN users u ON u.id=a.actor_id
       LEFT JOIN users tu ON tu.id=a.target_id
      WHERE a.room_id=$1 ORDER BY a.created_at DESC LIMIT 100`, [room.id]);
  return json({ entries: rows.map(r => ({
    id: String(r.id), action: r.action, detail: r.detail,
    actor: r.username ? { username: r.username, displayName: r.display_name } : null,
    target: r.target_username ? { username: r.target_username, displayName: r.target_name } : null,
    ts: new Date(r.created_at).getTime(),
  })) });
}

/* ── invites ──────────────────────────────────────────────────────────── */

export async function createInvite(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!can(room, member, 'invite')) return fail('You cannot create invites here.', 403);
  if (room.kind === 'dm') return fail('Private conversations cannot be invited to.', 400);
  const b = await body(req);
  const maxUses = b.maxUses ? Math.max(1, Math.min(100, Number(b.maxUses))) : null;
  const hours = b.expiresHours ? Math.max(1, Math.min(720, Number(b.expiresHours))) : null;
  const inviteCode = crypto.randomBytes(5).toString('hex');
  const expires = hours ? new Date(Date.now() + hours * 3600_000) : null;
  await query(
    'INSERT INTO invites (code, room_id, created_by, max_uses, expires_at) VALUES ($1,$2,$3,$4,$5)',
    [inviteCode, room.id, user.id, maxUses, expires]);
  await audit(room.id, user.id, 'invite.create', null, { code: inviteCode, maxUses, hours });
  return json({ code: inviteCode, maxUses, expiresAt: expires ? expires.getTime() : null }, 201);
}

export async function listInvites(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!can(room, member, 'manageInvites')) return fail('You do not have permission.', 403);
  const rows = await many(
    `SELECT i.*, u.display_name FROM invites i LEFT JOIN users u ON u.id=i.created_by
      WHERE i.room_id=$1 AND NOT i.revoked ORDER BY i.created_at DESC LIMIT 50`, [room.id]);
  return json({ invites: rows.map(r => ({
    code: r.code, uses: r.uses, maxUses: r.max_uses, by: r.display_name,
    expiresAt: r.expires_at ? new Date(r.expires_at).getTime() : null,
    createdAt: new Date(r.created_at).getTime(),
  })) });
}

export async function revokeInvite(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!can(room, member, 'manageInvites')) return fail('You do not have permission.', 403);
  const b = await body(req);
  await query('UPDATE invites SET revoked=true WHERE code=$1 AND room_id=$2', [String(b.inviteCode || ''), room.id]);
  await audit(room.id, user.id, 'invite.revoke', null, { code: b.inviteCode });
  return json({ ok: true });
}

/* ── custom emoji ─────────────────────────────────────────────────────── */

export async function addEmoji(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!can(room, member, 'manageEmoji')) return fail('Only admins can add emoji.', 403);
  const b = await body(req);
  const name = String(b.name || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32);
  if (name.length < 2) return fail('Emoji names need at least 2 characters.');
  const upload = await one('SELECT * FROM uploads WHERE key=$1 AND user_id=$2', [String(b.key || ''), user.id]);
  if (!upload) return fail('Upload the image first.');
  if (!/^image\//.test(upload.mime)) return fail('Emoji must be an image.');
  const count = await one('SELECT count(*)::int AS n FROM custom_emoji WHERE room_id=$1', [room.id]);
  const cap = holdsNitro(user) ? Number(process.env.EMOJI_PER_ROOM || 200) : 50;
  if (count && count.n >= cap) return fail(`This chat already has ${cap} custom emoji.`, 409);
  try {
    await query('INSERT INTO custom_emoji (room_id, name, blob_key, created_by) VALUES ($1,$2,$3,$4)',
      [room.id, name, upload.key, user.id]);
  } catch (err) {
    if (err.code === '23505') return fail('That name is already used in this room.', 409);
    throw err;
  }
  await bumpRev(room.id);
  push(room.id, { type: 'emoji' });
  return json({ ok: true, name, url: `/api/files/${upload.key}` }, 201);
}

export async function removeEmoji(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!can(room, member, 'manageEmoji')) return fail('Only admins can remove emoji.', 403);
  const b = await body(req);
  await query('DELETE FROM custom_emoji WHERE room_id=$1 AND name=$2', [room.id, String(b.name || '')]);
  await bumpRev(room.id);
  push(room.id, { type: 'emoji' });
  return json({ ok: true });
}
