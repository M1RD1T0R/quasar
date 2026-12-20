import assert from 'node:assert/strict';
import { ALLOWED_MIME, MKV_MIME, normalizeUploadMime } from '../lib/storage.mjs';

assert.equal(normalizeUploadMime('video/x-matroska', 'movie.mkv'), MKV_MIME);
assert.equal(normalizeUploadMime('video/mkv', 'movie.mkv'), MKV_MIME);
assert.equal(normalizeUploadMime('', 'movie.MKV'), MKV_MIME);
assert.equal(normalizeUploadMime('video/mp4; codecs=avc1', 'movie.mkv'), MKV_MIME);
assert.equal(normalizeUploadMime('video/mkv', 'movie.bin'), MKV_MIME);
assert.ok(ALLOWED_MIME.has(MKV_MIME));

console.log('MKV upload MIME checks passed');
