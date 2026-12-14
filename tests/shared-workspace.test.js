// The shared workspace end to end: js/shared-store.js and js/auth-client.js
// talking to the real migrations in a throwaway local Postgres, as role anon.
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

/** Stands in for the Data API: runs the call as anon and shapes errors like PostgREST. */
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
  let signedOut = false;
  const store = Shared.createSharedStore({
    call: client.call, token: session.token,
    onUpdate() {}, onError(err) { errors.push(err.kind); }, onSignedOut() { signedOut = true; }
  });
  await store.load();
  return { id: m.id, token: session.token, store, errors, signedOut: () => signedOut };
}

/** Applies a change the way app.js does and waits for the server's answer. */
async function change(user, mutator) {
  user.store.pending = null;
  user.errors.length = 0;
  user.store.commit(mutator);
  const stored = user.store.pending ? await user.store.pending : true;
  await user.store.refresh();
  return stored;
}

const soon = () => C.addDays(C.toISODate(new Date()), 5);
const project = (id, name, primary, backup) => ({
  id, name, description: '', status: 'active', createdAt: new Date().toISOString(), primaryDeveloperId: primary, backupDeveloperId: backup
});
const task = (id, projectId, assigneeId, extra) => Object.assign({
  id, projectId, assigneeId, title: 'Build screen', description: '', status: 'todo', blocker: '', due: soon(),
  estimateMinutes: 90, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
}, extra);
const reservation = (id, projectId, developerId, path, scope) => ({
  id, projectId, developerId, method: 'GET', path, scope, status: 'active', createdAt: new Date().toISOString(), releasedAt: ''
});
const find = (user, list, id) => user.store.state[list].find((x) => x.id === id);

