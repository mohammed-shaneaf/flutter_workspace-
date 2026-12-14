// API entries linked to a task: validation, the project catalogue and the
// repair of damaged entries (js/core.js). No DOM, no database.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');
const { createSeed } = require('./support/sample-data.js');

const seed = () => createSeed(new Date());
const NOW = new Date();
const ep = (method, path, note, reservationId) => ({ method, path, note: note || '', reservationId: reservationId || null });

/** Form input for a new task in the seed's customer project. */
function form(endpoints, extra) {
  return Object.assign({
    title: 'ميزة تسجيل الدخول', description: 'وصف عام للميزة', projectId: 'prj-customer', assigneeId: 'dev-hadel',
    due: C.addDays(C.toISODate(NOW), 3), status: 'todo', blocker: '', estimate: '4', endpoints
  }, extra);
}

test('a task can have no, one or several endpoints; the general description is kept separately', () => {
  const s = seed();
  for (const list of [[], [ep('POST', '/auth/login', 'إرسال بيانات الدخول')],
    [ep('POST', '/auth/login', 'إرسال بيانات الدخول'), ep('GET', '/profile', 'تحميل بيانات الملف'), ep('POST', '/auth/logout', 'إنهاء الجلسة')]]) {
    const r = C.validateTask(form(list), s, { now: NOW });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.value.endpoints.length, list.length);
    assert.equal(r.value.description, 'وصف عام للميزة');
  }
  // A task form that never mentions endpoints (status change, older client) has none / keeps its own.
  const plain = C.validateTask(form(undefined), s, { now: NOW });
  assert.deepEqual(plain.value.endpoints, []);
  const existing = Object.assign({}, s.tasks[0], { endpoints: [ep('GET', '/a')] });
  assert.deepEqual(C.validateTask(form(undefined, { projectId: existing.projectId }), s, { now: NOW, existing }).value.endpoints, existing.endpoints);
});

test('no small fixed limit: 50 entries are fine, 51 are refused with a clear message', () => {
  const s = seed();
  const many = (n) => Array.from({ length: n }, (_, i) => ep('GET', '/api/items/' + i));
  assert.equal(C.validateTask(form(many(4)), s, { now: NOW }).ok, true);
  assert.equal(C.validateTask(form(many(50)), s, { now: NOW }).ok, true);
  const r = C.validateTask(form(many(51)), s, { now: NOW });
  assert.equal(r.ok, false);
  assert.match(r.errors.endpoints, /50/);
});

test('method, path and note rules; the typed path case is kept', () => {
  const s = seed();
  const bad = [
    [ep('HEAD', '/x'), /طريقة/],
    [ep('GET', 'api/x'), /\//],
    [ep('GET', '/x?y=1'), /الاستعلام/],
    [ep('GET', '/a b'), /مسافات/],
    [ep('GET', '/' + 'a'.repeat(200)), /طويل/],
    [ep('GET', '/x', 'ن'.repeat(301)), /الملاحظة/]
  ];
  for (const [entry, re] of bad) {
    const r = C.validateTask(form([entry]), s, { now: NOW });
    assert.equal(r.ok, false, entry.path);
    assert.match(r.errors.endpoints, re);
  }
  const ok = C.validateTask(form([ep('get', ' /Users/{userId}/Avatar ', '  رفع الصورة  ')]), s, { now: NOW });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.endpoints[0], ep('GET', '/Users/{userId}/Avatar', 'رفع الصورة'));
});

test('duplicates inside one task are refused; the same endpoint in different tasks is fine', () => {
  const s = seed();
  // Same comparison as reservations: case, trailing slash and parameter names do not matter.
  for (const second of ['/auth/login', '/AUTH/Login/', '/auth//login']) {
    const r = C.validateTask(form([ep('POST', '/auth/login'), ep('POST', second)]), s, { now: NOW });
    assert.equal(r.ok, false, second);
    assert.match(r.errors.endpoints, /مكررة/);
  }
  assert.equal(C.validateTask(form([ep('GET', '/users/{id}'), ep('GET', '/users/:userId')]), s, { now: NOW }).ok, false,
    'documented limitation: any path parameter name counts as the same endpoint');
  assert.equal(C.validateTask(form([ep('GET', '/auth/login'), ep('POST', '/auth/login')]), s, { now: NOW }).ok, true, 'different methods');

  const state = seed();
  const one = C.validateTask(form([ep('POST', '/auth/login', 'المهمة الأولى')]), state, { now: NOW });
  const two = C.validateTask(form([ep('POST', '/auth/login', 'المهمة الثانية')], { title: 'مهمة أخرى' }), state, { now: NOW });
  assert.equal(one.ok, true);
  assert.equal(two.ok, true);
  const stamp = { createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() };
  state.tasks.push({ id: 'tsk-one', ...stamp, ...one.value }, { id: 'tsk-two', ...stamp, ...two.value });
  const cat = C.projectEndpointCatalog(state, 'prj-customer', 'tsk-two');
  assert.deepEqual(cat.find((c) => c.key === C.endpointKey('POST', '/auth/login')).taskIds, ['tsk-one']);
});

