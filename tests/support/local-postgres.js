// Starts a throwaway local Postgres cluster for database tests, applies the
// Supabase shim and every migration in supabase/migrations, and exposes a
// small psql-based query helper. Nothing here touches a hosted project.
'use strict';

const { execFile, execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations');

function findBinDir() {
  const candidates = [];
  if (process.env.PG_BIN) candidates.push(process.env.PG_BIN);
  const which = spawnSync('sh', ['-c', 'command -v initdb'], { encoding: 'utf8' });
  if (which.status === 0 && which.stdout.trim()) candidates.push(path.dirname(which.stdout.trim()));
  candidates.push('/opt/homebrew/opt/postgresql@17/bin', '/opt/homebrew/opt/postgresql@16/bin', '/usr/local/opt/postgresql@16/bin');
  try {
    fs.readdirSync('/usr/lib/postgresql').sort().reverse().forEach((v) => candidates.push(`/usr/lib/postgresql/${v}/bin`));
  } catch (e) { /* not Debian-like */ }
  return candidates.find((d) => ['initdb', 'pg_ctl', 'psql'].every((b) => fs.existsSync(path.join(d, b)))) || null;
}

/** Returns null (with a reason) when Postgres server binaries are not installed. */
function available() {
  const bin = findBinDir();
  return bin ? { bin } : { bin: null, reason: 'Postgres server binaries (initdb, pg_ctl, psql) not found; set PG_BIN to run database tests.' };
}

function start() {
  const { bin } = available();
  if (!bin) throw new Error('Postgres binaries not found');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twpg-'));
  const data = path.join(dir, 'data');
  const port = String(50000 + Math.floor(Math.random() * 10000));
  const run = (cmd, args, opts) => execFileSync(path.join(bin, cmd), args, Object.assign({ stdio: 'pipe', encoding: 'utf8' }, opts));

  run('initdb', ['-D', data, '-U', 'tw_bootstrap', '-A', 'trust', '-E', 'UTF8', '--locale=C', '--no-sync']);
  run('pg_ctl', ['-D', data, '-l', path.join(dir, 'server.log'), '-w', '-o',
    `-k ${dir} -p ${port} -c listen_addresses='' -c fsync=off -c synchronous_commit=off`, 'start']);

  const base = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', dir, '-p', port];
  const psql = (user, db, args, env) => run('psql', base.concat(['-U', user, '-d', db], args), { env: Object.assign({}, process.env, { PGOPTIONS: '' }, env) });

  psql('tw_bootstrap', 'postgres', ['-c', 'create database tw']);
  psql('tw_bootstrap', 'tw', ['-f', path.join(__dirname, 'supabase-shim.sql')]);
  fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort().forEach((f) => {
    psql('postgres', 'tw', ['-f', path.join(MIGRATIONS, f)]);
  });

  /** request.headers the way PostgREST sets them: `ip` is X-Forwarded-For,
      `headers` adds or overrides any other (lower-case) header. */
  function headerOpts(opts) {
    var headers = Object.assign({}, opts.ip ? { 'x-forwarded-for': opts.ip } : {}, opts.headers || {});
    if (!Object.keys(headers).length) return [];
    // PGOPTIONS splits on spaces; escape them as libpq expects.
    return ['-c request.headers=' + JSON.stringify(headers).replace(/\\/g, '\\\\').replace(/ /g, '\\ ')];
  }

  /**
   * Runs SQL in a new connection. `role` switches to a Data API role
   * (anon / authenticated); `ip` sets the X-Forwarded-For request header the
   * way PostgREST exposes it. Returns { ok, out, error }.
   */
  function sql(query, opts) {
    opts = opts || {};
    const pgopts = [];
    if (opts.role) pgopts.push('-c role=' + opts.role);
    pgopts.push.apply(pgopts, headerOpts(opts));
    try {
      const out = psql('postgres', 'tw', ['-c', query], { PGOPTIONS: pgopts.join(' ') });
      return { ok: true, out: out.trim(), error: '' };
    } catch (e) {
      return { ok: false, out: '', error: String(e.stderr || e.message) };
    }
  }

  /** Same as sql(), but non-blocking, so tests can run connections in parallel. */
  function sqlAsync(query, opts) {
    opts = opts || {};
    const pgopts = [];
    if (opts.role) pgopts.push('-c role=' + opts.role);
    pgopts.push.apply(pgopts, headerOpts(opts));
    return new Promise((resolve) => {
      execFile(path.join(bin, 'psql'), base.concat(['-U', 'postgres', '-d', 'tw', '-c', query]),
        { encoding: 'utf8', env: Object.assign({}, process.env, { PGOPTIONS: pgopts.join(' ') }) },
        (err, stdout, stderr) => resolve(err ? { ok: false, out: '', error: String(stderr || err.message) } : { ok: true, out: stdout.trim(), error: '' }));
    });
  }

  function stop() {
    try { run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']); } catch (e) { /* already stopped */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { sql, sqlAsync, stop };
}

module.exports = { available, start };
