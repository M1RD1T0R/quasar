import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, one } from './db.mjs';

/* ── File storage ───────────────────────────────────────────────────────────
 * Netlify Blobs in production; a local folder in development. Blobs is the
 * right primitive for binary uploads (it is NOT used for accounts or messages,
 * which live in Postgres).
 * --------------------------------------------------------------------- */

const here = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_DIR = process.env.QUASAR_UPLOAD_DIR || path.join(here, '..', 'data', 'uploads');
const STORE_NAME = 'quasar-uploads';

/* Three storage backends, chosen by QUASAR_STORAGE:
 *   (unset)    Netlify Blobs when available, otherwise local disk
 *   database   files live in Postgres — portable to any host, no object store
 *   disk       force local disk (development only)
 * The database mode is what lets the whole app run on a free host with an
 * ephemeral filesystem: accounts, messages AND pictures all live in Neon. */
const MODE = String(process.env.QUASAR_STORAGE || '').toLowerCase();
export const dbStorage = () => MODE === 'database';
/* A free Postgres is around 1 GB, so files are kept smaller there. */
export const DB_MAX_BYTES = Number(process.env.DB_MAX_UPLOAD_MB || 10) * 1024 * 1024;
export const DB_QUOTA_MB = Number(process.env.DB_QUOTA_MB || 60);
/* Profile pictures and banners get a separate, larger allowance. They are
 * images only and are counted separately so ordinary chat attachments keep
 * the smaller database-safe ceiling. */
export const PROFILE_MAX_BYTES = Number(process.env.PROFILE_UPLOAD_MB || 150) * 1024 * 1024;
export const PROFILE_QUOTA_MB = Number(process.env.PROFILE_QUOTA_MB || 250);

export const UNLIMITED_BYTES = Number.MAX_SAFE_INTEGER;
const mbValue = (name, fallback) => {
  const raw = process.env[name];
  const value = Number(raw ?? fallback);
  return Number.isFinite(value) && value > 0 ? Math.floor(value * 1024 * 1024) : 0;
};

/* Without BOOST the old limits apply. */
export const BASE_UPLOAD_BYTES = mbValue('BASE_UPLOAD_MB', 8);
export const PART_BYTES = mbValue('UPLOAD_PART_MB', 4) || 4 * 1024 * 1024;
export const REQUEST_MAX_BYTES = PART_BYTES + 1024 * 1024;

export function normalizeUploadPurpose(value) {
  return String(value || '').toLowerCase() === 'profile' ? 'profile' : 'file';
}

export const APK_MIME = 'application/vnd.android.package-archive';
export const MKV_MIME = 'video/x-matroska';
export const ALLOWED_MIME = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime', MKV_MIME,
  'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/webm',
  'application/pdf', 'text/plain', 'text/markdown', 'text/csv',
  'application/json', 'application/zip',
]);
export const NITRO_ONLY_MIME = new Set([APK_MIME]);

const UPLOAD_MIME_ALIASES = new Map([
  ['video/mkv', MKV_MIME],
  ['video/x-mkv', MKV_MIME],
  ['video/matroshka', MKV_MIME],
  [MKV_MIME, MKV_MIME],
]);

export function normalizeUploadMime(mime, filename) {
  const clean = String(mime || '').split(';')[0].trim().toLowerCase();
  const name = String(filename || '').trim().toLowerCase();
  if (name.endsWith('.apk')) return APK_MIME;
  if (name.endsWith('.mkv')) return MKV_MIME;
  return UPLOAD_MIME_ALIASES.get(clean) || clean;
}

let storePromise = null;
let useBlobs = null;
let blobReason = 'not-checked';

/**
 * Permanent file storage.
 *
 * IMPORTANT: do not gate this on process.env.NETLIFY / SITE_ID. Netlify Server
 * does NOT set those, so an earlier version silently fell back to the
 * container's local disk — uploads returned 201 and then vanished when the
 * instance recycled, which looked like "the picture never shows".
 *
 * Instead we just ask for a Blobs store. getStore() validates the deployment
 * context eagerly (globalThis.netlifyBlobsContext or NETLIFY_BLOBS_CONTEXT) and
 * throws MissingBlobsEnvironmentError when it is absent, which is exactly the
 * local-development case. Optional explicit credentials win if provided.
 */
async function blobStore() {
  if (dbStorage()) {
    useBlobs = false;
    blobReason = 'postgres (QUASAR_STORAGE=database)';
    return null;
  }
  if (useBlobs === false) return null;
  if (!storePromise) {
    storePromise = (async () => {
      if (process.env.QUASAR_FORCE_DISK) { useBlobs = false; blobReason = 'forced-disk'; return null; }
      try {
        const { getStore } = await import('@netlify/blobs');
        const siteID = process.env.NETLIFY_SITE_ID || process.env.SITE_ID;
        const token = process.env.NETLIFY_BLOBS_TOKEN || process.env.NETLIFY_API_TOKEN;
        const opts = { name: STORE_NAME, consistency: 'strong' };
        if (siteID && token) { opts.siteID = siteID; opts.token = token; }
        const store = getStore(opts);
        useBlobs = true;
        blobReason = siteID && token ? 'blobs (explicit credentials)' : 'blobs';
        return store;
      } catch (err) {
        useBlobs = false;
        blobReason = err?.name === 'MissingBlobsEnvironmentError'
          ? 'no Blobs context (local development)'
          : String(err?.message || err);
        console.warn('[quasar] Blobs unavailable, using local disk:', blobReason);
        return null;
      }
    })();
  }
  return storePromise;
}

