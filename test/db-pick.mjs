/**
 * Which database the app picks. This matters when a site is moved to a new
 * Netlify project: Netlify auto-provisions an EMPTY database there, so without
 * an explicit override the move silently loses every account and message.
 *
 *   npm run test:db
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DB = path.join(HERE, '..', 'lib', 'db.mjs');

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('  \u2713', n); } else { fails.push(n); console.log('  \u2717', n, x); } };

function sourcesFor(env) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const m = await import(${JSON.stringify(DB)});
    console.log(JSON.stringify((await m.dbHealth()).sources));
  `], {
    env: {
      ...process.env,
      QUASAR_DB_URL: env.QUASAR_DB_URL || '',
      NETLIFY_DB_URL: env.NETLIFY_DB_URL || '',
      NETLIFY_DATABASE_URL: env.NETLIFY_DATABASE_URL || '',
      DATABASE_URL: env.DATABASE_URL || '',
    },
    encoding: 'utf8',
  });
  try { return JSON.parse((r.stdout || '').trim().split('\n').pop()); }
  catch { return { error: (r.stderr || r.stdout || '').slice(0, 200) }; }
}

console.log('\n── choosing the database ──');
const all = { QUASAR_DB_URL: 'postgres://chosen/db', NETLIFY_DB_URL: 'postgres://auto/db', DATABASE_URL: 'postgres://leftover/db' };
const s1 = sourcesFor(all);
ok('health reports all three sources', s1.QUASAR_DB_URL === true && s1.NETLIFY_DB_URL === true && s1.DATABASE_URL === true, JSON.stringify(s1));
ok('no credentials in health', !JSON.stringify(s1).includes('postgres://'), JSON.stringify(s1));

// The override must win, otherwise a moved site lands on an empty database.
const pick = spawnSync(process.execPath, ['--input-type=module', '-e', `
  const m = await import(${JSON.stringify(DB)});
  await m.ensureSchema().catch(() => {});
  console.log(JSON.stringify((await m.dbHealth()).sources));
`], { env: { ...process.env, ...all }, encoding: 'utf8' });
ok('override is read before the auto-provisioned one', /"QUASAR_DB_URL":true/.test(pick.stdout || ''), (pick.stdout || pick.stderr || '').slice(0, 160));

const s2 = sourcesFor({ NETLIFY_DB_URL: 'postgres://auto/db', DATABASE_URL: 'postgres://leftover/db' });
ok('without the override, Netlify still wins', s2.NETLIFY_DB_URL === true && s2.QUASAR_DB_URL === false, JSON.stringify(s2));
ok('a leftover DATABASE_URL does not hijack a live site', s2.DATABASE_URL === true && s2.NETLIFY_DB_URL === true);

const s3 = sourcesFor({ DATABASE_URL: 'postgres://leftover/db' });
ok('local development still uses DATABASE_URL', s3.DATABASE_URL === true && s3.NETLIFY_DB_URL === false, JSON.stringify(s3));

console.log('\n── migrations survive the Netlify bundle ──');
const ROOT = path.join(HERE, '..');
const repoDir = path.join(ROOT, 'netlify', 'database', 'migrations');
const bundledDir = path.join(ROOT, 'lib', 'migrations');
ok('the runtime copy exists', fs.existsSync(bundledDir));
const repoFiles = fs.readdirSync(repoDir).filter(f => f.endsWith('.sql')).sort();
const bundledFiles = fs.existsSync(bundledDir) ? fs.readdirSync(bundledDir).filter(f => f.endsWith('.sql')).sort() : [];
ok('same migration files', JSON.stringify(repoFiles) === JSON.stringify(bundledFiles), bundledFiles.join(','));
ok('every migration ships', bundledFiles.length >= 7, String(bundledFiles.length));
ok('contents identical', repoFiles.every(f =>
  fs.readFileSync(path.join(repoDir, f), 'utf8') === fs.readFileSync(path.join(bundledDir, f), 'utf8')));

ok('the SQL is embedded in a JS module', fs.existsSync(path.join(ROOT, 'lib', 'schema-sql.mjs')));
const embedded = fs.readFileSync(path.join(ROOT, 'lib', 'schema-sql.mjs'), 'utf8');
ok('all six migrations are embedded', repoFiles.every(f => embedded.includes(JSON.stringify(f.replace(/\.sql$/, '')))));
ok('the embedded SQL matches the files', repoFiles.every(f => {
  const sql = fs.readFileSync(path.join(repoDir, f), 'utf8');
  return embedded.includes(JSON.stringify(sql));
}));

// Simulate the deployed layout: Netlify flattens the server and ships NO .sql
// files at all — neither the repo folder nor a copied one. Only imports survive.
const sim = fs.mkdtempSync(path.join(os.tmpdir(), 'quasar-runtime-'));
fs.mkdirSync(path.join(sim, 'lib'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'lib', 'db.mjs'), path.join(sim, 'lib', 'db.mjs'));
fs.copyFileSync(path.join(ROOT, 'lib', 'schema-sql.mjs'), path.join(sim, 'lib', 'schema-sql.mjs'));
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(sim, 'node_modules'), 'dir');
const simRun = spawnSync(process.execPath, ['--input-type=module', '-e', `
  const m = await import(${JSON.stringify(path.join(sim, 'lib', 'db.mjs'))});
  console.log('DIR=' + m.MIGRATIONS_DIR);
  const r = await m.ensureSchema();
  console.log('SCHEMA=' + JSON.stringify(r));
  const p = await m.getPool();
  const t = await p.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name IN ('users','rooms','messages','site_bans','push_subscriptions')");
  console.log('TABLES=' + t.rows[0].n);
  await m.closePool();
`], { env: { ...process.env, QUASAR_DB_URL: 'postgres://quasar:quasar@127.0.0.1:5432/quasar_test', NETLIFY_DB_URL: '', NETLIFY_DATABASE_URL: '', DATABASE_URL: '' }, encoding: 'utf8', timeout: 120000 });
const out = (simRun.stdout || '') + (simRun.stderr || '');
ok('no migration files in the simulated runtime', !fs.existsSync(path.join(sim, 'lib', 'migrations')));
ok('builds the schema from the embedded SQL', /SCHEMA=\{"ok":true/.test(out), out.slice(0, 300));
ok('and the tables really exist afterwards', /TABLES=5/.test(out), out.slice(0, 400));
fs.rmSync(sim, { recursive: true, force: true });

console.log(`\n${fails.length ? '\u274c' : '\u2705'}  ${pass} passed, ${fails.length} failed`);
if (fails.length) { console.log('failed: ' + fails.join(', ')); process.exit(1); }
process.exit(0);