test('shared workspace (client store against local Postgres)', { skip }, async (t) => {
  db = pg.start();
  t.after(() => db.stop());
  const lead = await signIn('Test Lead', { admin: true });
  const a = await signIn('Test Dev A');
  const b = await signIn('Test Dev B');
  const c = await signIn('Test Dev C');
  const boss = await signIn('Test Manager', { manager: true });
  for (const u of [a, b, c, lead]) await u.store.refresh();

  await t.test('profiles and availability: your own only, seen by everyone', async () => {
    assert.equal(a.store.state.developers.length, 4, 'the manager has no developer card');
    assert.equal(find(a, 'developers', a.id).availability, 'away');
    assert.equal(await change(a, (s) => {
      const d = C.byId(s.developers, a.id);
      d.availability = 'focused';
      d.telegram = 'dev_alpha';
    }), true);
    await b.store.refresh();
    assert.equal(find(b, 'developers', a.id).availability, 'focused');
    assert.ok(Date.parse(find(b, 'developers', a.id).availabilityUpdatedAt));
    assert.equal(await change(b, (s) => { C.byId(s.developers, a.id).availability = 'leave'; }), false);
    assert.deepEqual(b.errors, ['forbidden']);
    assert.equal(find(b, 'developers', a.id).availability, 'focused', 'the refused change is rolled back');
    // Even a lead cannot set someone else's availability.
    await lead.store.refresh();
    assert.equal(await change(lead, (s) => { C.byId(s.developers, a.id).availability = 'leave'; }), false);
  });

  await t.test('projects: members edit, others and managers cannot', async () => {
    assert.equal(await change(a, (s) => { s.projects.push(project('prj-alpha00001', 'Booking', a.id, b.id)); }), true);
    await c.store.refresh();
    assert.equal(find(c, 'projects', 'prj-alpha00001').createdBy, a.id);
    assert.equal(c.store.canEditProject(find(c, 'projects', 'prj-alpha00001')), false);
    assert.equal(await change(c, (s) => { s.projects[0].name = 'Hijacked'; }), false);
    assert.deepEqual(c.errors, ['forbidden']);
    await b.store.refresh();
    assert.equal(await change(b, (s) => { s.projects[0].description = 'by the backup'; }), true);
    assert.equal(await change(b, (s) => { s.projects[0].status = 'archived'; }), false, 'only the creator or lead archives');
    assert.equal(await change(c, (s) => { s.projects.push(project('prj-alpha00002', 'booking', c.id, a.id)); }), false);
    assert.deepEqual(c.errors, ['duplicate']);
    await boss.store.refresh();
    assert.equal(boss.store.state.projects.length, 1, 'a manager can read');
    assert.equal(await change(boss, (s) => { s.projects.push(project('prj-boss000001', 'Manager project', a.id, b.id)); }), false);
    assert.deepEqual(boss.errors, ['forbidden']);
  });

  await t.test('two people editing from the same version: the second is refused, not merged over', async () => {
    await a.store.refresh();
    await b.store.refresh();
    assert.equal(await change(a, (s) => { s.projects[0].description = 'first'; }), true);
    assert.equal(await change(b, (s) => { s.projects[0].description = 'second'; }), false);
    assert.deepEqual(b.errors, ['conflict']);
    assert.equal(find(b, 'projects', 'prj-alpha00001').description, 'first');
    // Quick consecutive edits by one person do not conflict with themselves.
    a.store.commit((s) => { s.projects[0].description = 'one'; });
    a.store.commit((s) => { s.projects[0].description = 'two'; });
    assert.equal(await a.store.pending, true);
  });

  await t.test('tasks: assign anyone; assignee and creator edit; others cannot', async () => {
    await a.store.refresh();
    assert.equal(await change(a, (s) => { s.tasks.push(task('tsk-alpha00001', 'prj-alpha00001', b.id)); }), true);
    await b.store.refresh();
    assert.equal(await change(b, (s) => { s.tasks[0] = C.withStatus(s.tasks[0], 'blocked', 'Waiting for the API', new Date()); }), true);
    await c.store.refresh();
    assert.equal(find(c, 'tasks', 'tsk-alpha00001').blocker, 'Waiting for the API');
    assert.equal(await change(c, (s) => { s.tasks[0] = C.withStatus(s.tasks[0], 'done', '', new Date()); }), false);
    assert.equal(await change(c, (s) => { s.tasks = []; }), false);
    assert.equal(await change(b, (s) => { s.tasks = []; }), false, 'the assignee cannot delete');
    assert.equal(await change(c, (s) => { s.tasks.push(task('tsk-alpha00002', 'prj-alpha00001', boss.id)); }), false);
    assert.deepEqual(c.errors, ['invalid'], 'no tasks for a manager');
    assert.equal(await change(c, (s) => { s.tasks.push(task('tsk-alpha00003', 'prj-alpha00001', c.id, { estimateMinutes: 7 })); }), false);
    assert.equal(c.store.state.tasks.length, 1);
    const counts = C.computeStats(c.store.state, new Date());
    assert.deepEqual([counts.openTasks, counts.blockedTasks, counts.activeProjects, counts.teamSize], [1, 1, 1, 4]);
  });

  await t.test('reservations: in your own name, no duplicate scope, release your own', async () => {
    await a.store.refresh();
    assert.equal(await change(a, (s) => { s.reservations.push(reservation('res-alpha00001', 'prj-alpha00001', a.id, '/api/orders/{id}', 'Add paging')); }), true);
    await b.store.refresh();
    assert.equal(await change(b, (s) => { s.reservations.push(reservation('res-alpha00002', 'prj-alpha00001', b.id, '/API//orders/:orderId/', 'add  paging.')); }), false);
    assert.deepEqual(b.errors, ['duplicate']);
    assert.equal(await change(b, (s) => { s.reservations.push(reservation('res-alpha00003', 'prj-alpha00001', a.id, '/api/users', 'In someone else\'s name')); }), false);
    assert.deepEqual(b.errors, ['forbidden']);
    assert.equal(await change(b, (s) => { s.reservations[0].status = 'released'; }), false);
    assert.equal(await change(a, (s) => { s.reservations[0].status = 'released'; }), true);
    assert.ok(a.store.state.reservations[0].releasedAt);
  });

  await t.test('deleting a project does not silently remove other people\'s work', async () => {
    await a.store.refresh();
    const drop = (s) => { s.projects = []; s.tasks = []; s.reservations = []; };
    assert.equal(await change(a, drop), false);
    assert.deepEqual(a.errors, ['has_others_work']);
    assert.equal(a.store.state.tasks.length, 1);
    await lead.store.refresh();
    assert.equal(await change(lead, drop), true);
    assert.equal(asOwner('select (select count(*) from private.tasks) + (select count(*) from private.reservations)'), '0');
  });

  await t.test('no endpoint answers without a live session', async () => {
    const calls = [['tw_workspace', {}], ['tw_update_profile', { p_data: {} }], ['tw_save_project', { p_data: {} }],
      ['tw_delete_project', { p_id: 'x' }], ['tw_save_task', { p_data: {} }], ['tw_delete_task', { p_id: 'x' }],
      ['tw_reserve_endpoint', { p_data: {} }], ['tw_release_reservation', { p_id: 'x' }]];
    await client.logout(c.token);
    for (const [name, args] of calls) {
      for (const token of [null, 'f'.repeat(64), c.token]) {
        await assert.rejects(client.call(name, Object.assign({ p_token: token }, args)), (e) => e.kind === 'not_authenticated', name);
      }
    }
    await c.store.refresh();
    assert.equal(c.signedOut(), true);
    asOwner(`select private.disable_member('${b.id}')`);
    assert.equal(await change(b, (s) => { s.projects.push(project('prj-beta000001', 'After disable', a.id, lead.id)); }), false);
    assert.equal(b.signedOut(), true);
  });

  await t.test('the data tables stay closed to the API roles', () => {
    for (const table of ['member_profiles', 'projects', 'tasks', 'reservations']) {
      for (const role of ['anon', 'authenticated']) assert.match(db.sql(`select * from private.${table}`, { role }).error, /permission denied/);
    }
  });
});
