#!/usr/bin/env node
// Hosted smoke test for the member-code login, against the DEVELOPMENT
// project only (team-workspace-dev, puxzezsefkbhbyjecbfm). Run it only after
// the migration has been applied there.
//
//   TW_SUPABASE_URL=https://puxzezsefkbhbyjecbfm.supabase.co \
//   TW_SUPABASE_PUBLISHABLE_KEY=sb_publishable_... \
//   TW_SUPABASE_DB_URL='postgresql://...' \
//   node scripts/auth-smoke-hosted.mjs --confirm-dev
//
// * Calls the API exactly like a browser: publishable key, role anon.
// * Uses the database connection (an administrator credential, from the
//   environment only) to create temporary members, and finally deletes ONLY
//   the members this run created.
// * Never prints codes, tokens or keys.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const DEV_REF = 'puxzezsefkbhbyjecbfm';

/** Returns why these settings must not be used, or '' when they point at the dev project. */
export function targetError({ url, key, dbUrl }) {
  if (!url || !key || !dbUrl) return 'set TW_SUPABASE_URL, TW_SUPABASE_PUBLISHABLE_KEY and TW_SUPABASE_DB_URL.';
  if (url !== `https://${DEV_REF}.supabase.co`) return 'TW_SUPABASE_URL is not the development project.';
  let db;
  try { db = new URL(dbUrl); } catch (e) { return 'TW_SUPABASE_DB_URL is not a valid connection URL.'; }
  if (!/^postgres(ql)?:$/.test(db.protocol)) return 'TW_SUPABASE_DB_URL is not a Postgres URL.';
  const user = decodeURIComponent(db.username);
  const direct = db.hostname === `db.${DEV_REF}.supabase.co`;
  const pooled = db.hostname.endsWith('.pooler.supabase.com') && user === `postgres.${DEV_REF}`;
  if (!direct && !pooled) return 'TW_SUPABASE_DB_URL does not point at the development project.';
  if (db.search) return 'remove the query string from TW_SUPABASE_DB_URL (it could redirect the connection).';
  let role = '';
  try { role = JSON.parse(Buffer.from(key.split('.')[1] || '', 'base64').toString()).role; } catch (e) { /* not a JWT */ }
  if (/^sb_secret_/.test(key) || role === 'service_role') return 'TW_SUPABASE_PUBLISHABLE_KEY is a secret/service key. Use the publishable key.';
  return '';
}

/**
 * The checks. `sql(query)` runs as database owner, `rpc(name, args)` and
 * `rest(path)` call the API as a browser would.
 */
