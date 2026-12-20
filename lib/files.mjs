import crypto from 'node:crypto';
import { query, one, many } from './db.mjs';
import { json, fail, body, roomByCode, membership } from './core.mjs';
import { putFile, getFile, deleteFile, newKey, imageSize, BASE_UPLOAD_BYTES, PART_BYTES, ALLOWED_MIME, NITRO_ONLY_MIME,
  dbStorage, DB_MAX_BYTES, DB_QUOTA_MB, PROFILE_MAX_BYTES, PROFILE_QUOTA_MB, normalizeUploadPurpose,
  normalizeUploadMime, UNLIMITED_BYTES } from './storage.mjs';
import { holdsNitro } from './core.mjs';

/** BOOST raises the file ceiling and the storage quota. */
export function limitsFor(user, rawPurpose = 'file') {
  const purpose = normalizeUploadPurpose(rawPurpose);
  const nitro = holdsNitro(user);
  const profile = purpose === 'profile';
  let maxBytes = profile ? PROFILE_MAX_BYTES : (nitro ? UNLIMITED_BYTES : BASE_UPLOAD_BYTES);
  let quotaMb = profile ? PROFILE_QUOTA_MB : (nitro ? null : Number(process.env.BASE_QUOTA_MB || 200));
  // Files kept in Postgres share a small free database, so the ceilings come
  // down rather than letting one upload fill the whole thing.
  if (dbStorage() && !profile && !nitro) {
    maxBytes = Math.min(maxBytes, DB_MAX_BYTES);
    quotaMb = Math.min(quotaMb, DB_QUOTA_MB);
  }
  return {
    nitro,
    maxBytes,
    quotaMb,
    purpose,
    unlimited: !profile && maxBytes === UNLIMITED_BYTES,
    quotaUnlimited: !profile && quotaMb == null,
  };
}

const EXT = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/webm': 'weba',
  'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md', 'text/csv': 'csv',
  'application/json': 'json', 'application/zip': 'zip',
  'application/vnd.android.package-archive': 'apk',
};

/**
 * Uploads are sent as the raw request body (not multipart) with the filename in
 * X-Filename. Keeps the handler runtime-agnostic and avoids a multipart parser.
 */
function uploadTypeError(user, purpose, mime) {
  if (purpose === 'profile' && !mime.startsWith('image/')) {
    return fail('Profile pictures and backgrounds must be images.', 415);
  }
  if (ALLOWED_MIME.has(mime) || (holdsNitro(user) && NITRO_ONLY_MIME.has(mime))) return null;
  if (NITRO_ONLY_MIME.has(mime)) return fail('APK files need BOOST.', 403);
  return fail('That file type is not supported.', 415);
}

