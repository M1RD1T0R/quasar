import { createQuasarServer } from '../../lib/node-server.mjs';
import { ensureSchema } from '../../lib/db.mjs';

/**
 * Netlify Server entry point — exactly one file in netlify/server/.
 *
 * Exporting an http.Server (rather than a bare request handler) is what lets
 * Netlify keep WebSocket upgrades alive. Do NOT call .listen() here: Netlify
 * binds the port itself.
 *
 * Migrations run first so the app works both with Netlify Database (which also
 * applies them at deploy time — these are idempotent no-ops then) and with an
 * external Postgres supplied through DATABASE_URL, which has no deploy hook.
 * ensureSchema never throws, so a missing database still lets the server boot
 * and report the problem at /api/health.
 */
let schema = await ensureSchema();
if (!schema.ok) {
  // A suspended external database often needs a second go once it is awake.
  await new Promise(r => setTimeout(r, 3000));
  schema = await ensureSchema();
}
if (schema.ok) {
  console.log(schema.applied
    ? `[quasar] applied ${schema.applied} migration(s) at startup`
    : '[quasar] database schema already up to date');
} else {
  console.warn('[quasar] database not ready:', schema.reason);
  console.warn('[quasar] the site will start, but signup and login will fail until a database is connected.');
}

export default createQuasarServer();
