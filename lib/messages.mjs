import { query, one, many, tx } from './db.mjs';
import {
  json, fail, body, push, pushUser, bumpRev, roomByCode, membership, touchPresence,
  fetchMessages, messageById, reactionsFor, pollTallyFor, shapeMessage, MESSAGE_SELECT,
  INITIAL_PAGE, HISTORY_PAGE, REACTION_WINDOW, audit,
} from './core.mjs';
import { renderMarkdown, parseMentions, plainPreview } from './markdown.mjs';
import { can, isTimedOut } from './permissions.mjs';
import { normMessage, normEmoji, normThreadName, LIMITS } from './validate.mjs';
import { isBlockedEither } from './social.mjs';
import { notifyRoom } from './push.mjs';
import { getPresenceProbe, holdsNitro } from './core.mjs';

/* ── rendering helpers ────────────────────────────────────────────────── */

/**
 * BOOST: custom emoji work in EVERY chat, not just the one that uploaded
 * them. Emoji files are already readable by any signed-in account, so this
 * widens nothing on the storage side. Oldest wins on a name clash.
 */
async function emojiMapFor() {
  const rows = await many(
    `SELECT name, blob_key FROM custom_emoji ORDER BY created_at, id LIMIT 2000`);
  const map = new Map();
  for (const r of rows) if (!map.has(r.name)) map.set(r.name, `/api/files/${r.blob_key}`);
  return map;
}

async function mentionMapFor(roomId) {
  const rows = await many(
    `SELECT u.id, u.username, COALESCE(NULLIF(m.nickname,''), u.display_name) AS name
       FROM room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id = $1`, [roomId]);
  return new Map(rows.map(r => [r.username, { id: String(r.id), displayName: r.name }]));
}

/** Attach safe HTML to a batch of shaped messages with one lookup each. */
export async function renderAll(messages, roomId) {
  if (!messages.length) return messages;
  const [emoji, mentions] = await Promise.all([emojiMapFor(), mentionMapFor(roomId)]);
  for (const m of messages) {
    if (m.deleted) { m.html = ''; continue; }
    m.html = renderMarkdown(m.body, { mentions, emoji });
  }
  return messages;
}

async function resolveAttachments(keys, userId, roomId) {
  if (!Array.isArray(keys) || !keys.length) return [];
  const clean = keys.slice(0, LIMITS.attachments).map(String);
  const rows = await many(
    'SELECT * FROM uploads WHERE key = ANY($1::text[]) AND user_id = $2',
    [clean, userId]);
  const byKey = new Map(rows.map(r => [r.key, r]));
  const out = [];
  for (const key of clean) {
    const r = byKey.get(key);
    if (!r) continue;
    out.push({
      key: r.key, url: `/api/files/${r.key}`, filename: r.filename,
      mime: r.mime, size: r.size, width: r.width, height: r.height,
    });
    await query('UPDATE uploads SET room_id = $1 WHERE key = $2', [roomId, r.key]);
  }
  return out;
}

/* ── send ─────────────────────────────────────────────────────────────── */

