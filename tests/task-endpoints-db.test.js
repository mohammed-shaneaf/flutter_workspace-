// API entries of a task on the shared backend: js/shared-store.js and
// js/auth-client.js against every migration in a throwaway local Postgres,
// called as role anon the way the Data API does. Nothing hosted is touched.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pg = require('./support/local-postgres.js');
const C = require('../js/core.js');
const Auth = require('../js/auth-client.js');
const Shared = require('../js/shared-store.js');

const env = pg.available();
const skip = env.bin ? false : env.reason;
let db;

const ARGS = { p_data: 'jsonb' };
const literal = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

function fakeFetch(url, init) {
  const name = url.split('/rpc/')[1];
  assert.match(name, /^tw_[a-z_]+$/);
  const args = Object.entries(JSON.parse(init.body))
    .map(([k, v]) => `${k} => ${ARGS[k] ? literal(JSON.stringify(v)) + '::jsonb' : literal(v)}`).join(', ');
  return db.sqlAsync(`select public.${name}(${args})`, { role: 'anon' }).then((r) => {
    const message = (/ERROR: +(.*)/.exec(r.error) || [])[1] || '';
    const code = /violates|invalid input/.test(message) ? '23514' : 'P0001';
    return { ok: r.ok, status: r.ok ? 200 : 400, text: async () => (r.ok ? r.out : JSON.stringify({ code, message })) };
  });
}

const asOwner = (q) => {
  const r = db.sql(q);
  if (!r.ok) throw new Error(r.error);
  return r.out;
};
const client = Auth.createClient({ url: 'https://local-test.supabase.co', publishableKey: 'test', fetch: fakeFetch });

async function signIn(name, opts) {
  opts = opts || {};
  const m = JSON.parse(asOwner(`select json_build_object('id', member_id, 'code', code) from private.provision_member('${name}', ${!!opts.admin}, true)`));
  if (opts.manager) asOwner(`update private.members set is_manager = true where id = '${m.id}'`);
  const session = await client.login(m.code);
  const errors = [];
  const failures = [];
  let signedOut = false;
  const store = Shared.createSharedStore({
    call: client.call, token: session.token,
    onUpdate() {}, onError(err) { errors.push(err.kind); }, onSignedOut() { signedOut = true; }
  });
  await store.load();
  return { id: m.id, token: session.token, store, errors, failures, signedOut: () => signedOut };
}

/** Commits like app.js's task dialog (with onFail) and waits for the server. */
async function change(user, mutator) {
  user.errors.length = 0;
  user.failures.length = 0;
  user.store.commit(mutator, { onFail: (err, message) => user.failures.push({ kind: err.kind, message }) });
  const stored = await user.store.pending;
  await user.store.refresh();
  return stored;
}

const soon = () => C.addDays(C.toISODate(new Date()), 5);
const project = (id, name, primary, backup) => ({
  id, name, description: '', status: 'active', createdAt: new Date().toISOString(), primaryDeveloperId: primary, backupDeveloperId: backup
});
const task = (id, projectId, assigneeId, endpoints, extra) => Object.assign({
  id, projectId, assigneeId, title: 'Login feature', description: 'General description', status: 'todo', blocker: '', due: soon(),
  estimateMinutes: 240, endpoints, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
}, extra);
const reservation = (id, projectId, developerId, method, path, scope) => ({
  id, projectId, developerId, method, path, scope, status: 'active', createdAt: new Date().toISOString(), releasedAt: ''
});
const ep = (method, path, note, reservationId) => ({ method, path, note: note || '', reservationId: reservationId || null });
const get = (user, id) => C.byId(user.store.state.tasks, id);

