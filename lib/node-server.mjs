import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, setBroadcaster } from './api.mjs';
import { setPresenceProbe } from './core.mjs';
import { attachRealtime } from './realtime.mjs';
import { Readable } from 'node:stream';
import { REQUEST_MAX_BYTES } from './storage.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, '..', 'public');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

/** Node request -> web Request, so the API core is identical in every runtime. */
async function toWebRequest(req) {
  const host = req.headers.host || 'localhost';
  const url = `http://${host}${req.url}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach(v => headers.append(key, v));
    else if (value != null) headers.set(key, String(value));
  }
  let body;
  if (!['GET', 'HEAD'].includes(req.method)) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > REQUEST_MAX_BYTES) {
        return new Request(url, { method: req.method, headers, body: Buffer.alloc(0) });
      }
      chunks.push(chunk);
    }
    if (chunks.length) body = Buffer.concat(chunks);
  }
  return new Request(url, { method: req.method, headers, body });
}

async function sendWebResponse(res, response) {
  const headers = {};
  response.headers.forEach((value, key) => { headers[key] = value; });
  res.writeHead(response.status, headers);
  if (response.body) {
    Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
    return;
  }
  res.end();
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const full = path.join(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(full, (err, data) => {
    if (err) {
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, shell) => {
        if (err2) { res.writeHead(404).end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': TYPES['.html'] });
        res.end(shell);
      });
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
}

/**
 * A plain Node http server: /api/* to the API core, /ws to the realtime hub,
 * everything else from public/. Netlify Server runs this as-is; the CDN serves
 * static assets before requests ever reach it.
 */
export function createQuasarServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = (req.url || '').split('?')[0];
      // assetlinks.json is generated from an env var, so it must reach the API
      // core rather than the static folder (there is no file on disk for it).
      if (pathname.startsWith('/api/') || pathname === '/.well-known/assetlinks.json') {
        const request = await toWebRequest(req);
        const response = await handle(request, { ip: req.socket.remoteAddress });
        await sendWebResponse(res, response);
        return;
      }
      serveStatic(req, res);
    } catch (err) {
      console.error('[quasar] server error:', err);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Server error' }));
    }
  });

  // Uploads can be several MB; do not cut them off at the default timeout.
  server.requestTimeout = 120_000;
  server.headersTimeout = 65_000;

  const realtime = attachRealtime(server);
  setBroadcaster(realtime.broadcast);
  setPresenceProbe(realtime.isOnline);
  server.on('close', () => realtime.close());
  return server;
}