export async function upload(req, user, url) {
  const purpose = normalizeUploadPurpose(url.searchParams.get('purpose') || req.headers.get('x-upload-purpose'));
  const { maxBytes } = limitsFor(user, purpose);
  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > maxBytes) return fail(limitMessage(purpose, maxBytes, user), 413);

  let filename = 'file';
  try { filename = decodeURIComponent(req.headers.get('x-filename') || 'file'); } catch { /* keep default */ }
  filename = filename.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').trim().slice(0, 120) || 'file';
  const mime = normalizeUploadMime(req.headers.get('content-type'), filename);
  const typeError = uploadTypeError(user, purpose, mime);
  if (typeError) return typeError;

  let bytes;
  try { bytes = Buffer.from(await req.arrayBuffer()); }
  catch { return fail('Could not read that file.', 400); }
  if (!bytes.length) return fail('That file is empty.');
  if (bytes.length > maxBytes) return fail(limitMessage(purpose, maxBytes, user), 413);

  // Per-user quota so one account cannot fill the store.
  const usage = await one('SELECT COALESCE(SUM(size),0)::bigint AS total FROM uploads WHERE user_id=$1 AND purpose=$2', [user.id, purpose]);
  const { quotaMb, quotaUnlimited } = limitsFor(user, purpose);
  const quota = quotaUnlimited ? null : quotaMb * 1024 * 1024;
  if (!quotaUnlimited && usage && Number(usage.total) + bytes.length > quota) {
    return fail(`You have reached your ${quotaMb} MB upload quota. Delete some ${purpose === 'profile' ? 'profile images' : 'attachments'} first.`, 413);
  }

  const roomCode = url.searchParams.get('room');
  let roomId = null;
  if (purpose === 'profile' && roomCode) return fail('Profile pictures and backgrounds cannot be chat attachments.', 400);
  if (roomCode) {
    const room = await roomByCode(roomCode);
    if (!room) return fail('Room not found.', 404);
    if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
    roomId = room.id;
  }

  const key = newKey(EXT[mime] || '');
  await putFile(key, bytes, mime);
  const { width, height } = mime.startsWith('image/') ? imageSize(bytes, mime) : { width: null, height: null };
  await query(
    `INSERT INTO uploads (key, room_id, user_id, filename, mime, size, width, height, purpose)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [key, roomId, user.id, filename, mime, bytes.length, width, height, purpose]);

  return json({
    key, url: `/api/files/${key}`, filename, mime, size: bytes.length, width, height,
  }, 201);
}


/* ── chunked uploads (BOOST: large files on a host with a small request cap) ─
 * start  -> reserves an id, checks type/quota, tells the client the part size
 * part   -> stores one piece (each request stays well under the host's cap)
 * finish -> marks the pieces complete and keeps them for streamed delivery
 * A manifest row (part_index = -1) carries the declared metadata so a part
 * request cannot invent its own filename, type or room.
 * --------------------------------------------------------------------- */

const ID_RE = /^[a-f0-9]{32}$/;
const cleanName = raw => String(raw || 'file').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').trim().slice(0, 120) || 'file';

async function quotaLeft(user, rawPurpose = 'file') {
  const purpose = normalizeUploadPurpose(rawPurpose);
  const usage = await one('SELECT COALESCE(SUM(size),0)::bigint AS total FROM uploads WHERE user_id=$1 AND purpose=$2', [user.id, purpose]);
  const { quotaMb, quotaUnlimited } = limitsFor(user, purpose);
  return {
    used: Number(usage?.total || 0),
    quota: quotaUnlimited ? null : quotaMb * 1024 * 1024,
    quotaMb,
    quotaUnlimited,
  };
}

function limitMessage(purpose, maxBytes, user) {
  const maxMb = Math.round(maxBytes / 1048576);
  if (purpose === 'profile') return `Profile pictures and backgrounds max out at ${maxMb} MB.`;
  return `Files max out at ${maxMb} MB.${holdsNitro(user) ? '' : ' BOOST removes the file-size limit.'}`;
}

async function sweepParts() {
  try {
    const stale = await many(`SELECT upload_id FROM upload_parts
      WHERE part_index = -1 AND blob_key = '' AND created_at < now() - interval '6 hours'`);
    for (const r of stale) {
      const rows = await many('SELECT blob_key FROM upload_parts WHERE upload_id=$1', [r.upload_id]);
      for (const row of rows) if (row.blob_key) await deleteFile(row.blob_key).catch(() => {});
      await query('DELETE FROM upload_parts WHERE upload_id=$1', [r.upload_id]);
    }
  } catch { /* sweeping is best-effort */ }
}

export async function uploadStart(req, user) {
  const b = await body(req);
  const purpose = normalizeUploadPurpose(b.purpose);
  const filename = cleanName(b.filename);
  const mime = normalizeUploadMime(b.mime, filename);
  const typeError = uploadTypeError(user, purpose, mime);
  if (typeError) return typeError;
  const size = Number(b.size);
  if (!Number.isFinite(size) || size <= 0) return fail('That file is empty.');
  const { maxBytes } = limitsFor(user, purpose);
  if (size > maxBytes) return fail(limitMessage(purpose, maxBytes, user), 413);

  const { used, quota, quotaMb, quotaUnlimited } = await quotaLeft(user, purpose);
  if (!quotaUnlimited && used + size > quota) return fail(`You have reached your ${quotaMb} MB upload quota. Delete some ${purpose === 'profile' ? 'profile images' : 'attachments'} first.`, 413);

  let roomId = null;
  if (purpose === 'profile' && b.room) return fail('Profile pictures and backgrounds cannot be chat attachments.', 400);
  if (b.room) {
    const room = await roomByCode(String(b.room));
    if (!room) return fail('Room not found.', 404);
    if (!await membership(room.id, user.id)) return fail('You are not in that room.', 403);
    roomId = room.id;
  }

  const parts = Math.ceil(size / PART_BYTES);
  const uploadId = crypto.randomBytes(16).toString('hex');
  await sweepParts();
  await query(
    `INSERT INTO upload_parts (upload_id, user_id, part_index, blob_key, size, filename, mime, total_size, parts, room_id, purpose)
     VALUES ($1,$2,-1,'',0,$3,$4,$5,$6,$7,$8)`,
    [uploadId, user.id, filename, mime, size, parts, roomId, purpose]);

  return json({ uploadId, parts, partSize: PART_BYTES, maxBytes }, 201);
}

export async function uploadPart(req, user, url) {
  const uploadId = String(url.searchParams.get('id') || '');
  const index = Number(url.searchParams.get('index'));
  if (!ID_RE.test(uploadId)) return fail('Unknown upload.', 404);
  if (!Number.isInteger(index) || index < 0) return fail('Bad part number.');

  const manifest = await one(
    `SELECT * FROM upload_parts WHERE upload_id=$1 AND part_index=-1 AND user_id=$2`, [uploadId, user.id]);
  if (!manifest) return fail('That upload expired. Try again.', 404);
  if (manifest.blob_key) return fail('That upload is already complete.', 409);
  if (index >= manifest.parts) return fail('Bad part number.');

  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > PART_BYTES) return fail('That part is too large.', 413);
  let bytes;
  try { bytes = Buffer.from(await req.arrayBuffer()); }
  catch { return fail('Could not read that part.', 400); }
  if (!bytes.length) return fail('That part is empty.');
  if (bytes.length > PART_BYTES) return fail('That part is too large.', 413);

  const key = newKey('part');
  await putFile(key, bytes, 'application/octet-stream');
  await query(
    `INSERT INTO upload_parts (upload_id, user_id, part_index, blob_key, size, filename, mime, total_size, parts, room_id, purpose)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (upload_id, part_index) DO UPDATE SET blob_key=EXCLUDED.blob_key, size=EXCLUDED.size`,
    [uploadId, user.id, index, key, bytes.length, manifest.filename, manifest.mime,
     manifest.total_size, manifest.parts, manifest.room_id, manifest.purpose || 'file']);

  // A retried part replaces the previous blob; drop the old one.
  const dupes = await many(
    `SELECT blob_key FROM upload_parts WHERE upload_id=$1 AND part_index=$2 AND blob_key <> $3`,
    [uploadId, index, key]);
  for (const d of dupes) await deleteFile(d.blob_key).catch(() => {});

  const got = await one(
    `SELECT count(*)::int AS n, COALESCE(SUM(size),0)::bigint AS bytes
       FROM upload_parts WHERE upload_id=$1 AND part_index >= 0`, [uploadId]);
  return json({ ok: true, index, received: got?.n || 0, of: manifest.parts });
}

export async function uploadFinish(req, user) {
  const b = await body(req);
  const uploadId = String(b.uploadId || '');
  if (!ID_RE.test(uploadId)) return fail('Unknown upload.', 404);
  const manifest = await one(
    `SELECT * FROM upload_parts WHERE upload_id=$1 AND part_index=-1 AND user_id=$2`, [uploadId, user.id]);
  if (!manifest) return fail('That upload expired. Try again.', 404);
  if (manifest.blob_key) {
    const existing = await one('SELECT * FROM uploads WHERE key=$1', [manifest.blob_key]);
    if (!existing) return fail('That upload expired. Try again.', 404);
    return json({
      key: existing.key, url: `/api/files/${existing.key}`, filename: existing.filename,
      mime: existing.mime, size: Number(existing.size), width: existing.width, height: existing.height,
    });
  }

  const parts = await many(
    `SELECT * FROM upload_parts WHERE upload_id=$1 AND part_index >= 0 ORDER BY part_index`, [uploadId]);
  if (parts.length !== manifest.parts) return fail('Some parts are missing. Try uploading again.', 409);
  for (let i = 0; i < parts.length; i++) {
    if (Number(parts[i].part_index) !== i || !parts[i].blob_key) {
      return fail('Some parts are out of order. Try uploading again.', 409);
    }
  }
  const total = parts.reduce((n, p) => n + Number(p.size), 0);
  if (total !== Number(manifest.total_size)) return fail('That upload did not arrive complete. Try again.', 409);

  const purpose = normalizeUploadPurpose(manifest.purpose);
  const { used, quota, quotaMb, quotaUnlimited } = await quotaLeft(user, purpose);
  if (!quotaUnlimited && used + total > quota) {
    return fail(`You have reached your ${quotaMb} MB upload quota. Delete some ${purpose === 'profile' ? 'profile images' : 'attachments'} first.`, 413);
  }

  let width = null;
  let height = null;
  if (manifest.mime.startsWith('image/')) {
    const first = await getFile(parts[0].blob_key);
    if (!first) return fail('A part is no longer stored. Try uploading again.', 409);
    ({ width, height } = imageSize(first.bytes, manifest.mime));
  }

  const key = newKey(EXT[manifest.mime] || '');
  await query(`UPDATE upload_parts SET blob_key=$1 WHERE upload_id=$2 AND part_index=-1`, [key, uploadId]);
  await query(
    `INSERT INTO uploads (key, room_id, user_id, filename, mime, size, width, height, purpose)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [key, manifest.room_id, user.id, manifest.filename, manifest.mime, Number(manifest.total_size), width, height, purpose]);

  return json({
    key, url: `/api/files/${key}`, filename: manifest.filename, mime: manifest.mime,
    size: Number(manifest.total_size), width, height,
  }, 201);
}

