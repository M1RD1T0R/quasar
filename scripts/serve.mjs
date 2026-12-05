/**
 * Production entry for any plain Node host (Render, a VPS, your own computer).
 *
 *   QUASAR_DB_URL=postgres://… QUASAR_STORAGE=database npm start
 *
 * Same server Netlify runs: static files, the API and WebSockets on one port.
 * Migrations are applied on boot, so an empty database becomes a working site.
 */
import { migrate, closePool } from '../lib/db.mjs';
import { createQuasarServer } from '../lib/node-server.mjs';
import { dbStorage } from '../lib/storage.mjs';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const hasDatabase = process.env.QUASAR_DB_URL || process.env.NETLIFY_DB_URL
  || process.env.NETLIFY_DATABASE_URL || process.env.DATABASE_URL;

if (!hasDatabase) {
  console.error('\n[quasar] No database configured.');
  console.error('[quasar] Set QUASAR_DB_URL to your Postgres connection string.');
  console.error('[quasar] A free Neon database works and needs no card.\n');
  process.exit(1);
}

try {
  await migrate();
} catch (err) {
  console.error('[quasar] Could not prepare the database:', err.message);
  process.exit(1);
}

const server = createQuasarServer();
server.listen(PORT, HOST, () => {
  console.log(`[quasar] listening on http://${HOST}:${PORT}  (WebSockets enabled)`);
  console.log(`[quasar] file storage: ${dbStorage() ? 'Postgres' : 'Blobs if available, otherwise local disk'}`);
  if (!dbStorage()) {
    console.warn('[quasar] Set QUASAR_STORAGE=database on hosts without a persistent disk,');
    console.warn('[quasar] otherwise uploaded pictures disappear when the server restarts.');
  }
});

async function shutdown() {
  console.log('[quasar] shutting down');
  server.close();
  await closePool().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
