// Tests for project roles (primary/backup developer), task estimates, and
// loading data saved before these fields existed. Run: node --test tests/*.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');

const NOW = new Date(2026, 11, 12, 10, 0, 0);
const seed = () => C.createSeed(NOW);
const inTwoDays = C.addDays(C.toISODate(NOW), 2);

/**
 * Data in the shape the first release saved it: no project roles and no task
 * estimates, plus a profile photo, a Telegram username, a blocked task and a
 * released reservation so we can check nothing else is lost.
 */
function legacyPayload() {
  const s = seed();
  s.projects.forEach((p) => { delete p.primaryDeveloperId; delete p.backupDeveloperId; });
  s.tasks.forEach((t) => { delete t.estimateMinutes; });
  s.developers[1].photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  s.developers[1].telegram = 'flutter_dev';
  s.developers[2].availability = 'leave';
  s.projects.push({ id: 'prj-reemlink', name: 'Reemlink', description: 'مشروع قديم', status: 'on_hold', createdAt: NOW.toISOString() });
  s.tasks.push({
    id: 'tsk-legacy', projectId: 'prj-reemlink', assigneeId: 'dev-hamza', status: 'blocked', title: 'مهمة قديمة',
    description: '', blocker: 'بانتظار تصميم الشاشة.', due: inTwoDays, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString()
  });
  return JSON.parse(JSON.stringify(s));
}

/* ------------------------------------------------------------------ */
/* Primary and backup developers                                       */
/* ------------------------------------------------------------------ */

