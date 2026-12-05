import { migrate, closePool } from '../lib/db.mjs';

if (!process.env.DATABASE_URL && !process.env.NETLIFY_DB_URL) {
  process.env.DATABASE_URL = 'postgres://quasar:quasar@127.0.0.1:5432/quasar';
}

try {
  await migrate();
} finally {
  await closePool().catch(() => {});
}
