// Unit tests for js/core.js — run with: node --test tests/
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');

const NOW = new Date(2026, 11, 12, 10, 0, 0); // 12 Dec 2026, local time
const { createSeed } = require('./support/sample-data.js');
const seed = () => createSeed(NOW);

test('seed: four Flutter developers, no team lead marked', () => {
  const s = seed();
  assert.equal(s.developers.length, 4);
  assert.equal(s.developers.filter((d) => d.isLead).length, 0);
  const mohammed = s.developers.find((d) => d.id === 'dev-mohammed');
  assert.equal(mohammed.name, 'محمد شنعيف');
  s.developers.forEach((d) => assert.equal(d.role, 'تطوير Flutter'));
  assert.equal(s.projects.length, 3);
  // No personal contact data or photos in sample data.
  s.developers.forEach((d) => { assert.equal(d.telegram, ''); assert.equal(d.photo, ''); });
});

test('stats are derived from data and follow task updates', () => {
  const s = seed();
  const before = C.computeStats(s, NOW);
  assert.equal(before.teamSize, 4);
  assert.equal(before.totalProjects, 3);
  assert.equal(before.openTasks, s.tasks.filter((t) => t.status !== 'done').length);

  const t = s.tasks.find((x) => x.status === 'in_progress');
  const i = s.tasks.indexOf(t);
  s.tasks[i] = C.withStatus(t, 'done', '', NOW);
  const after = C.computeStats(s, NOW);
  assert.equal(after.openTasks, before.openTasks - 1);
  assert.equal(after.doneTasks, before.doneTasks + 1);
});

test('project progress = done / total tasks', () => {
  const s = seed();
  const p = C.projectProgress(s, 'prj-courier', NOW);
  const tasks = s.tasks.filter((t) => t.projectId === 'prj-courier');
  assert.equal(p.total, tasks.length);
  assert.equal(p.percent, Math.round((tasks.filter((t) => t.status === 'done').length / tasks.length) * 100));
  const empty = C.projectProgress(s, 'prj-none', NOW);
  assert.equal(empty.percent, 0);
});

test('availability never implies a task: current task comes from task status only', () => {
  const s = seed();
  const hadel = s.developers.find((d) => d.id === 'dev-hadel');
  const before = C.currentTaskFor(s, hadel.id);
  hadel.availability = 'leave';
  assert.deepEqual(C.currentTaskFor(s, hadel.id), before);
  // Developer with only done tasks has no current task.
  s.tasks.forEach((t) => { if (t.assigneeId === hadel.id) t.status = 'done'; });
  assert.equal(C.currentTaskFor(s, hadel.id), null);
});

test('task validation: required fields, past due dates, blocker rules', () => {
  const s = seed();
  const base = { title: 'شاشة جديدة', projectId: 'prj-admin', assigneeId: 'dev-hamza', due: C.addDays(C.toISODate(NOW), 2), status: 'todo', estimate: '2' };
  assert.ok(C.validateTask(base, s, { now: NOW }).ok);

  const missing = C.validateTask({ status: 'todo' }, s, { now: NOW });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.title && missing.errors.projectId && missing.errors.assigneeId && missing.errors.due);

  const past = C.validateTask({ ...base, due: C.addDays(C.toISODate(NOW), -1) }, s, { now: NOW });
  assert.ok(past.errors.due);

  const badDate = C.validateTask({ ...base, due: '2026-02-30' }, s, { now: NOW });
  assert.ok(badDate.errors.due);

  const blockedNoReason = C.validateTask({ ...base, status: 'blocked', blocker: '  ' }, s, { now: NOW });
  assert.ok(blockedNoReason.errors.blocker);

  const notBlocked = C.validateTask({ ...base, status: 'in_progress', blocker: 'leftover text' }, s, { now: NOW });
  assert.ok(notBlocked.ok);
  assert.equal(notBlocked.value.blocker, '', 'blocker is cleared when status is not blocked');

  const unknownProject = C.validateTask({ ...base, projectId: 'prj-missing' }, s, { now: NOW });
  assert.ok(unknownProject.errors.projectId);
});

test('editing an overdue task keeps its existing past due date valid', () => {
  const s = seed();
  const overdue = s.tasks.find((t) => t.id === 'tsk-pay-tests');
  const res = C.validateTask({ ...overdue }, s, { now: NOW, existing: overdue });
  assert.ok(res.ok, JSON.stringify(res.errors));
});

test('withStatus clears the blocker when leaving Blocked', () => {
  const t = seed().tasks.find((x) => x.status === 'blocked');
  assert.ok(t.blocker);
  const next = C.withStatus(t, 'in_progress', '', NOW);
  assert.equal(next.blocker, '');
  assert.equal(next.status, 'in_progress');
  assert.equal(t.status, 'blocked', 'original object is not mutated');
});

test('endpoint path validation and normalisation', () => {
  assert.equal(C.validatePathFormat('/api/v1/users'), '');
  assert.equal(C.validatePathFormat('/api/v1/users/{id}'), '');
  assert.ok(C.validatePathFormat('api/v1/users'));
  assert.ok(C.validatePathFormat('/api/v1/users?page=1'));
  assert.ok(C.validatePathFormat('/api/v1/<script>'));
  assert.ok(C.validatePathFormat('/api/ v1'));
  assert.equal(C.normalizePath('/API/v1//Users/'), '/api/v1/users');
  assert.equal(C.normalizePath('/orders/{orderId}/items'), C.normalizePath('/orders/:id/items'));
});