test('task API entries on the shared backend', { skip }, async (t) => {
  db = pg.start();
  t.after(() => db.stop());
  const lead = await signIn('EP Lead', { admin: true });
  const a = await signIn('EP Dev A');
  const b = await signIn('EP Dev B');
  const c = await signIn('EP Dev C');
  const boss = await signIn('EP Manager', { manager: true });
  for (const u of [a, b, c, lead, boss]) await u.store.refresh();

  assert.equal(await change(a, (s) => {
    s.projects.push(project('prj-epalpha01', 'Shop', a.id, b.id), project('prj-epbeta001', 'Admin', b.id, a.id));
  }), true);
  assert.equal(await change(a, (s) => {
    s.reservations.push(reservation('res-epalpha01', 'prj-epalpha01', a.id, 'POST', '/Auth/Login', 'Submit credentials'));
  }), true);
  assert.equal(await change(b, (s) => {
    s.reservations.push(reservation('res-epbeta001', 'prj-epbeta001', b.id, 'GET', '/reports', 'Reports'));
  }), true);

  await t.test('the server says it stores task entries', () => {
    assert.equal(a.store.features.taskEndpoints, true);
  });

  await t.test('create with zero, one and several entries; another session sees them after reload', async () => {
    const three = [ep('POST', '/Auth/Login', 'Submit credentials', 'res-epalpha01'), ep('GET', '/profile', 'Load profile data'), ep('POST', '/auth/logout', 'End the session')];
    assert.equal(await change(a, (s) => {
      s.tasks.push(task('tsk-epnone001', 'prj-epalpha01', a.id, []),
        task('tsk-epone0001', 'prj-epalpha01', a.id, [ep('GET', '/cart')]),
        task('tsk-epmany001', 'prj-epalpha01', b.id, three));
    }), true);
    await c.store.refresh();
    assert.deepEqual(get(c, 'tsk-epnone001').endpoints, []);
    assert.deepEqual(get(c, 'tsk-epone0001').endpoints, [ep('GET', '/cart')]);
    assert.deepEqual(get(c, 'tsk-epmany001').endpoints, three, 'order, display case, notes and link come back');
    assert.equal(get(c, 'tsk-epmany001').description, 'General description');
  });

  await t.test('edit: removing one entry keeps the others; the assignee may edit', async () => {
    await b.store.refresh();
    assert.equal(await change(b, (s) => { const x = C.byId(s.tasks, 'tsk-epmany001'); x.endpoints.splice(1, 1); x.endpoints[1].note = 'Clear tokens'; }), true);
    await lead.store.refresh();
    assert.deepEqual(get(lead, 'tsk-epmany001').endpoints.map((e) => [e.path, e.note]), [['/Auth/Login', 'Submit credentials'], ['/auth/logout', 'Clear tokens']]);
  });

  await t.test('the same endpoint in different tasks is fine; twice in one task is refused', async () => {
    assert.equal(await change(c, (s) => { s.tasks.push(task('tsk-epother01', 'prj-epalpha01', c.id, [ep('POST', '/auth/login', 'Another task')])); }), true);
    assert.equal(await change(c, (s) => { C.byId(s.tasks, 'tsk-epother01').endpoints.push(ep('POST', '/AUTH/login/')); }), false);
    assert.deepEqual(c.failures.map((f) => f.kind), ['duplicate']);
    assert.equal(get(c, 'tsk-epother01').endpoints.length, 1);
  });

  await t.test('a refused entry leaves the whole task unchanged (one transaction) and reports to the dialog', async () => {
    await a.store.refresh();
    const before = JSON.stringify(get(a, 'tsk-epone0001'));
    const bad = [
      [ep('GET', '/reports', '', 'res-epbeta001'), 'another project\'s reservation'],
      [ep('GET', '/cart', '', 'res-epalpha01'), 'a reservation for another endpoint'],
      [ep('GET', '/a b'), 'space in path'],
      [ep('GET', '/a?b=1'), 'query string'],
      [ep('GET', '/a<script>'), 'characters outside the path rules'],
      [ep('HEAD', '/a'), 'unsupported method'],
      [ep('GET', '/a', 'x'.repeat(301)), 'note too long'],
      [ep('GET', '/' + 'a'.repeat(200)), 'path too long']
    ];
    for (const [entry, why] of bad) {
      assert.equal(await change(a, (s) => {
        const x = C.byId(s.tasks, 'tsk-epone0001');
        x.title = 'Changed title';
        x.endpoints = [ep('GET', '/kept'), entry];
      }), false, why);
      assert.equal(a.failures.length, 1, why);
      assert.equal(a.failures[0].kind, 'invalid', why);
      assert.ok(a.failures[0].message, 'the dialog gets a message to show');
      assert.deepEqual(a.errors, [], 'no general error toast when the dialog handles it');
      assert.equal(JSON.stringify(get(a, 'tsk-epone0001')), before, why);
    }
    const tooMany = Array.from({ length: 51 }, (_, i) => ep('GET', '/n/' + i));
    assert.equal(await change(a, (s) => { C.byId(s.tasks, 'tsk-epone0001').endpoints = tooMany; }), false);
    const fifty = tooMany.slice(0, 50);
    assert.equal(await change(a, (s) => { C.byId(s.tasks, 'tsk-epone0001').endpoints = fifty; }), true);
    assert.equal(get(a, 'tsk-epone0001').endpoints.length, 50);
    const raw = asOwner("select count(*) from private.task_endpoints where task_id = 'tsk-epone0001'");
    assert.equal(raw, '50');
  });

  await t.test('authorisation is the task\'s: others, managers and dead sessions are refused', async () => {
    await c.store.refresh();
    assert.equal(c.store.canEditTask(get(c, 'tsk-epmany001')), false);
    assert.equal(await change(c, (s) => { C.byId(s.tasks, 'tsk-epmany001').endpoints = []; }), false);
    assert.deepEqual(c.failures.map((f) => f.kind), ['forbidden']);
    await boss.store.refresh();
    assert.equal(await change(boss, (s) => { C.byId(s.tasks, 'tsk-epmany001').endpoints = []; }), false);
    assert.deepEqual(boss.failures.map((f) => f.kind), ['forbidden']);
    for (const token of [null, 'f'.repeat(64)]) {
      await assert.rejects(client.call('tw_save_task', { p_token: token, p_data: { id: 'tsk-epmany001', endpoints: [] } }), (e) => e.kind === 'not_authenticated');
      await assert.rejects(client.call('tw_workspace', { p_token: token }), (e) => e.kind === 'not_authenticated');
    }
    assert.equal(asOwner("select count(*) from private.task_endpoints where task_id = 'tsk-epmany001'"), '2');
    for (const role of ['anon', 'authenticated']) {
      assert.match(db.sql('select * from private.task_endpoints', { role }).error, /permission denied/);
      assert.match(db.sql("select private.replace_task_endpoints('x', 'y', '[]')", { role }).error, /permission denied/);
    }
  });

  await t.test('releasing a reservation leaves task entries and their link intact', async () => {
    assert.equal(await change(a, (s) => { C.byId(s.reservations, 'res-epalpha01').status = 'released'; }), true);
    await b.store.refresh();
    assert.deepEqual(get(b, 'tsk-epmany001').endpoints[0], ep('POST', '/Auth/Login', 'Submit credentials', 'res-epalpha01'));
    assert.deepEqual(C.activeReservationsFor(b.store.state, 'prj-epalpha01', get(b, 'tsk-epmany001').endpoints[0]), []);
  });

  await t.test('older clients: no entries sent means entries untouched; moving a task drops only links', async () => {
    await b.store.refresh();
    const rev = get(b, 'tsk-epmany001').rev;
    const base = { id: 'tsk-epmany001', projectId: 'prj-epalpha01', assigneeId: b.id, title: 'Login feature', description: '', status: 'in_progress', blocker: '', due: soon(), estimateMinutes: 240 };
    await client.call('tw_save_task', { p_token: b.token, p_data: Object.assign({ rev }, base) });
    await client.call('tw_save_task', { p_token: b.token, p_data: Object.assign({ rev: rev + 1, endpoints: null }, base) });
    await client.call('tw_save_task', { p_token: b.token, p_data: Object.assign({}, base, { rev: rev + 2, projectId: 'prj-epbeta001' }) });
    await b.store.refresh();
    assert.deepEqual(get(b, 'tsk-epmany001').endpoints, [ep('POST', '/Auth/Login', 'Submit credentials'), ep('POST', '/auth/logout', 'Clear tokens')]);
    assert.equal(get(b, 'tsk-epmany001').projectId, 'prj-epbeta001');
  });

  await t.test('a new client moving a task with a link into another project is refused as a whole', async () => {
    await c.store.refresh();
    assert.equal(await change(c, (s) => {
      const x = C.byId(s.tasks, 'tsk-epother01');
      x.endpoints = [ep('GET', '/reports', '', 'res-epbeta001')];
    }), false);
    assert.equal(get(c, 'tsk-epother01').projectId, 'prj-epalpha01');
    assert.equal(await change(c, (s) => {
      const x = C.byId(s.tasks, 'tsk-epother01');
      x.projectId = 'prj-epbeta001';
      x.endpoints = [ep('POST', '/auth/login', 'Another task'), ep('GET', '/reports', '', 'res-epbeta001')];
    }), true);
  });

  await t.test('deleting a task or project removes its entries, never a reservation', async () => {
    const resBefore = asOwner('select count(*) from private.reservations');
    assert.equal(await change(c, (s) => { s.tasks = s.tasks.filter((x) => x.id !== 'tsk-epother01'); }), true);
    assert.equal(asOwner("select count(*) from private.task_endpoints where task_id = 'tsk-epother01'"), '0');
    assert.equal(asOwner('select count(*) from private.reservations'), resBefore);
  });

  await t.test('path keys: task entries compare exactly like reservations (regression)', () => {
    const paths = ['/Auth/Login', '/auth//login/', '/users/{id}', '/users/:userId', '/USERS/{x}/posts/', '/', '/a/b/c', '/v1/:id/x'];
    for (const p of paths) {
      assert.equal(asOwner(`select private.endpoint_path_key(${literal(p)})`), C.normalizePath(p), p);
    }
    assert.equal(asOwner("select bool_and(path_key = private.endpoint_path_key(path)) from private.reservations"), 't');
  });

  await t.test('exact-duplicate reservations stay impossible under concurrent requests', async () => {
    const tries = Array.from({ length: 12 }, (_, i) => client.call('tw_reserve_endpoint', {
      p_token: a.token,
      p_data: reservation('res-race' + String(i).padStart(5, '0'), 'prj-epalpha01', a.id, 'PUT', '/orders/{id}', 'Race scope')
    }).then(() => 'ok', (e) => e.kind));
    const results = await Promise.all(tries);
    assert.equal(results.filter((r) => r === 'ok').length, 1, results.join(','));
    assert.ok(results.filter((r) => r !== 'ok').every((r) => r === 'duplicate'), results.join(','));
    // A different scope on the same endpoint is still allowed (existing rule).
    await client.call('tw_reserve_endpoint', { p_token: b.token, p_data: reservation('res-raceother1', 'prj-epalpha01', b.id, 'PUT', '/orders/:orderId', 'Other scope') });
  });
});
