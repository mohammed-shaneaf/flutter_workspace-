// API entries linked to a task: validation, the project catalogue, and the
// local demo storage (js/core.js + js/store.js). No DOM, no database.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');
const { createStore } = require('../js/store.js');

const KEY = C.STORAGE_KEY;

function fakeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}
const open = (storage) => { const s = createStore(C, () => storage); s.init(); return s; };
const seed = () => C.createSeed(new Date());
const NOW = new Date();
const ep = (method, path, note, reservationId) => ({ method, path, note: note || '', reservationId: reservationId || null });

/** Form input for a new task in the seed's customer project. */
function form(endpoints, extra) {
  return Object.assign({
    title: 'ميزة تسجيل الدخول', description: 'وصف عام للميزة', projectId: 'prj-customer', assigneeId: 'dev-hadel',
    due: C.addDays(C.toISODate(NOW), 3), status: 'todo', blocker: '', estimate: '4', endpoints
  }, extra);
}

/** Saves a task through the store the way app.js does. */
function saveTask(store, value, id) {
  return store.commit((st) => {
    const t = C.byId(st.tasks, id);
    if (t) Object.assign(t, value);
    else st.tasks.push(Object.assign({ id, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() }, value));
  });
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

  const store = open(fakeStorage());
  const one = C.validateTask(form([ep('POST', '/auth/login', 'المهمة الأولى')]), store.state, { now: NOW }).value;
  const two = C.validateTask(form([ep('POST', '/auth/login', 'المهمة الثانية')], { title: 'مهمة أخرى' }), store.state, { now: NOW }).value;
  assert.equal(saveTask(store, one, 'tsk-one').ok, true);
  assert.equal(saveTask(store, two, 'tsk-two').ok, true);
  const cat = C.projectEndpointCatalog(store.state, 'prj-customer', 'tsk-two');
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

test('local demo: create, edit, remove one, and everything comes back after a reload', () => {
  const storage = fakeStorage();
  let store = open(storage);
  const list = [ep('POST', '/auth/login', 'إرسال بيانات الدخول'),
    ep('GET', '/Profile', 'تحميل بيانات الملف'), ep('POST', '/auth/logout', 'إنهاء الجلسة')];
  const created = C.validateTask(form(list), store.state, { now: NOW });
  assert.equal(created.ok, true);
  assert.equal(saveTask(store, created.value, 'tsk-feature').ok, true);

  store = open(storage); // refresh
  let t = C.byId(store.state.tasks, 'tsk-feature');
  assert.deepEqual(t.endpoints.map((e) => e.path), ['/auth/login', '/Profile', '/auth/logout'], 'order and display case kept');
  assert.equal(t.endpoints[1].note, 'تحميل بيانات الملف');

  // Edit: remove the middle one only.
  const edited = C.validateTask(form([t.endpoints[0], t.endpoints[2]]), store.state, { now: NOW, existing: t });
  assert.equal(saveTask(store, edited.value, 'tsk-feature').ok, true);
  store = open(storage);
  t = C.byId(store.state.tasks, 'tsk-feature');
  assert.deepEqual(t.endpoints, [list[0], list[2]]);
  assert.equal(store.notices.length, 0);
});

test('older browser data without endpoints loads unchanged, gets an empty list, and is not rewritten', () => {
  const old = seed();
  old.tasks.forEach((t) => { delete t.endpoints; });
  const raw = JSON.stringify(old);
  const storage = fakeStorage({ [KEY]: raw });
  const store = open(storage);
  assert.equal(storage.getItem(KEY), raw, 'loading never rewrites');
  assert.deepEqual(store.notices, []);
  const read = C.readStoredState(raw);
  assert.equal(read.lossy, false);
  assert.equal(read.repaired, 0);
  store.state.tasks.forEach((t, i) => {
    assert.deepEqual(t.endpoints, []);
    for (const k of Object.keys(old.tasks[i])) assert.deepEqual(t[k], old.tasks[i][k], k);
  });
  assert.deepEqual(store.state.reservations, old.reservations);
  // The description is never parsed into endpoints.
  old.tasks[0].description = 'POST /auth/login ثم GET /profile';
  assert.deepEqual(C.readStoredState(JSON.stringify(old)).state.tasks[0].endpoints, []);
});

test('releasing (or losing) a reservation never removes a task entry', () => {
  const storage = fakeStorage();
  const store = open(storage);
  const v = C.validateTask(form([ep('GET', '/api/v1/cart', 'عرض السلة', 'res-cart')]), store.state, { now: NOW }).value;
  saveTask(store, v, 'tsk-cart-ui');
  store.commit((st) => { const r = C.byId(st.reservations, 'res-cart'); r.status = 'released'; r.releasedAt = NOW.toISOString(); });
  let t = C.byId(open(storage).state.tasks, 'tsk-cart-ui');
  assert.deepEqual(t.endpoints, [ep('GET', '/api/v1/cart', 'عرض السلة', 'res-cart')], 'link to a released reservation is kept');
  assert.deepEqual(C.activeReservationsFor(open(storage).state, 'prj-customer', t.endpoints[0]), []);

  // A reservation that disappeared from stored data: only the link is cleared.
  const raw = JSON.parse(storage.getItem(KEY));
  raw.reservations = raw.reservations.filter((r) => r.id !== 'res-cart');
  const read = C.readStoredState(JSON.stringify(raw));
  t = C.byId(read.state.tasks, 'tsk-cart-ui');
  assert.deepEqual(t.endpoints, [ep('GET', '/api/v1/cart', 'عرض السلة')]);
  assert.equal(read.repaired, 1);
});

test('damaged stored entries are repaired, not fatal; the change is backed up first', () => {
  const s = seed();
  s.tasks[0].endpoints = [ep('GET', '/ok', 'يبقى'), { method: 'GET', path: 'bad' }, ep('GET', '/OK/'), 'x',
    ep('GET', '/other', '', 'res-sales-filter')];
  s.tasks[1].endpoints = 'not a list';
  const raw = JSON.stringify(s);
  const read = C.readStoredState(raw);
  assert.equal(read.kind, 'ok');
  assert.deepEqual(read.state.tasks[0].endpoints, [ep('GET', '/ok', 'يبقى'), ep('GET', '/other')]);
  assert.deepEqual(read.state.tasks[1].endpoints, []);
  assert.equal(read.lossy, true);
  const storage = fakeStorage({ [KEY]: raw });
  const store = open(storage);
  assert.ok([...storage.map.keys()].some((k) => k.startsWith(KEY + ':before-cleanup-backup')), 'original kept as a backup');
  assert.ok(store.notices.some((n) => n.kind === 'repaired'));
});

test('a failed local save keeps the previous state (nothing half-saved)', () => {
  const storage = fakeStorage();
  const store = open(storage);
  const before = storage.getItem(KEY);
  storage.setItem = () => { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
  const v = C.validateTask(form([ep('GET', '/a'), ep('GET', '/b')]), store.state, { now: NOW }).value;
  const res = saveTask(store, v, 'tsk-nospace');
  assert.equal(res.ok, false);
  assert.match(res.message, /ممتلئة/);
  assert.equal(C.byId(store.state.tasks, 'tsk-nospace'), null);
  assert.equal(storage.getItem(KEY), before);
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