test('exact duplicate reservation is rejected and names the existing owner', () => {
  const s = seed();
  const res = C.validateReservation({
    projectId: 'prj-admin', method: 'get', path: '/api/v1/reports/sales/', scope: '  فلترة التقارير حسب التاريخ ', developerId: 'dev-hadel'
  }, s);
  assert.equal(res.ok, false);
  assert.equal(res.duplicate.id, 'res-sales-filter');
  assert.match(res.errors.scope, /مروة/);
});

test('same endpoint with a different scope is allowed and reported as an overlap', () => {
  const s = seed();
  const candidate = { projectId: 'prj-admin', method: 'GET', path: '/api/v1/reports/sales', scope: 'تصدير CSV', developerId: 'dev-hadel' };
  const res = C.validateReservation(candidate, s);
  assert.ok(res.ok, JSON.stringify(res.errors));
  const overlaps = C.findEndpointOverlaps(s, res.value);
  assert.equal(overlaps.length, 2);
});

test('released reservations do not block a new identical reservation', () => {
  const s = seed();
  const res = C.validateReservation({
    projectId: 'prj-courier', method: 'PATCH', path: '/api/v1/deliveries/{id}/status', scope: 'تحديث حالة التسليم', developerId: 'dev-hamza'
  }, s);
  assert.ok(res.ok, JSON.stringify(res.errors));
});

test('same method+path+scope in a different project is not a duplicate', () => {
  const s = seed();
  const res = C.validateReservation({
    projectId: 'prj-customer', method: 'GET', path: '/api/v1/reports/sales', scope: 'فلترة التقارير حسب التاريخ', developerId: 'dev-hadel'
  }, s);
  assert.ok(res.ok);
});

test('telegram usernames are parsed strictly and produce safe t.me links', () => {
  assert.equal(C.parseTelegram('@flutter_dev').username, 'flutter_dev');
  assert.equal(C.parseTelegram('https://t.me/flutter_dev').username, 'flutter_dev');
  assert.equal(C.parseTelegram('t.me/flutter_dev/').username, 'flutter_dev');
  assert.equal(C.parseTelegram('').username, '');
  assert.ok(C.parseTelegram('abc').error);
  assert.ok(C.parseTelegram('javascript:alert(1)').error);
  assert.ok(C.parseTelegram('"><img src=x>').error);
  assert.ok(C.parseTelegram('https://evil.example/flutter_dev').error);
  assert.equal(C.telegramUrl('flutter_dev'), 'https://t.me/flutter_dev');
});

test('project names must be unique (case-insensitive)', () => {
  const s = seed();
  const roles = { primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-marwa' };
  assert.ok(C.validateProject({ name: 'تطبيق العملاء', status: 'active', ...roles }, s).errors.name);
  assert.ok(C.validateProject({ name: 'تطبيق العملاء', status: 'active', ...roles }, s, { editingId: 'prj-customer' }).ok);
  assert.ok(C.validateProject({ name: 'Project X', status: 'active', ...roles }, s).ok);
});

test('cleanText strips control and bidi-override characters', () => {
  assert.equal(C.cleanText('  a‮b\u0000c  '), 'a b c');
  assert.equal(C.cleanText('line1\r\n\r\n\r\nline2', true), 'line1\n\nline2');
});

test('sanitizeState drops invalid records and repairs references', () => {
  const s = seed();
  s.tasks.push({ id: 'tsk-orphan', projectId: 'prj-missing', title: 'x', status: 'todo', due: '2026-12-20' });
  s.tasks.push({ id: 'bad id with spaces', projectId: 'prj-admin', title: 'x' });
  s.tasks[0].assigneeId = 'dev-ghost';
  s.tasks[1].status = 'blocked';
  s.tasks[1].blocker = '';
  s.developers[0].photo = 'javascript:alert(1)';
  s.developers[1].telegram = '<script>';
  s.reservations.push({ id: 'res-bad', projectId: 'prj-admin', method: 'TRACE', path: '/x', scope: 'y', developerId: 'dev-hadel' });

  const { state, dropped } = C.sanitizeState(JSON.parse(JSON.stringify(s)));
  assert.equal(dropped, 3);
  assert.ok(!state.tasks.some((t) => t.id === 'tsk-orphan'));
  assert.ok(state.developers.some((d) => d.id === state.tasks[0].assigneeId));
  assert.ok(state.tasks[1].blocker.length > 0, 'blocked task always has a blocker text');
  assert.equal(state.developers[0].photo, '');
  assert.equal(state.developers[1].telegram, '');
});

test('sanitizeState rejects unrecognised payloads', () => {
  assert.throws(() => C.sanitizeState(null));
  assert.throws(() => C.sanitizeState([]));
  assert.throws(() => C.sanitizeState({ version: 999 }));
  assert.throws(() => C.sanitizeState({ version: 1, developers: [] }));
});

test('follow-ups surface blocked, overdue, shared endpoints and idle members', () => {
  const s = seed();
  const kinds = C.followUps(s, NOW).map((i) => i.kind);
  assert.ok(kinds.includes('blocked'));
  assert.ok(kinds.includes('overdue'));
  assert.ok(kinds.includes('shared_endpoint'));
  assert.equal(kinds[0], 'blocked', 'most urgent first');
});