export async function uploadAbort(req, user) {
  const b = await body(req);
  const uploadId = String(b.uploadId || '');
  if (!ID_RE.test(uploadId)) return json({ ok: true });
  const parts = await many('SELECT blob_key FROM upload_parts WHERE upload_id=$1 AND user_id=$2', [uploadId, user.id]);
  for (const p of parts) if (p.blob_key) await deleteFile(p.blob_key).catch(() => {});
  await query('DELETE FROM upload_parts WHERE upload_id=$1 AND user_id=$2', [uploadId, user.id]);
  return json({ ok: true });
}

/** What the client needs to know before it picks a file. */
export function uploadLimits(user) {
  const mine = limitsFor(user, 'file');
  const profile = limitsFor(user, 'profile');
  return json({
    ...mine, partBytes: PART_BYTES,
    profileMaxBytes: profile.maxBytes, profileQuotaMb: profile.quotaMb,
    nitroMaxBytes: UNLIMITED_BYTES, baseMaxBytes: BASE_UPLOAD_BYTES,
    types: [...ALLOWED_MIME, ...(mine.nitro ? [...NITRO_ONLY_MIME] : [])],
  });
}

function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return null;
  let start;
  let end;
  if (!match[1] && !match[2]) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) return null;
  return { start, end: Math.min(end, size - 1) };
}

