// Tests for js/store.js: existing browser data is never overwritten with a
// lossy version unless a verified backup exists first.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');
const { createStore } = require('../js/store.js');

const KEY = C.STORAGE_KEY;
const BACKUP = KEY + ':before-cleanup-backup';

/** localStorage stand-in. `full(key)` makes writes to matching keys fail with a quota error. */
function fakeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    map,
    full: () => false,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      if (this.full(k)) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }
      map.set(k, String(v));
    },
    removeItem(k) { map.delete(k); }
  };
}
const open = (storage) => { const s = createStore(C, () => storage); s.init(); return s; };
const rename = (st) => { st.developers[0].name = 'اسم جديد'; };
const seedText = () => JSON.stringify(C.createSeed(new Date()));

/** Data with one record the sanitizer has to drop. */
function dirtyText() {
  const s = C.createSeed(new Date());
  s.tasks.push({ id: 'tsk-orphan', projectId: 'prj-gone', title: 'مهمة يتيمة', status: 'todo', due: '2027-01-01' });
  return JSON.stringify(s);
}

test('backup failure followed by a save attempt leaves the original untouched', () => {
  const original = dirtyText();
  const storage = fakeStorage({ [KEY]: original });
  storage.full = (k) => k !== KEY; // the backup cannot be written; the main key still could
  const store = open(storage);
  assert.ok(store.notices.some((n) => n.kind === 'backup-failed'));

  const res = store.commit(rename);
  assert.equal(res.ok, false);
  assert.match(res.message, /نسخة احتياطية/);
  assert.equal(storage.getItem(KEY), original);
  assert.notEqual(store.state.developers[0].name, 'اسم جديد', 'the change was not applied');
  assert.equal(store.reset().ok, false, 'reset does not bypass the rule');
  assert.equal(storage.getItem(KEY), original);

  // Space is freed: the next save backs up first, verifies, then writes.
  storage.full = () => false;
  assert.equal(store.commit(rename).ok, true);
  assert.equal(storage.getItem(BACKUP), original);
  assert.equal(JSON.parse(storage.getItem(KEY)).developers[0].name, 'اسم جديد');
});

test('a backup that reads back differently does not count', () => {
  const original = dirtyText();
  const storage = fakeStorage({ [KEY]: original });
  storage.setItem = function (k, v) { this.map.set(k, k === KEY ? v : v.slice(0, 10)); };
  const store = open(storage);
  assert.equal(store.commit(rename).ok, false);
  assert.equal(storage.getItem(KEY), original);
});

test('silently altered values (not only dropped records) are backed up', () => {
  const s = C.createSeed(new Date());
  s.tasks[0].assigneeId = 'dev-ghost';
  s.tasks[1].title = 'ط'.repeat(500);
  const original = JSON.stringify(s);
  const storage = fakeStorage({ [KEY]: original });
  open(storage);
  assert.equal(storage.getItem(BACKUP), original);
});

test('clean data, including data from before roles and estimates, needs no backup', () => {
  const s = C.createSeed(new Date());
  s.projects.forEach((p) => { delete p.primaryDeveloperId; delete p.backupDeveloperId; });
  s.tasks.forEach((t) => { delete t.estimateMinutes; });
  const storage = fakeStorage({ [KEY]: JSON.stringify(s) });
  const store = open(storage);
  assert.equal(store.commit(rename).ok, true);
  assert.equal(storage.map.size, 1);
});

test('a full quota shows the existing data (not sample data) and reports the failed save', () => {
  const s = C.createSeed(new Date());
  s.developers[0].name = 'بياناتي';
  const original = JSON.stringify(s);
  const storage = fakeStorage({ [KEY]: original });
  storage.full = () => true;
  const store = open(storage);
  assert.equal(store.mode, 'local');
  assert.equal(store.state.developers[0].name, 'بياناتي');
  const res = store.commit(rename);
  assert.equal(res.ok, false);
  assert.match(res.message, /ممتلئة/);
  assert.equal(storage.getItem(KEY), original);
});

test('repeated reloads do not pile up copies of the same backup', () => {
  const storage = fakeStorage({ [KEY]: dirtyText(), [BACKUP]: 'an earlier, different backup' });
  open(storage); open(storage); open(storage);
  assert.equal([...storage.map.keys()].filter((k) => k.startsWith(BACKUP)).length, 2);
  assert.equal(storage.getItem(BACKUP), 'an earlier, different backup');
});

test('data written by another tab is guarded too', () => {
  const storage = fakeStorage({ [KEY]: seedText() });
  const store = open(storage);
  const newer = JSON.stringify({ version: C.SCHEMA_VERSION + 1, anything: true });
  storage.map.set(KEY, newer);
  assert.equal(store.adopt(newer), false);
  assert.equal(store.commit(rename).ok, false);
  assert.equal(storage.getItem(KEY), newer);

  const dirty = dirtyText();
  storage.map.set(KEY, dirty);
  assert.equal(store.adopt(dirty), true);
  assert.equal(store.commit(rename).ok, true);
  assert.equal(storage.getItem(BACKUP), dirty);
});

test('unreadable data is kept when it cannot be backed up', () => {
  const storage = fakeStorage({ [KEY]: '{broken' });
  storage.full = () => true;
  const store = open(storage);
  assert.equal(store.memoryReason, 'unreadable');
  assert.equal(store.commit(rename).ok, true, 'memory only');
  assert.equal(storage.getItem(KEY), '{broken');
  assert.equal(store.reset().ok, false);
  assert.equal(storage.getItem(KEY), '{broken');
});

test('no storage at all runs from memory', () => {
  const store = createStore(C, () => { throw new Error('blocked'); });
  store.init();
  assert.equal(store.mode, 'memory');
  assert.equal(store.commit(rename).ok, true);
  assert.equal(store.reset().ok, true);
});