test('the project catalogue lists reservations and other tasks of that project only', () => {
  const s = seed();
  const cat = C.projectEndpointCatalog(s, 'prj-customer');
  assert.deepEqual(cat.map((c) => c.method + ' ' + c.path).sort(), ['GET /api/v1/cart', 'POST /api/v1/auth/otp/verify']);
  const cart = cat.find((c) => c.path === '/api/v1/cart');
  assert.equal(cart.reservationId, 'res-cart');
  assert.equal(cart.active.length, 1);
  // Two reservations on one endpoint (different scopes) are one catalogue entry.
  const admin = C.projectEndpointCatalog(s, 'prj-admin');
  assert.equal(admin.length, 1);
  assert.equal(admin[0].active.length, 2);
  // Released reservations still describe a known endpoint.
  const courier = C.projectEndpointCatalog(s, 'prj-courier');
  assert.equal(courier[0].released, 1);
  assert.equal(courier[0].active.length, 0);
  assert.deepEqual(C.projectEndpointCatalog(s, 'prj-missing'), []);
});

test('an entry picked from another project is refused; one picked from this project is accepted', () => {
  const s = seed();
  assert.equal(C.validateTask(form([ep('GET', '/api/v1/cart', '', 'res-cart')]), s, { now: NOW }).ok, true);
  const r = C.validateTask(form([ep('GET', '/api/v1/reports/sales', '', 'res-sales-filter')]), s, { now: NOW });
  assert.equal(r.ok, false);
  assert.match(r.errors.endpoints, /مشروعاً آخر/);
  // A link must also be for the same endpoint.
  assert.equal(C.validateTask(form([ep('POST', '/api/v1/cart', '', 'res-cart')]), s, { now: NOW }).ok, false);
  // The same entry typed by hand (no link) is fine in any project.
  assert.equal(C.validateTask(form([ep('GET', '/api/v1/reports/sales')]), s, { now: NOW }).ok, true);
});

test('a reservation that disappeared from the data: only the task entry\'s link is cleared', () => {
  const s = seed();
  s.tasks.push({ ...s.tasks[0], id: 'tsk-cart-ui', projectId: 'prj-customer', endpoints: [ep('GET', '/api/v1/cart', 'عرض السلة', 'res-cart')] });
  const released = JSON.parse(JSON.stringify(s));
  const r = C.byId(released.reservations, 'res-cart'); r.status = 'released'; r.releasedAt = NOW.toISOString();
  let t = C.byId(C.sanitizeState(released).state.tasks, 'tsk-cart-ui');
  assert.deepEqual(t.endpoints, [ep('GET', '/api/v1/cart', 'عرض السلة', 'res-cart')], 'link to a released reservation is kept');

  const gone = JSON.parse(JSON.stringify(s));
  gone.reservations = gone.reservations.filter((x) => x.id !== 'res-cart');
  const read = C.sanitizeState(gone);
  t = C.byId(read.state.tasks, 'tsk-cart-ui');
  assert.deepEqual(t.endpoints, [ep('GET', '/api/v1/cart', 'عرض السلة')]);
  assert.equal(read.repaired, 1);
});

test('damaged entries are repaired, not fatal', () => {
  const s = seed();
  s.tasks[0].endpoints = [ep('GET', '/ok', 'يبقى'), { method: 'GET', path: 'bad' }, ep('GET', '/OK/'), 'x',
    ep('GET', '/other', '', 'res-sales-filter')];
  s.tasks[1].endpoints = 'not a list';
  const read = C.sanitizeState(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(read.state.tasks[0].endpoints, [ep('GET', '/ok', 'يبقى'), ep('GET', '/other')]);
  assert.deepEqual(read.state.tasks[1].endpoints, []);
});

test('seed data carries no sample endpoints and survives sanitising unchanged', () => {
  const s = seed();
  assert.ok(s.tasks.every((t) => Array.isArray(t.endpoints) && t.endpoints.length === 0));
  assert.deepEqual(C.sanitizeState(JSON.parse(JSON.stringify(s))).state, s);
});

test('documented matching limits (regression): comparison ignores case and parameter names', () => {
  assert.equal(C.normalizePath('/Users/{id}/'), C.normalizePath('/users/:userId'));
  assert.equal(C.endpointKey('GET', '/A//b/'), 'GET /a/b');
  assert.notEqual(C.endpointKey('GET', '/a'), C.endpointKey('POST', '/a'));
});