function streamBytes(bytes) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function streamAsync(iterator) {
  return new ReadableStream({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

async function* chunkedFileBytes(key, start, end) {
  const manifest = await one(
    `SELECT upload_id FROM upload_parts WHERE blob_key=$1 AND part_index=-1`, [key]);
  if (!manifest) throw new Error('Upload parts are missing.');
  const parts = await many(
    `SELECT blob_key, size FROM upload_parts
      WHERE upload_id=$1 AND part_index >= 0 ORDER BY part_index`, [manifest.upload_id]);
  let offset = 0;
  for (const part of parts) {
    const partStart = offset;
    const partEnd = offset + Number(part.size) - 1;
    offset += Number(part.size);
    if (partEnd < start || partStart > end) continue;
    const file = await getFile(part.blob_key);
    if (!file) throw new Error('A stored part is missing.');
    const from = Math.max(0, start - partStart);
    const to = Math.min(file.bytes.length - 1, end - partStart);
    if (to >= from) yield file.bytes.subarray(from, to + 1);
  }
}

export async function serveFile(req, user, key) {
  if (!/^[A-Za-z0-9_.-]{1,80}$/.test(key)) return fail('Not found.', 404);
  const row = await one('SELECT * FROM uploads WHERE key=$1', [key]);
  if (!row) return fail('Not found.', 404);

  const isAvatar = !!(await one('SELECT 1 FROM users WHERE avatar_key=$1 OR banner_key=$1', [key]));
  const isEmoji = !!(await one('SELECT 1 FROM custom_emoji WHERE blob_key=$1', [key]));
  if (!isAvatar && !isEmoji && row.room_id) {
    if (!await membership(row.room_id, user.id)) return fail('You do not have access to that file.', 403);
  } else if (!isAvatar && !isEmoji && !row.room_id) {
    if (String(row.user_id) !== String(user.id)) return fail('You do not have access to that file.', 403);
  }

  const size = Number(row.size);
  const range = parseRange(req.headers.get('range'), size);
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  const length = Math.max(0, end - start + 1);
  const chunked = !!(await one(
    `SELECT 1 FROM upload_parts WHERE blob_key=$1 AND part_index=-1`, [key]));
  let body;
  if (chunked) {
    body = streamAsync(chunkedFileBytes(key, start, end));
  } else {
    const file = await getFile(key);
    if (!file) return fail('That file is no longer stored.', 404);
    body = streamBytes(file.bytes.subarray(start, end + 1));
  }

  const inline = /^(image\/|video\/|audio\/|text\/plain|application\/pdf)/.test(row.mime);
  const safeName = row.filename.replace(/[^\w.\- ]/g, '_');
  const headers = {
    'Content-Type': row.mime,
    'Content-Length': String(length),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=31536000, immutable',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  };
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(body, { status: range ? 206 : 200, headers });
}

export async function deleteUpload(req, user, key) {
  const row = await one('SELECT * FROM uploads WHERE key=$1 AND user_id=$2', [key, user.id]);
  if (!row) return fail('Not found.', 404);
  const manifest = await one(
    `SELECT upload_id FROM upload_parts WHERE blob_key=$1 AND part_index=-1`, [key]);
  if (manifest) {
    const parts = await many('SELECT blob_key FROM upload_parts WHERE upload_id=$1', [manifest.upload_id]);
    for (const part of parts) if (part.blob_key) await deleteFile(part.blob_key).catch(() => {});
    await query('DELETE FROM upload_parts WHERE upload_id=$1', [manifest.upload_id]);
  } else {
    await deleteFile(key);
  }
  await query('DELETE FROM uploads WHERE key=$1', [key]);
  return json({ ok: true });
}
