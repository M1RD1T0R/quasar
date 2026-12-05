/**
 * Local development: the exact same server Netlify runs, plus a static file
 * handler and automatic migrations.
 *
 *   DATABASE_URL=postgres://quasar:quasar@127.0.0.1:5432/quasar npm run dev
 */
import { migrate, closePool } from '../lib/db.mjs';
import { createQuasarServer } from '../lib/node-server.mjs';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

if (!process.env.DATABASE_URL && !process.env.NETLIFY_DB_URL) {
  process.env.DATABASE_URL = 'postgres://quasar:quasar@127.0.0.1:5432/quasar';
}

try {
  await migrate();
} catch (err) {
  console.error('\n[quasar] Could not reach Postgres.');
  console.error('[quasar] ' + err.message);
  console.error('[quasar] Start a local database, or point DATABASE_URL at any Postgres.\n');
  process.exit(1);
}

const server = createQuasarServer();
server.listen(PORT, HOST, () => {
  console.log(`[quasar] listening on http://${HOST}:${PORT}  (WebSockets enabled)`);
});

async function shutdown() {
  console.log('[quasar] shutting down');
  server.close();
  await closePool().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