export async function sendMessage(req, user, code, threadIdParam = null) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!member) return fail('You are not in that room.', 403);
  if (!can(room, member, 'send', user)) {
    const until = member.muted_until ? new Date(member.muted_until).getTime() : 0;
    const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000));
    return fail(isTimedOut(member)
      ? `You are timed out for another ${mins} minute(s).`
      : 'You cannot send messages in this channel.', 403);
  }

  const b = await body(req);
  const text = normMessage(b.body);
  const attachments = await resolveAttachments(b.attachments, user.id, room.id);
  const poll = normalizePoll(b.poll);
  if (poll && !can(room, member, 'createPoll', user)) {
    return fail('Polls are disabled for regular members in this group.', 403);
  }

  if (!text && !attachments.length && !poll) return fail('Write something first.');
  const maxChars = holdsNitro(user) ? LIMITS.message : 2000;
  if (text.length > maxChars) {
    return fail(holdsNitro(user)
      ? `Messages max out at ${maxChars} characters.`
      : `Messages max out at 2000 characters. BOOST raises this to ${LIMITS.message}.`);
  }

  // BOOST lets you use custom emoji from other chats. Without it, an emoji has
  // to belong to this chat (seeing other people's emoji still works).
  if (!holdsNitro(user) && text.includes(':')) {
    const names = [...text.matchAll(/:([a-z0-9_]{2,32}):/gi)].map(m => m[1].toLowerCase());
    if (names.length) {
      const external = await one(
        `SELECT e.name FROM custom_emoji e
          WHERE e.name = ANY($1::text[])
            AND e.room_id <> $2
            AND NOT EXISTS (SELECT 1 FROM custom_emoji x WHERE x.room_id = $2 AND x.name = e.name)
          LIMIT 1`, [names, room.id]);
      if (external) {
        return fail(`:${external.name}: is from another chat. BOOST lets you use emoji anywhere.`, 403);
      }
    }
  }

  // DM privacy: a block on either side stops delivery.
  if (room.kind === 'dm') {
    const others = await many('SELECT user_id FROM room_members WHERE room_id=$1 AND user_id<>$2',
      [room.id, user.id]);
    for (const o of others) {
      if (await isBlockedEither(user.id, o.user_id)) return fail('You cannot message this person.', 403);
    }
  }

  // Burst limit, then per-room slowmode.
  const burst = await one(
    "SELECT count(*)::int AS n FROM messages WHERE user_id=$1 AND created_at > now() - interval '10 seconds'",
    [user.id]);
  if (burst && burst.n >= 20) return fail('Easy there — slow down a second.', 429);

  if (room.slowmode > 0 && !['admin', 'owner'].includes(member.role)) {
    const last = await one(
      'SELECT created_at FROM messages WHERE room_id=$1 AND user_id=$2 ORDER BY seq DESC LIMIT 1',
      [room.id, user.id]);
    if (last) {
      const elapsed = (Date.now() - new Date(last.created_at).getTime()) / 1000;
      if (elapsed < room.slowmode) {
        return fail(`Slowmode is on. Wait ${Math.ceil(room.slowmode - elapsed)}s.`, 429);
      }
    }
  }

  // Resolve thread.
  let threadId = null;
  if (threadIdParam) {
    const thread = await one('SELECT * FROM threads WHERE id=$1 AND room_id=$2', [String(threadIdParam), room.id]);
    if (!thread) return fail('Thread not found.', 404);
    if (thread.archived) return fail('This thread is archived.', 403);
    threadId = thread.id;
  }

  let replyTo = null;
  if (b.replyTo) {
    const target = await one('SELECT id FROM messages WHERE id=$1 AND room_id=$2', [String(b.replyTo), room.id]);
    if (target) replyTo = target.id;
  }

  // Mentions resolve only to people actually in the room.
  const parsed = parseMentions(text);
  let mentionIds = [];
  if (parsed.names.length) {
    const rows = await many(
      `SELECT u.id FROM users u JOIN room_members m ON m.user_id=u.id
        WHERE m.room_id=$1 AND u.username = ANY($2::text[])`, [room.id, parsed.names]);
    mentionIds = rows.map(r => String(r.id));
  }
  const mentionEveryone = parsed.everyone && room.kind === 'group' && can(room, member, 'invite');

  const voiceMessage = !poll && b.voiceMessage === true
    && attachments.some(att => String(att.mime || '').startsWith('audio/'));
  const meta = {
    ...(poll ? { poll: { ...poll, votes: {} } } : {}),
    ...(voiceMessage ? { voiceMessage: true } : {}),
  };
  const kind = poll ? 'poll' : voiceMessage ? 'voice' : 'chat';
  // Keep the question in `body` as well, so search and chat-list previews work.
  const storedBody = poll ? (text || poll.question) : text;

  const created = await tx(async client => {
    const { rows } = await client.query(
      'UPDATE rooms SET seq = seq + 1, rev = rev + 1 WHERE id=$1 RETURNING seq', [room.id]);
    const seq = rows[0].seq;
    const ins = await client.query(
      `INSERT INTO messages (room_id, seq, user_id, body, reply_to, thread_id, kind, meta,
                             mentions, mention_everyone, attachments)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, created_at`,
      [room.id, seq, user.id, storedBody, replyTo, threadId, kind, JSON.stringify(meta),
       mentionIds, mentionEveryone, JSON.stringify(attachments)]);
    await client.query('DELETE FROM typing WHERE room_id=$1 AND user_id=$2', [room.id, user.id]);
    await client.query(
      'UPDATE room_members SET last_seen=now(), last_read_seq=GREATEST(last_read_seq,$2) WHERE room_id=$1 AND user_id=$3',
      [room.id, seq, user.id]);
    if (threadId) {
      await client.query('UPDATE threads SET seq=$2, last_message_at=now() WHERE id=$1', [threadId, seq]);
      // Every thread reply bumps the root message's counter, so the parent
      // shows "N thread replies" even when the reply is not a direct quote.
      await client.query(
        `UPDATE messages SET reply_count = reply_count + 1
          WHERE id = (SELECT root_message_id FROM threads WHERE id = $1)`, [threadId]);
    }
    return { id: ins.rows[0].id, seq: Number(seq), ts: new Date(ins.rows[0].created_at).getTime() };
  });

  const message = await messageById(created.id);
  await renderAll([message], room.id);
  // Tell clients which parent message gained a reply, so its counter updates
  // without a full refetch.
  let rootMessageId = null;
  if (threadId) {
    const t = await one('SELECT root_message_id FROM threads WHERE id=$1', [threadId]);
    if (t?.root_message_id) rootMessageId = String(t.root_message_id);
  }
  push(room.id, {
    type: 'message', message,
    threadId: threadId ? String(threadId) : null,
    rootMessageId,
  });

  // Phone/desktop notifications for people who do NOT have the app open.
  // Fire-and-forget: chat must never wait on a push service.
  notifyRoom({
    roomId: room.id, roomCode: room.code, roomName: room.name,
    senderId: user.id, senderName: user.display_name || user.username,
    senderAvatar: user.avatar_key ? `/api/files/${user.avatar_key}` : null,
    messageId: created.id,
    preview: plainPreview(storedBody).slice(0, 180)
      || (voiceMessage ? 'Sent a voice message'
        : attachments.length ? `Sent ${attachments.length} file${attachments.length > 1 ? 's' : ''}` : 'Sent a poll'),
    mentionIds, everyone: mentionEveryone,
    presenceProbe: getPresenceProbe(),
  });

  // Notify mentioned people and everyone in the room via their inbox sockets.
  const targets = new Set(mentionIds);
  if (mentionEveryone) {
    const all = await many('SELECT user_id FROM room_members WHERE room_id=$1', [room.id]);
    for (const r of all) targets.add(String(r.user_id));
  }
  if (targets.size) {
    await query(
      `UPDATE room_members SET last_mention_seq = GREATEST(last_mention_seq, $2)
        WHERE room_id=$1 AND user_id = ANY($3::bigint[])`,
      [room.id, created.seq, [...targets]]);
  }
  return json({ ok: true, message }, 201);
}