/**
 * Prove storage actually works: write a tiny file, read it back, delete it.
 * Reported by /api/health so a broken upload path is visible without guessing.
 * On a host with only ephemeral disk this says so out loud.
 */
export async function storageHealth() {
  const store = await blobStore();
  const backend = dbStorage() ? 'database' : store ? 'blobs' : 'local-disk';
  const out = { backend, durable: dbStorage() || !!store, reason: blobReason, roundTrip: false };
  const key = `healthcheck-${crypto.randomBytes(6).toString('hex')}`;
  try {
    await putFile(key, Buffer.from('quasar-storage-probe'), 'text/plain');
    const got = await getFile(key);
    out.roundTrip = !!got && got.bytes.toString() === 'quasar-storage-probe';
  } catch (err) {
    out.error = String(err?.message || err).slice(0, 200);
  } finally {
    try { await deleteFile(key); } catch { /* best effort */ }
  }
  if (!out.durable) {
    out.warning = 'Files are on temporary disk and will disappear when the server restarts. '
      + 'On Netlify this means the Blobs context is missing.';
  }
  return out;
}

export function newKey(ext = '') {
  const id = crypto.randomBytes(18).toString('base64url');
  const safe = String(ext).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
  return safe ? `${id}.${safe}` : id;
}

export async function putFile(key, bytes, mime) {
  if (dbStorage()) {
    await query(
      `INSERT INTO upload_blobs (key, mime, bytes, size) VALUES ($1,$2,$3,$4)
         ON CONFLICT (key) DO UPDATE SET mime=EXCLUDED.mime, bytes=EXCLUDED.bytes, size=EXCLUDED.size`,
      [key, mime || 'application/octet-stream', bytes, bytes.length]);
    return;
  }
  const store = await blobStore();
  if (store) {
    await store.set(key, bytes, { metadata: { mime } });
    return;
  }
  const full = path.join(LOCAL_DIR, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, bytes);
  await fs.writeFile(`${full}.mime`, String(mime || 'application/octet-stream'));
}

export async function getFile(key) {
  if (!/^[A-Za-z0-9_.-]{1,80}$/.test(key) || key.includes('..')) return null;
  if (dbStorage()) {
    const row = await one('SELECT mime, bytes FROM upload_blobs WHERE key=$1', [key]);
    if (!row) return null;
    return { bytes: Buffer.from(row.bytes), mime: row.mime };
  }
  const store = await blobStore();
  if (store) {
    const result = await store.getWithMetadata(key, { type: 'arrayBuffer' });
    if (!result || !result.data) return null;
    return { bytes: Buffer.from(result.data), mime: result.metadata?.mime || 'application/octet-stream' };
  }
  try {
    const full = path.join(LOCAL_DIR, key);
    const bytes = await fs.readFile(full);
    let mime = 'application/octet-stream';
    try { mime = (await fs.readFile(`${full}.mime`, 'utf8')).trim(); } catch { /* unknown */ }
    return { bytes, mime };
  } catch { return null; }
}

export async function deleteFile(key) {
  if (!/^[A-Za-z0-9_.-]{1,80}$/.test(key) || key.includes('..')) return;
  if (dbStorage()) { await query('DELETE FROM upload_blobs WHERE key=$1', [key]); return; }
  const store = await blobStore();
  if (store) { try { await store.delete(key); } catch { /* already gone */ } return; }
  const full = path.join(LOCAL_DIR, key);
  await fs.rm(full, { force: true });
  await fs.rm(`${full}.mime`, { force: true });
}

/** Sniff dimensions from PNG/GIF/WebP/JPEG headers without a native decoder. */
export function imageSize(bytes, mime) {
  try {
    const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (mime === 'image/png' && b.length > 24 && b.toString('ascii', 1, 4) === 'PNG') {
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    }
    if (mime === 'image/gif' && b.length > 10) {
      return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    }
    if (mime === 'image/webp' && b.length > 30 && b.toString('ascii', 8, 12) === 'WEBP') {
      if (b.toString('ascii', 12, 16) === 'VP8X') {
        return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      }
      if (b.toString('ascii', 12, 16) === 'VP8 ') {
        return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      }
    }
    if (mime === 'image/jpeg') {
      let off = 2;
      while (off < b.length - 9) {
        if (b[off] !== 0xff) { off++; continue; }
        const marker = b[off + 1];
        const len = b.readUInt16BE(off + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: b.readUInt16BE(off + 5), width: b.readUInt16BE(off + 7) };
        }
        off += 2 + len;
      }
    }
  } catch { /* not a recognised image */ }
  return { width: null, height: null };
}