export async function runSmoke({ sql, rpc, rest, log = console.log }) {
  const results = [];
  const check = (name, ok) => { results.push(!!ok); log((ok ? 'PASS ' : 'FAIL ') + name); };
  const run = crypto.randomBytes(12).toString('hex');
  const names = [`Smoke A ${run}`, `Smoke B ${run}`, `Smoke Admin ${run}`];
  const ids = [];
  const provision = (name, admin) => {
    const m = JSON.parse(sql(`select json_build_object('id', member_id, 'code', code) from private.provision_member('${name}', ${admin}, true)`));
    ids.push(m.id);
    return m;
  };
  const wrong = () => Array.from({ length: 16 }, () => crypto.randomInt(10)).join('');
  const rejected = async (token) => {
    const r = await rpc('tw_session', { p_token: token });
    return r.status >= 400 && /not_authenticated/.test(JSON.stringify(r.body));
  };

  try {
    const a = provision(names[0], false);
    const b = provision(names[1], false);
    const admin = provision(names[2], true);

    const la = await rpc('tw_login', { p_code: a.code });
    const lb = await rpc('tw_login', { p_code: b.code });
    check('member A signs in with own code', la.status === 200 && la.body.ok === true && la.body.member.id === a.id);
    check('member B signs in with own code', lb.status === 200 && lb.body.ok === true && lb.body.member.id === b.id);
    const ta = la.body.session_token;
    const tb = lb.body.session_token;

    const w = await rpc('tw_login', { p_code: wrong() });
    check('wrong code rejected with generic error', w.body && w.body.ok === false && w.body.error === 'invalid_credentials');

    const unauth = await rpc('tw_members', { p_token: null });
    check('tw_members without a session is refused', unauth.status >= 400 && /not_authenticated/.test(JSON.stringify(unauth.body)));
    for (const p of ['members', 'member_sessions', 'member_devices', 'rpc/require_session']) {
      const s = await rest(p);
      check(`no direct API access to ${p} (HTTP ${s})`, s >= 400);
    }
    const list = await rpc('tw_members', { p_token: ta });
    check('a valid session can read member data, without hashes', list.status === 200 && Array.isArray(list.body) && !JSON.stringify(list.body).includes('$2a$'));
    const notAdmin = await rpc('tw_admin_replace_code', { p_token: ta, p_member_id: b.id });
    check('a non-admin cannot replace codes', notAdmin.status >= 400);

    const out = await rpc('tw_login', { p_code: a.code });
    await rpc('tw_logout', { p_token: out.body.session_token });
    check('logout ends that session', await rejected(out.body.session_token));

    const exp = await rpc('tw_login', { p_code: a.code });
    if (!/^[0-9a-f]{64}$/.test(exp.body.session_token || '')) throw new Error('no session to expire');
    sql(`update private.member_sessions set expires_at = now() - interval '1 second' where token_hash = sha256(decode('${exp.body.session_token}', 'hex'))`);
    check('an expired session is rejected', await rejected(exp.body.session_token));

    const ladm = await rpc('tw_login', { p_code: admin.code });
    const rep = await rpc('tw_admin_replace_code', { p_token: ladm.body.session_token, p_member_id: b.id });
    check('admin replaced B\'s code', rep.status === 200 && /^[0-9]{16}$/.test(rep.body.code));
    check('replaced code no longer works', (await rpc('tw_login', { p_code: b.code })).body.error === 'invalid_credentials');
    check('B\'s old session is rejected', await rejected(tb));
    check('new code works', (await rpc('tw_login', { p_code: rep.body.code })).body.ok === true);

    const dis = await rpc('tw_admin_disable_member', { p_token: ladm.body.session_token, p_member_id: a.id });
    check('admin disabled A', dis.status === 200);
    check('disabled code no longer works', (await rpc('tw_login', { p_code: a.code })).body.error === 'invalid_credentials');
    check('A\'s session is rejected', await rejected(ta));
  } catch (e) {
    // Error text could contain SQL or response data, so only its type is shown.
    check('smoke test stopped early (' + ((e && e.name) || 'error') + ')', false);
  } finally {
    // Only this run's members: by id, and by this run's random names in case
    // a member was created but its id never arrived.
    const list = (values) => values.map((v) => `'${v}'`).join(', ');
    const where = `is_test and (display_name in (${list(names)})` +
      (ids.length ? ` or id in (${list(ids.filter((id) => /^[0-9a-f-]{36}$/.test(id)))}))` : ')');
    try {
      const n = sql(`with d as (delete from private.members where ${where} returning 1) select count(*) from d`);
      log(`cleanup: removed ${n} temporary member(s) created by this run`);
    } catch (e) {
      check(`cleanup failed: delete the members whose names end in ${run}`, false);
    }
  }
  const failed = results.filter((r) => !r).length;
  log(`\n${results.length - failed}/${results.length} hosted checks passed`);
  return { passed: results.length - failed, failed };
}

async function main() {
  const { TW_SUPABASE_URL: url, TW_SUPABASE_PUBLISHABLE_KEY: key, TW_SUPABASE_DB_URL: dbUrl } = process.env;
  const fail = (msg) => { console.error('ABORT: ' + msg); process.exit(2); };
  if (!process.argv.includes('--confirm-dev')) fail('pass --confirm-dev to run against the development project.');
  const problem = targetError({ url, key, dbUrl });
  if (problem) fail(problem);

  // Pass the connection details through PG* variables, never on the command line.
  const u = new URL(dbUrl);
  const pgEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PG')));
  Object.assign(pgEnv, {
    PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1) || 'postgres', PGSSLMODE: 'require'
  });
  const sql = (q) => execFileSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', q],
    { env: pgEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const rpc = async (name, args) => {
    const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(args)
    });
    const text = await res.text();
    let body = text;
    try { body = JSON.parse(text); } catch (e) { /* keep text */ }
    return { status: res.status, body };
  };
  const rest = async (path) => (await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key } })).status;

  const { failed } = await runSmoke({ sql, rpc, rest });
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