function normalizePoll(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const question = String(raw.question ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const options = Array.isArray(raw.options)
    ? raw.options.map(o => String(o ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean).slice(0, LIMITS.pollOptions)
    : [];
  if (!question || options.length < 2) return null;
  return {
    question,
    options,
    multiple: !!raw.multiple,
    closesAt: raw.durationHours ? Date.now() + Math.min(168, Math.max(1, Number(raw.durationHours))) * 3600_000 : null,
  };
}

/* ── edit / delete / pin ──────────────────────────────────────────────── */

async function loadMessage(user, id) {
  const row = await one('SELECT * FROM messages WHERE id=$1', [String(id)]);
  if (!row) return { error: fail('That message is gone.', 404) };
  const room = await one('SELECT * FROM rooms WHERE id=$1', [row.room_id]);
  const member = await membership(room.id, user.id);
  if (!member) return { error: fail('You are not in that room.', 403) };
  return { row, room, member };
}

export async function editMessage(req, user, id) {
  const { row, room, member, error } = await loadMessage(user, id);
  if (error) return error;
  if (String(row.user_id) !== String(user.id)) return fail('You can only edit your own messages.', 403);
  if (row.deleted_at) return fail('That message is deleted.', 404);
  if (isTimedOut(member)) return fail('You are timed out.', 403);

  const b = await body(req);
  const text = normMessage(b.body);
  if (!text) return fail('A message cannot be empty.');
  if (text.length > LIMITS.message) return fail(`Messages max out at ${LIMITS.message} characters.`);
  if (text === row.body) return json({ ok: true, unchanged: true });

  const parsed = parseMentions(text);
  let mentionIds = [];
  if (parsed.names.length) {
    const rows = await many(
      `SELECT u.id FROM users u JOIN room_members m ON m.user_id=u.id
        WHERE m.room_id=$1 AND u.username = ANY($2::text[])`, [room.id, parsed.names]);
    mentionIds = rows.map(r => String(r.id));
  }

  await tx(async client => {
    await client.query('INSERT INTO message_edits (message_id, body) VALUES ($1,$2)', [row.id, row.body]);
    await client.query(
      'UPDATE messages SET body=$1, edited_at=now(), mentions=$2 WHERE id=$3',
      [text, mentionIds, row.id]);
    await client.query('UPDATE rooms SET rev = rev + 1 WHERE id=$1', [room.id]);
  });

  const message = await messageById(row.id);
  await renderAll([message], room.id);
  push(room.id, { type: 'edit', message, threadId: row.thread_id ? String(row.thread_id) : null });
  return json({ ok: true, message });
}

export async function messageHistory(req, user, id) {
  const { row, error } = await loadMessage(user, id);
  if (error) return error;
  const rows = await many('SELECT body, at FROM message_edits WHERE message_id=$1 ORDER BY at DESC LIMIT 25', [row.id]);
  return json({ edits: rows.map(r => ({ body: r.body, ts: new Date(r.at).getTime() })) });
}

export async function deleteMessage(req, user, id) {
  const { row, room, member, error } = await loadMessage(user, id);
  if (error) return error;
  const own = String(row.user_id) === String(user.id);
  if (!own && !can(room, member, 'manageMessages')) return fail('You cannot delete that message.', 403);
  if (row.deleted_at) return json({ ok: true, already: true });

  await query('UPDATE messages SET deleted_at=now(), deleted_by=$1, body=$2, attachments=$3 WHERE id=$4',
    [user.id, '', '[]', row.id]);
  if (!own) await audit(room.id, user.id, 'message.delete', row.user_id, { messageId: String(row.id) });
  await bumpRev(room.id);
  push(room.id, { type: 'delete', messageId: String(row.id), threadId: row.thread_id ? String(row.thread_id) : null });
  return json({ ok: true });
}

export async function pinMessage(req, user, id) {
  const { row, room, member, error } = await loadMessage(user, id);
  if (error) return error;
  if (!can(room, member, 'pin')) return fail('You cannot pin messages here.', 403);
  const b = await body(req);
  const on = b.on !== false;
  if (on) {
    const count = await one('SELECT count(*)::int AS n FROM messages WHERE room_id=$1 AND pinned_at IS NOT NULL', [room.id]);
    if (count && count.n >= 50) return fail('This room already has 50 pinned messages.', 409);
  }
  await query('UPDATE messages SET pinned_at=$1, pinned_by=$2 WHERE id=$3',
    [on ? new Date() : null, on ? user.id : null, row.id]);
  await bumpRev(room.id);
  push(room.id, { type: 'pin', messageId: String(row.id), pinned: on });
  return json({ ok: true, pinned: on });
}

export async function listPins(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
  const rows = await many(`${MESSAGE_SELECT} WHERE m.room_id=$1 AND m.pinned_at IS NOT NULL
                            ORDER BY m.pinned_at DESC LIMIT 50`, [room.id]);
  const map = await reactionsFor(rows.map(r => r.id));
  const messages = rows.map(r => shapeMessage(r, map, user.id));
  await renderAll(messages, room.id);
  return json({ messages });
}

/* ── reactions ────────────────────────────────────────────────────────── */

export async function react(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!member) return fail('You are not in that room.', 403);
  if (!can(room, member, 'react')) return fail('You are timed out.', 403);

  const b = await body(req);
  const message = await one('SELECT id, deleted_at FROM messages WHERE id=$1 AND room_id=$2',
    [String(b.messageId || ''), room.id]);
  if (!message || message.deleted_at) return fail('That message is gone.', 404);

  // Custom emoji are referenced as "name:key".
  let emoji = String(b.emoji ?? '');
  if (/^[a-z0-9_]{2,32}:[A-Za-z0-9_.-]{6,80}$/.test(emoji)) {
    const [name] = emoji.split(':');
    // BOOST: react with an emoji from any chat. Otherwise it must be here.
    const found = holdsNitro(user)
      ? await one('SELECT 1 FROM custom_emoji WHERE name=$1', [name])
      : await one('SELECT 1 FROM custom_emoji WHERE name=$1 AND room_id=$2', [name, room.id]);
    if (!found) {
      return fail(holdsNitro(user) ? 'That emoji no longer exists.'
        : 'That emoji is from another chat. BOOST lets you use emoji anywhere.', 400);
    }
  } else {
    emoji = normEmoji(emoji);
  }

  const existing = await one('SELECT 1 FROM reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3',
    [message.id, user.id, emoji]);
  if (existing) {
    await query('DELETE FROM reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3', [message.id, user.id, emoji]);
  } else {
    const mine = await one('SELECT count(*)::int AS n FROM reactions WHERE message_id=$1 AND user_id=$2',
      [message.id, user.id]);
    if (mine && mine.n >= 20) return fail('That is enough reactions on one message.', 429);
    await query('INSERT INTO reactions (message_id, user_id, emoji) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [message.id, user.id, emoji]);
  }
  await bumpRev(room.id);
  const map = await reactionsFor([message.id]);
  const reactions = map[String(message.id)] || {};
  push(room.id, { type: 'reactions', messageId: String(message.id), reactions });
  return json({ ok: true, on: !existing, reactions });
}

/* ── typing & read ────────────────────────────────────────────────────── */

export async function setTyping(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
  const b = await body(req);
  if (b.on) {
    await query(`INSERT INTO typing (room_id, user_id, at) VALUES ($1,$2,now())
                 ON CONFLICT (room_id, user_id) DO UPDATE SET at=now()`, [room.id, user.id]);
  } else {
    await query('DELETE FROM typing WHERE room_id=$1 AND user_id=$2', [room.id, user.id]);
  }
  push(room.id, { type: 'typing', userId: String(user.id), displayName: user.display_name, on: !!b.on });
  return json({ ok: true });
}

export async function markRead(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const b = await body(req);
  const seq = Math.max(0, Number(b.seq || 0));
  await query(
    `UPDATE room_members SET last_read_seq=GREATEST(last_read_seq,$2),
            last_mention_seq=LEAST(last_mention_seq, GREATEST(last_read_seq,$2))
      WHERE room_id=$1 AND user_id=$3`, [room.id, seq, user.id]);
  return json({ ok: true });
}

/* ── threads ──────────────────────────────────────────────────────────── */

export async function createThread(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  const member = await membership(room.id, user.id);
  if (!member) return fail('You are not in that room.', 403);
  if (!can(room, member, 'thread')) return fail('You are timed out.', 403);

  const b = await body(req);
  let root = null;
  if (b.messageId) {
    root = await one('SELECT id, body FROM messages WHERE id=$1 AND room_id=$2 AND thread_id IS NULL',
      [String(b.messageId), room.id]);
    if (!root) return fail('That message is gone.', 404);
    const existing = await one('SELECT * FROM threads WHERE root_message_id=$1', [root.id]);
    if (existing) return json({ thread: shapeThread(existing), existing: true });
  }
  const name = normThreadName(b.name) || (root ? plainPreview(root.body, 50) : 'New thread');
  const thread = await one(
    `INSERT INTO threads (room_id, root_message_id, name, created_by) VALUES ($1,$2,$3,$4) RETURNING *`,
    [room.id, root ? root.id : null, name || 'Thread', user.id]);
  await bumpRev(room.id);
  push(room.id, { type: 'thread', thread: shapeThread(thread) });
  return json({ thread: shapeThread(thread) }, 201);
}

const shapeThread = t => ({
  id: String(t.id), roomCode: t.room_code, name: t.name,
  rootMessageId: t.root_message_id ? String(t.root_message_id) : null,
  createdBy: t.created_by ? String(t.created_by) : null,
  archived: !!t.archived, seq: Number(t.seq || 0),
  createdAt: new Date(t.created_at).getTime(),
  lastMessageAt: new Date(t.last_message_at).getTime(),
  messageCount: Number(t.message_count || 0),
});

export async function listThreads(req, user, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
  const rows = await many(
    `SELECT t.*, r.code AS room_code,
            (SELECT count(*) FROM messages m WHERE m.thread_id=t.id AND m.deleted_at IS NULL) AS message_count
       FROM threads t JOIN rooms r ON r.id=t.room_id
      WHERE t.room_id=$1 ORDER BY t.last_message_at DESC LIMIT 100`, [room.id]);
  return json({ threads: rows.map(shapeThread) });
}

export async function threadState(req, user, url, threadId) {
  const thread = await one(
    `SELECT t.*, r.code AS room_code,
            (SELECT count(*) FROM messages m WHERE m.thread_id=t.id AND m.deleted_at IS NULL) AS message_count
       FROM threads t JOIN rooms r ON r.id=t.room_id WHERE t.id=$1`, [String(threadId)]);
  if (!thread) return fail('Thread not found.', 404);
  const room = await one('SELECT * FROM rooms WHERE id=$1', [thread.room_id]);
  if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);

  const since = Number(url.searchParams.get('since') || 0);
  const messages = await fetchMessages(room.id, { since, threadId: thread.id, limit: since === 0 ? INITIAL_PAGE : 200, viewerId: user.id });
  await renderAll(messages, room.id);
  let root = null;
  if (thread.root_message_id) {
    root = await messageById(thread.root_message_id, user.id);
    if (root) await renderAll([root], room.id);
  }
  return json({ thread: shapeThread(thread), room: { code: room.code, name: room.name }, root, messages });
}

export async function archiveThread(req, user, threadId) {
  const thread = await one('SELECT * FROM threads WHERE id=$1', [String(threadId)]);
  if (!thread) return fail('Thread not found.', 404);
  const room = await one('SELECT * FROM rooms WHERE id=$1', [thread.room_id]);
  const member = await membership(room.id, user.id);
  if (!member) return fail('You are not in that room.', 403);
  const own = String(thread.created_by) === String(user.id);
  if (!own && !can(room, member, 'manageMessages')) return fail('You cannot archive this thread.', 403);
  const b = await body(req);
  const archived = b.archived !== false;
  await query('UPDATE threads SET archived=$1 WHERE id=$2', [archived, thread.id]);
  await bumpRev(room.id);
  push(room.id, { type: 'threadArchive', threadId: String(thread.id), archived });
  return json({ ok: true, archived });
}

/* ── polls ────────────────────────────────────────────────────────────── */

export async function votePoll(req, user, id) {
  const { row, room, error } = await loadMessage(user, id);
  if (error) return error;
  if (row.kind !== 'poll') return fail('That is not a poll.', 400);
  const poll = (row.meta || {}).poll;
  if (!poll) return fail('That poll is gone.', 404);
  if (poll.closesAt && Date.now() > poll.closesAt) return fail('This poll has closed.', 403);

  const b = await body(req);
  const option = Number(b.option);
  if (!Number.isInteger(option) || option < 0 || option >= poll.options.length) return fail('Pick a valid option.');

  const existing = await one('SELECT 1 FROM poll_votes WHERE message_id=$1 AND user_id=$2 AND option=$3',
    [row.id, user.id, option]);
  if (existing) {
    await query('DELETE FROM poll_votes WHERE message_id=$1 AND user_id=$2 AND option=$3', [row.id, user.id, option]);
  } else {
    if (!poll.multiple) await query('DELETE FROM poll_votes WHERE message_id=$1 AND user_id=$2', [row.id, user.id]);
    await query('INSERT INTO poll_votes (message_id, user_id, option) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [row.id, user.id, option]);
  }
  const tally = (await pollTallyFor([row.id]))[String(row.id)] || { counts: {}, voters: {}, total: 0 };
  await bumpRev(room.id);
  push(room.id, { type: 'poll', messageId: String(row.id), tally });
  return json({ ok: true, tally });
}

/* ── bookmarks ────────────────────────────────────────────────────────── */

export async function toggleBookmark(req, user, id) {
  const { row, error } = await loadMessage(user, id);
  if (error) return error;
  const existing = await one('SELECT 1 FROM bookmarks WHERE user_id=$1 AND message_id=$2', [user.id, row.id]);
  if (existing) {
    await query('DELETE FROM bookmarks WHERE user_id=$1 AND message_id=$2', [user.id, row.id]);
  } else {
    await query('INSERT INTO bookmarks (user_id, message_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [user.id, row.id]);
  }
  return json({ ok: true, bookmarked: !existing });
}

export async function listBookmarks(req, user) {
  const rows = await many(
    `${MESSAGE_SELECT} JOIN bookmarks bk ON bk.message_id=m.id
      WHERE bk.user_id=$1 AND m.deleted_at IS NULL ORDER BY bk.created_at DESC LIMIT 100`, [user.id]);
  const map = await reactionsFor(rows.map(r => r.id));
  const messages = rows.map(r => {
    const m = shapeMessage(r, map, user.id);
    m.bookmarked = true;
    return m;
  });
  const byRoom = new Map();
  for (const r of rows) if (!byRoom.has(String(r.room_id))) byRoom.set(String(r.room_id), []);
  for (const [roomId] of byRoom) await renderAll(messages.filter(m => m.roomId === roomId), roomId);
  const codes = await many('SELECT id, code, name FROM rooms WHERE id = ANY($1::bigint[])',
    [[...byRoom.keys()]]);
  const codeMap = new Map(codes.map(r => [String(r.id), { code: r.code, name: r.name }]));
  for (const m of messages) {
    const info = codeMap.get(m.roomId);
    if (info) { m.roomCode = info.code; m.roomName = info.name; }
  }
  return json({ messages });
}

/* ── search ───────────────────────────────────────────────────────────── */

export async function search(req, user, url) {
  const raw = String(url.searchParams.get('q') || '').trim().slice(0, 200);
  if (!raw) return json({ results: [], total: 0 });

  // Parse conversation search filters out of the query string.
  const filters = { from: null, in: null, has: null, pinned: false };
  const text = raw.replace(/\b(from|in|has):([a-z0-9_-]+)/gi, (_m, key, value) => {
    filters[key.toLowerCase()] = value.toLowerCase();
    return '';
  }).replace(/\bis:pinned\b/gi, () => { filters.pinned = true; return ''; }).trim();

  const params = [user.id];
  let where = `m.room_id IN (SELECT room_id FROM room_members WHERE user_id=$1)
               AND m.deleted_at IS NULL AND m.thread_id IS NULL`;

  if (text) {
    params.push(text);
    where += ` AND (m.search_tsv @@ plainto_tsquery('english', $${params.length})
                     OR m.body ILIKE '%' || $${params.length} || '%')`;
  }
  if (filters.from) {
    params.push(filters.from);
    where += ` AND u.username = $${params.length}`;
  }
  if (filters.in) {
    params.push(filters.in);
    where += ` AND ro.code = $${params.length}`;
  }
  if (filters.has === 'image') where += ` AND m.attachments::text LIKE '%image/%'`;
  if (filters.has === 'file') where += ` AND jsonb_array_length(m.attachments) > 0`;
  if (filters.has === 'link') where += ` AND m.body ~* 'https?://'`;
  if (filters.pinned) where += ` AND m.pinned_at IS NOT NULL`;
  if (!text && !filters.from && !filters.in && !filters.has && !filters.pinned) return json({ results: [], total: 0 });

  // MESSAGE_SELECT already uses the alias `r` for the replied-to message, so
  // the room table joins as `ro` and its columns are injected into the SELECT.
  const select = MESSAGE_SELECT.replace('SELECT m.*,', 'SELECT m.*, ro.code AS room_code, ro.name AS room_name,');
  const rows = await many(
    `${select} JOIN rooms ro ON ro.id = m.room_id
      WHERE ${where} ORDER BY m.created_at DESC LIMIT 50`, params);
  const map = await reactionsFor(rows.map(r => r.id));
  const results = rows.map(r => {
    const m = shapeMessage(r, map, user.id);
    m.roomCode = r.room_code;
    m.roomName = r.room_name;
    return m;
  });
  const rooms = [...new Set(rows.map(r => String(r.room_id)))];
  for (const roomId of rooms) await renderAll(results.filter(m => m.roomId === roomId), roomId);
  return json({ results, total: results.length, query: raw });
}

/** Jump-to-message: a window of context around one message. */
export async function around(req, user, url, code) {
  const room = await roomByCode(code);
  if (!room) return fail('Room not found.', 404);
  if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
  const id = String(url.searchParams.get('messageId') || '');
  const target = await one('SELECT seq, thread_id FROM messages WHERE id=$1 AND room_id=$2', [id, room.id]);
  if (!target) return fail('That message is gone.', 404);
  const half = 25;
  const rows = await many(
    `${MESSAGE_SELECT} WHERE m.room_id=$1 AND m.thread_id IS NOT DISTINCT FROM $2::bigint
       AND m.seq BETWEEN $3 AND $4 ORDER BY m.seq ASC LIMIT 60`,
    [room.id, target.thread_id, Math.max(0, Number(target.seq) - half), Number(target.seq) + half]);
  const map = await reactionsFor(rows.map(r => r.id));
  const messages = rows.map(r => shapeMessage(r, map, user.id));
  await renderAll(messages, room.id);
  return json({ messages, focusId: id });
}