test('roles: a new project with Hadel as primary and Marwa as backup is valid', () => {
  const s = seed();
  const res = C.validateProject({ name: 'Reemlink', status: 'active', primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-marwa' }, s);
  assert.ok(res.ok, JSON.stringify(res.errors));
  assert.equal(res.value.primaryDeveloperId, 'dev-hadel');
  assert.equal(res.value.backupDeveloperId, 'dev-marwa');
});

test('roles: the same person cannot be both primary and backup', () => {
  const s = seed();
  const res = C.validateProject({ name: 'Reemlink', status: 'active', primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-hadel' }, s);
  assert.equal(res.ok, false);
  assert.match(res.errors.backupDeveloperId, /نفسه/);
  assert.equal(res.errors.primaryDeveloperId, undefined, 'the error is reported once, on the backup field');
});

test('roles: both are required for a new project', () => {
  const s = seed();
  const res = C.validateProject({ name: 'Reemlink', status: 'active', primaryDeveloperId: '', backupDeveloperId: '' }, s);
  assert.equal(res.ok, false);
  assert.match(res.errors.primaryDeveloperId, /المطور الأساسي/);
  assert.match(res.errors.backupDeveloperId, /المطور البديل/);
  const onlyPrimary = C.validateProject({ name: 'Reemlink', status: 'active', primaryDeveloperId: 'dev-hadel' }, s);
  assert.ok(onlyPrimary.errors.backupDeveloperId);
  assert.equal(onlyPrimary.errors.primaryDeveloperId, undefined);
});

test('roles: developer IDs that do not exist are rejected', () => {
  const s = seed();
  const res = C.validateProject({ name: 'Reemlink', status: 'active', primaryDeveloperId: 'dev-ghost', backupDeveloperId: 'not an id' }, s);
  assert.equal(res.ok, false);
  assert.match(res.errors.primaryDeveloperId, /غير موجود/);
  assert.match(res.errors.backupDeveloperId, /غير موجود/);
});

test('roles: the same developer may hold roles in different projects', () => {
  const s = seed();
  // In the sample data Hadel is already primary on prj-customer and Marwa is primary on prj-admin.
  const res = C.validateProject({ name: 'Reemlink', status: 'active', primaryDeveloperId: 'dev-marwa', backupDeveloperId: 'dev-hadel' }, s);
  assert.ok(res.ok, JSON.stringify(res.errors));
});

test('roles: an older project without roles stays editable and is not given any', () => {
  const { state } = C.sanitizeState(legacyPayload());
  const old = C.byId(state.projects, 'prj-reemlink');
  assert.equal(old.primaryDeveloperId, null);
  const res = C.validateProject({ name: old.name, description: old.description, status: old.status }, state, { editingId: old.id });
  assert.ok(res.ok, JSON.stringify(res.errors));
  assert.equal(res.value.primaryDeveloperId, null);
  assert.equal(res.value.backupDeveloperId, null);
  // …and roles can be added to it later, still with the same-person rule.
  assert.ok(C.validateProject({ name: old.name, status: old.status, primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-marwa' }, state, { editingId: old.id }).ok);
  assert.ok(C.validateProject({ name: old.name, status: old.status, primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-hadel' }, state, { editingId: old.id }).errors.backupDeveloperId);
});

test('roles: a role that is already set can be changed but not cleared', () => {
  const s = seed();
  const p = C.byId(s.projects, 'prj-customer');
  const changed = C.validateProject({ name: p.name, status: p.status, primaryDeveloperId: 'dev-hamza', backupDeveloperId: 'dev-marwa' }, s, { editingId: p.id });
  assert.ok(changed.ok, JSON.stringify(changed.errors));
  const cleared = C.validateProject({ name: p.name, status: p.status, primaryDeveloperId: '', backupDeveloperId: 'dev-marwa' }, s, { editingId: p.id });
  assert.ok(cleared.errors.primaryDeveloperId);
});

test('roles: validation never changes tasks or other state', () => {
  const s = seed();
  const before = JSON.stringify(s);
  C.validateProject({ name: 'Reemlink', status: 'active', primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-marwa' }, s);
  assert.equal(JSON.stringify(s), before);
});

/* ------------------------------------------------------------------ */
/* Estimated effort                                                    */
/* ------------------------------------------------------------------ */

test('estimate: hours are parsed into whole minutes, in quarter-hour steps', () => {
  const cases = { '0.25': 15, '0.5': 30, '.75': 45, '1': 60, '1.5': 90, '3': 180, ' 2.25 ': 135, '200': 12000, '1.50': 90 };
  Object.entries(cases).forEach(([input, minutes]) => {
    const r = C.parseEstimateHours(input);
    assert.equal(r.error, '', input);
    assert.equal(r.minutes, minutes, input);
  });
  assert.equal(C.parseEstimateHours(1.5).minutes, 90, 'numbers are accepted too');
  // Arabic-Indic digits and the Arabic decimal separator, or a comma.
  assert.equal(C.parseEstimateHours('١٫٥').minutes, 90);
  assert.equal(C.parseEstimateHours('۲').minutes, 120);
  assert.equal(C.parseEstimateHours('1,5').minutes, 90);
});

test('estimate: invalid values are rejected with an Arabic message', () => {
  ['0', '0.0', '-1', '-0.5', 'abc', '1.1', '0.1', '0.2', '1.33', '200.25', '201', '1e3', 'Infinity', 'NaN', '1/2', '1.2.3', '9'.repeat(20)]
    .forEach((input) => {
      const r = C.parseEstimateHours(input);
      assert.equal(r.minutes, null, input);
      assert.ok(r.error && /[؀-ۿ]/.test(r.error), 'Arabic error for ' + input);
    });
  assert.match(C.parseEstimateHours('0').error, /أكبر من صفر/);
  assert.match(C.parseEstimateHours('-2').error, /أكبر من صفر/);
  assert.match(C.parseEstimateHours('1.1').error, /أرباع الساعة/);
  assert.match(C.parseEstimateHours('500').error, /200/);
  const empty = C.parseEstimateHours('   ');
  assert.equal(empty.empty, true);
  assert.equal(empty.error, '');
});

test('estimate: readable Arabic formatting and hours text for the form', () => {
  assert.equal(C.formatEstimate(15), '15 دقيقة');
  assert.equal(C.formatEstimate(30), '30 دقيقة');
  assert.equal(C.formatEstimate(60), 'ساعة');
  assert.equal(C.formatEstimate(90), 'ساعة و30 دقيقة');
  assert.equal(C.formatEstimate(120), 'ساعتان');
  assert.equal(C.formatEstimate(180), '3 ساعات');
  assert.equal(C.formatEstimate(195), '3 ساعات و15 دقيقة');
  assert.equal(C.formatEstimate(660), '11 ساعة');
  assert.equal(C.formatEstimate(null), 'غير محدد');
  assert.equal(C.formatEstimate(undefined), 'غير محدد');
  assert.equal(C.estimateToHours(90), '1.5');
  assert.equal(C.estimateToHours(15), '0.25');
  assert.equal(C.estimateToHours(null), '');
});

test('estimate: required for a new task and kept separate from the due date', () => {
  const s = seed();
  const base = { title: 'شاشة Reemlink', projectId: 'prj-admin', assigneeId: 'dev-hadel', due: inTwoDays, status: 'todo' };
  const missing = C.validateTask({ ...base, estimate: '' }, s, { now: NOW });
  assert.match(missing.errors.estimate, /الوقت المقدر/);
  const bad = C.validateTask({ ...base, estimate: '0' }, s, { now: NOW });
  assert.ok(bad.errors.estimate);
  const ok = C.validateTask({ ...base, estimate: '1.5' }, s, { now: NOW });
  assert.ok(ok.ok, JSON.stringify(ok.errors));
  assert.equal(ok.value.estimateMinutes, 90);
  assert.equal(ok.value.due, inTwoDays, 'the estimate never moves the expected completion date');
  assert.equal('estimate' in ok.value, false, 'only minutes are stored');
});

test('estimate: an older task without one can be edited and stays "not set"', () => {
  const { state } = C.sanitizeState(legacyPayload());
  const t = C.byId(state.tasks, 'tsk-legacy');
  assert.equal(t.estimateMinutes, null);
  const res = C.validateTask({ ...t, estimate: '', title: 'مهمة قديمة (معدلة)' }, state, { now: NOW, existing: t });
  assert.ok(res.ok, JSON.stringify(res.errors));
  assert.equal(res.value.estimateMinutes, null, 'no made-up estimate');
  // A developer can supply one later.
  const later = C.validateTask({ ...t, estimate: '0.25' }, state, { now: NOW, existing: t });
  assert.equal(later.value.estimateMinutes, 15);
});

test('estimate: an existing estimate can be edited but not cleared', () => {
  const s = seed();
  const t = C.byId(s.tasks, 'tsk-otp');
  assert.equal(C.validateTask({ ...t, estimate: '4.75' }, s, { now: NOW, existing: t }).value.estimateMinutes, 285);
  assert.ok(C.validateTask({ ...t, estimate: '' }, s, { now: NOW, existing: t }).errors.estimate);
  // Without an `estimate` field, the stored minutes are used as-is.
  assert.equal(C.validateTask({ ...t }, s, { now: NOW, existing: t }).value.estimateMinutes, t.estimateMinutes);
});

test('estimate: changing status keeps the estimate (set or not set)', () => {
  const s = seed();
  const set = C.withStatus(C.byId(s.tasks, 'tsk-otp'), 'done', '', NOW);
  assert.equal(set.estimateMinutes, 360);
  const { state } = C.sanitizeState(legacyPayload());
  const unset = C.withStatus(C.byId(state.tasks, 'tsk-legacy'), 'in_progress', '', NOW);
  assert.equal(unset.estimateMinutes, null);
});

/* ------------------------------------------------------------------ */
/* Existing data, sanitising, save and reload                          */
/* ------------------------------------------------------------------ */

test('legacy data loads without loss: new fields are null, everything else is kept', () => {
  const raw = legacyPayload();
  const { state, dropped, repaired } = C.sanitizeState(JSON.parse(JSON.stringify(raw)));
  assert.equal(dropped, 0);
  assert.equal(repaired, 0, 'missing fields are not "invalid"');
  assert.equal(state.version, raw.version);
  assert.equal(state.projects.length, raw.projects.length);
  assert.equal(state.tasks.length, raw.tasks.length);
  assert.equal(state.reservations.length, raw.reservations.length);
  assert.deepEqual(state.developers, raw.developers, 'profiles, photos, Telegram and availability unchanged');
  assert.deepEqual(state.reservations, raw.reservations, 'reservations (active and released) unchanged');
  state.projects.forEach((p, i) => {
    const before = raw.projects[i];
    ['id', 'name', 'description', 'status', 'createdAt'].forEach((k) => assert.equal(p[k], before[k]));
    assert.equal(p.primaryDeveloperId, null);
    assert.equal(p.backupDeveloperId, null);
  });
  state.tasks.forEach((t, i) => {
    const before = raw.tasks[i];
    ['id', 'projectId', 'assigneeId', 'status', 'title', 'description', 'blocker', 'due', 'createdAt', 'updatedAt'].forEach((k) => assert.equal(t[k], before[k], k));
    assert.equal(t.estimateMinutes, null);
  });
});

test('sanitizing clears invalid role and estimate values instead of guessing', () => {
  const raw = legacyPayload();
  raw.projects[0].primaryDeveloperId = 'dev-ghost';
  raw.projects[0].backupDeveloperId = 'dev-marwa';
  raw.projects[1].primaryDeveloperId = 'dev-hadel';
  raw.projects[1].backupDeveloperId = 'dev-hadel';
  raw.projects[2].primaryDeveloperId = 42;
  raw.tasks[0].estimateMinutes = 20;      // not a quarter hour
  raw.tasks[1].estimateMinutes = -15;
  raw.tasks[2].estimateMinutes = '90';    // string, not a number
  raw.tasks[3].estimateMinutes = 1e9;
  raw.tasks[4].estimateMinutes = 90;      // valid
  const { state, dropped, repaired } = C.sanitizeState(raw);
  assert.equal(dropped, 0, 'records are kept');
  assert.equal(repaired, 7);
  assert.equal(state.projects[0].primaryDeveloperId, null);
  assert.equal(state.projects[0].backupDeveloperId, 'dev-marwa');
  assert.equal(state.projects[1].primaryDeveloperId, 'dev-hadel');
  assert.equal(state.projects[1].backupDeveloperId, null, 'same person twice: backup cleared');
  assert.equal(state.projects[2].primaryDeveloperId, null);
  assert.deepEqual(state.tasks.slice(0, 5).map((t) => t.estimateMinutes), [null, null, null, null, 90]);
});

test('new values survive save → reload (JSON round trip through readStoredState)', () => {
  const { state } = C.sanitizeState(legacyPayload());
  const p = C.validateProject({ name: 'Reemlink 2', status: 'active', primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-marwa' }, state);
  assert.ok(p.ok);
  state.projects.push({ id: 'prj-reem2', createdAt: NOW.toISOString(), ...p.value });
  const t = C.validateTask({ title: 'شاشة الدخول', projectId: 'prj-reem2', assigneeId: 'dev-hamza', due: inTwoDays, status: 'todo', estimate: '1.5' }, state, { now: NOW });
  assert.ok(t.ok, JSON.stringify(t.errors));
  state.tasks.push({ id: 'tsk-reem2', createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), ...t.value });

  const reloaded = C.readStoredState(JSON.stringify(state));
  assert.equal(reloaded.kind, 'ok');
  assert.deepEqual(reloaded.state, state, 'nothing changes on reload');
  const rp = C.byId(reloaded.state.projects, 'prj-reem2');
  assert.equal(rp.primaryDeveloperId, 'dev-hadel');
  assert.equal(rp.backupDeveloperId, 'dev-marwa');
  const rt = C.byId(reloaded.state.tasks, 'tsk-reem2');
  assert.equal(rt.estimateMinutes, 90);
  assert.equal(rt.due, inTwoDays);
  // Older records are still "not set" after the round trip.
  assert.equal(C.byId(reloaded.state.projects, 'prj-reemlink').primaryDeveloperId, null);
  assert.equal(C.byId(reloaded.state.tasks, 'tsk-legacy').estimateMinutes, null);
});

test('readStoredState: newer, malformed and unknown versions are reported, never replaced', () => {
  assert.deepEqual(C.readStoredState(JSON.stringify({ version: C.SCHEMA_VERSION + 1, developers: [] })), { kind: 'newer', version: C.SCHEMA_VERSION + 1 });
  assert.equal(C.readStoredState(JSON.stringify({ version: 99, anything: true })).kind, 'newer');
  assert.equal(C.readStoredState('{not json').kind, 'unreadable');
  assert.equal(C.readStoredState('[]').kind, 'unreadable');
  assert.equal(C.readStoredState('null').kind, 'unreadable');
  assert.equal(C.readStoredState(JSON.stringify({ version: '1' })).kind, 'unreadable');
  assert.equal(C.readStoredState(JSON.stringify({ version: 0 })).kind, 'unreadable');
  assert.equal(C.readStoredState(JSON.stringify({ version: 1.5 })).kind, 'unreadable');
  assert.equal(C.readStoredState(JSON.stringify({ version: 1, developers: [] })).kind, 'unreadable');
  const ok = C.readStoredState(JSON.stringify(legacyPayload()));
  assert.equal(ok.kind, 'ok');
  assert.equal(ok.dropped, 0);
});

test('sample data gives every project two different roles and every task an estimate', () => {
  const s = seed();
  s.projects.forEach((p) => {
    assert.ok(C.byId(s.developers, p.primaryDeveloperId) && C.byId(s.developers, p.backupDeveloperId));
    assert.notEqual(p.primaryDeveloperId, p.backupDeveloperId);
  });
  s.tasks.forEach((t) => assert.ok(C.isValidEstimateMinutes(t.estimateMinutes), t.id));
  assert.deepEqual(C.sanitizeState(JSON.parse(JSON.stringify(s))).state, s, 'seed survives sanitising unchanged');
});
