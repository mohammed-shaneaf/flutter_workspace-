// Tests for scripts/auth-smoke-hosted.mjs. The whole smoke flow runs against
// the throwaway local Postgres, with a stand-in for the HTTP layer.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const pg = require('./support/local-postgres.js');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'scripts', 'auth-smoke-hosted.mjs')).href);
const env = pg.available();

test('the smoke script only accepts the development project', async () => {
  const { targetError, DEV_REF } = await load();
  const good = { url: `https://${DEV_REF}.supabase.co`, key: 'sb_publishable_x', dbUrl: `postgresql://postgres:pw@db.${DEV_REF}.supabase.co:5432/postgres` };
  assert.equal(targetError(good), '');
  assert.equal(targetError({ ...good, dbUrl: `postgresql://postgres.${DEV_REF}:pw@aws-0-eu-north-1.pooler.supabase.com:5432/postgres` }), '');
  [
    { url: 'https://otherproject.supabase.co' },
    { dbUrl: 'postgresql://postgres:pw@db.otherproject.supabase.co:5432/postgres' },
    { dbUrl: `postgresql://postgres:${DEV_REF}@db.otherproject.supabase.co:5432/postgres` },
    { dbUrl: `postgresql://postgres.otherproject:pw@aws-0-eu-north-1.pooler.supabase.com:5432/postgres` },
    { dbUrl: `postgresql://postgres:pw@db.${DEV_REF}.supabase.co.evil.example:5432/postgres` },
    { dbUrl: `postgresql://postgres:pw@db.${DEV_REF}.supabase.co/postgres?host=db.otherproject.supabase.co` },
    { key: 'sb_secret_x' },
    { key: 'a.' + Buffer.from('{"role":"service_role"}').toString('base64') + '.c' },
    { dbUrl: '' }
  ].forEach((change) => assert.notEqual(targetError({ ...good, ...change }), '', JSON.stringify(change)));
});

test('the smoke run deletes only the members it created', { skip: env.bin ? false : env.reason }, async (t) => {
  const { runSmoke } = await load();
  const db = pg.start();
  t.after(() => db.stop());
  const sql = (q) => { const r = db.sql(q); if (!r.ok) throw new Error('sql failed'); return r.out; };
  const rpc = async (name, args) => {
    const params = Object.entries(args).map(([k, v]) => `${k} => ${v === null ? 'null' : `'${v}'`}`).join(', ');
    const r = db.sql(`select public.${name}(${params})`, { role: 'anon' });
    return r.ok ? { status: 200, body: JSON.parse(r.out) } : { status: 403, body: { message: r.error } };
  };
  const rest = async () => 404;

  // Unrelated members that must survive, including ones flagged as test.
  sql(`select private.provision_member('Unrelated Test Member', false, true)`);
  sql(`select private.provision_member('Smoke A leftover from another run', false, true)`);
  sql(`select private.provision_member('Real Person', true, false)`);
  const snapshot = () => sql(`select string_agg(display_name || '|' || code_hash, ',' order by display_name) from private.members`);
  const before = snapshot();

  const lines = [];
  const result = await runSmoke({ sql, rpc, rest, log: (l) => lines.push(l) });
  assert.equal(result.failed, 0, lines.join('\n'));
  assert.equal(snapshot(), before, 'other members, test or real, are untouched');
  assert.ok(lines.includes('cleanup: removed 3 temporary member(s) created by this run'));
  assert.equal(/[0-9]{16}|[0-9a-f]{64}/.test(lines.join('\n')), false, 'no codes or tokens in the output');

  // A run that dies half way still cleans up only its own members.
  const broken = await runSmoke({ sql, rest, rpc: async () => { throw new Error('network down'); }, log: () => {} });
  assert.ok(broken.failed > 0);
  assert.equal(snapshot(), before);
});
