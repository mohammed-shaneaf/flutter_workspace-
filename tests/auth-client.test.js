// Tests for js/auth-client.js with a mocked fetch (no network).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../js/auth-client.js');

const URL = 'https://puxzezsefkbhbyjecbfm.supabase.co';
const KEY = 'sb_publishable_test_only';

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const { status, body } = handler(url, JSON.parse(init.body));
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  };
  return { fn, calls };
}

test('normalizeCode keeps 16 digits as a string, including leading zeros', () => {
  assert.deepEqual(A.normalizeCode('0012345678901234'), { code: '0012345678901234', error: '' });
  assert.equal(A.normalizeCode('0012 3456 7890 1234').code, '0012345678901234');
  assert.equal(A.normalizeCode('0012-3456-7890-1234').code, '0012345678901234');
  assert.equal(A.normalizeCode('٠٠١٢٣٤٥٦٧٨٩٠١٢٣٤').code, '0012345678901234');
  assert.equal(A.normalizeCode('۰۰۱۲۳۴۵۶۷۸۹۰۱۲۳۴').code, '0012345678901234');
  assert.equal(A.normalizeCode('\u200F0012 3456\u2069 7890 1234\u200E\n').code, '0012345678901234', 'pasted with direction marks');
  ['', null, '123', '12345678901234567', '1234abcd90123456', '1234.5678.9012.3456'].forEach((bad) => {
    const r = A.normalizeCode(bad);
    assert.equal(r.code, '');
    assert.match(r.error, /[؀-ۿ]/, 'Arabic message for ' + bad);
  });
});

test('login posts only the code to tw_login with the publishable key', async () => {
  const m = mockFetch(() => ({ status: 200, body: { ok: true, session_token: 'a'.repeat(64), expires_at: '2026-12-14T00:00:00Z', member: { id: 'm1', display_name: 'A', is_admin: false } } }));
  const c = A.createClient({ url: URL, publishableKey: KEY, fetch: m.fn });
  const res = await c.login('0012 3456 7890 1234');
  assert.equal(res.token, 'a'.repeat(64));
  assert.equal(res.member.id, 'm1');
  assert.equal(m.calls.length, 1);
  assert.equal(m.calls[0].url, URL + '/rest/v1/rpc/tw_login');
  assert.equal(m.calls[0].init.method, 'POST', 'never GET: codes must not end up in URLs or logs');
  assert.deepEqual(m.calls[0].body, { p_code: '0012345678901234' });
  assert.equal(m.calls[0].init.headers.apikey, KEY);
  assert.equal('Authorization' in m.calls[0].init.headers, false, 'no bearer token is invented from the key');
  assert.equal(m.calls[0].init.credentials, 'omit');
});

test('login maps server answers to generic errors and does not call the server for bad formats', async () => {
  const m = mockFetch((url, body) => ({ status: 200, body: body.p_code === '1111111111111111' ? { ok: false, error: 'rate_limited' } : { ok: false, error: 'invalid_credentials' } }));
  const c = A.createClient({ url: URL, publishableKey: KEY, fetch: m.fn });
  await assert.rejects(c.login('2222222222222222'), (e) => e.kind === 'invalid_credentials');
  await assert.rejects(c.login('1111111111111111'), (e) => e.kind === 'rate_limited');
  await assert.rejects(c.login('123'), (e) => e.kind === 'invalid_format');
  assert.equal(m.calls.length, 2);
  assert.equal(A.messageFor({ kind: 'invalid_credentials' }), 'رمز الدخول غير صحيح.');
});

test('protected calls send the session token and surface revocation', async () => {
  const m = mockFetch((url) => url.endsWith('tw_members')
    ? { status: 403, body: { code: '28000', message: 'not_authenticated' } }
    : { status: 200, body: { member: { id: 'm1' } } });
  const c = A.createClient({ url: URL, publishableKey: KEY, fetch: m.fn });
  assert.equal((await c.session('b'.repeat(64))).id, 'm1');
  assert.deepEqual(m.calls[0].body, { p_token: 'b'.repeat(64) });
  await assert.rejects(c.members('b'.repeat(64)), (e) => e.kind === 'not_authenticated');
});

test('an unconfigured client never sends anything', async () => {
  const m = mockFetch(() => ({ status: 200, body: {} }));
  for (const cfg of [{}, { url: URL, publishableKey: '' }, { url: 'http://evil.example', publishableKey: KEY }]) {
    const c = A.createClient(Object.assign({ fetch: m.fn }, cfg));
    assert.equal(c.configured, false);
    await assert.rejects(c.login('0012345678901234'), (e) => e.kind === 'not_configured');
  }
  assert.equal(m.calls.length, 0);
});

test('network failures become a friendly error', async () => {
  const c = A.createClient({ url: URL, publishableKey: KEY, fetch: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(c.login('0012345678901234'), (e) => e.kind === 'network');
});

/** A session controller over in-memory token storage and a scripted client. */
function controller(overrides) {
  const views = [];
  const mem = { token: 'a'.repeat(64), device: null };
  const client = Object.assign({
    session: async () => ({ id: 'm1', display_name: 'A' }),
    members: async () => [{ id: 'm1', display_name: 'A', active: true }],
    logout: async () => ({ ok: true }),
    login: async () => ({ token: 'b'.repeat(64), deviceToken: 'd'.repeat(64), member: {} })
  }, overrides);
  const c = A.createSessionController({
    client, getToken: () => mem.token, setToken: (t) => { mem.token = t; },
    getDevice: () => mem.device, setDevice: (t) => { mem.device = t; },
    onChange: (v) => views.push(v)
  });
  return { c, mem, views, last: () => views[views.length - 1] };
}
const failing = (kind) => async () => { const e = new Error(kind); e.kind = kind; throw e; };
const holdsData = (views) => views.some((v) => v.members || v.member);

test('session check: a revoked or expired session discards the token', async () => {
  const s = controller({ session: failing('not_authenticated') });
  await s.c.check();
  assert.equal(s.mem.token, null);
  assert.equal(s.last().state, 'signed-out');
  assert.match(s.last().message, /انتهت الجلسة/);
  assert.equal(holdsData(s.views), false);
});

test('session check: network or server trouble keeps the token, shows retry, grants nothing', async () => {
  for (const kind of ['network', 'server']) {
    let down = true;
    const s = controller({ session: async () => { if (down) await failing(kind)(); return { id: 'm1' }; } });
    await s.c.check();
    assert.equal(s.mem.token, 'a'.repeat(64), kind);
    assert.equal(s.last().state, 'retry');
    assert.equal(holdsData(s.views), false, 'no protected data without a server check');
    down = false;
    await s.c.check();
    assert.equal(s.last().state, 'signed-in');
    assert.equal(s.last().members.length, 1);
  }
});

test('session check: the connection dropping while loading members also means retry', async () => {
  const s = controller({ members: failing('network') });
  await s.c.check();
  assert.equal(s.last().state, 'retry');
  assert.notEqual(s.mem.token, null);
});

test('logout that cannot reach the server keeps the token until retried or forgotten', async () => {
  const s = controller({ logout: failing('network') });
  await s.c.logout();
  assert.equal(s.last().state, 'retry');
  assert.equal(s.last().logoutPending, true);
  assert.notEqual(s.mem.token, null);
  s.c.forget();
  assert.equal(s.mem.token, null);
});

test('a late session answer cannot bring a signed-out page back', async () => {
  let release;
  const s = controller({ session: () => new Promise((resolve) => { release = resolve; }) });
  const pending = s.c.check();
  s.c.forget();
  release({ id: 'm1' });
  await pending;
  assert.equal(s.last().state, 'signed-out');
});

test('login remembers the device token and sends it next time', async () => {
  const s = controller();
  await s.c.login('0012345678901234');
  assert.equal(s.mem.device, 'd'.repeat(64));
  const m = mockFetch(() => ({ status: 200, body: { ok: true, session_token: 'x', device_token: 'd'.repeat(64), member: {} } }));
  const c = A.createClient({ url: URL, publishableKey: KEY, fetch: m.fn });
  await c.login('0012345678901234', 'd'.repeat(64));
  assert.deepEqual(m.calls[0].body, { p_code: '0012345678901234', p_device: 'd'.repeat(64) });
});

test('a hung request times out as a network error', async () => {
  const hang = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const c = A.createClient({ url: URL, publishableKey: KEY, fetch: hang, timeoutMs: 20 });
  await assert.rejects(c.session('b'.repeat(64)), (e) => e.kind === 'network');
});

test('logout says whether the server confirmed it or only this browser forgot the session', async () => {
  const ok = controller();
  await ok.c.logout();
  assert.equal(ok.last().state, 'signed-out');
  assert.equal(ok.last().serverRevoked, true);
  assert.equal(ok.last().tone, 'success');
  assert.equal(ok.last().message, A.SIGN_OUT.revoked);

  const down = controller({ logout: failing('network') });
  await down.c.logout();
  assert.equal(down.last().state, 'retry', 'never reported as signed out while the server may still accept it');
  down.c.forget();
  assert.equal(down.mem.token, null);
  assert.equal(down.last().serverRevoked, false);
  assert.equal(down.last().tone, 'warning');
  assert.match(down.last().message, /هذا المتصفح فقط/);
  assert.match(down.last().message, /لم يؤكّد الخادم/);
});

test('an expired session is reported as an ended session, not as a wrong code', async () => {
  const s = controller({ session: failing('not_authenticated') });
  await s.c.check();
  assert.equal(s.last().tone, 'error');
  assert.equal(s.last().serverRevoked, false);
});

test('an endpoint the server does not have yet is "unavailable", not an outage or a sign-out', async () => {
  const m = mockFetch(() => ({ status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.tw_workspace(p_token) in the schema cache' } }));
  const c = A.createClient({ url: URL, publishableKey: KEY, fetch: m.fn });
  await assert.rejects(c.call('tw_workspace', { p_token: 'b'.repeat(64) }), (e) => e.kind === 'unavailable');
  const other = mockFetch(() => ({ status: 404, body: { code: 'PGRST205', message: 'not found' } }));
  await assert.rejects(A.createClient({ url: URL, publishableKey: KEY, fetch: other.fn }).call('tw_x', {}), (e) => e.kind === 'server');
});

test('a pasted code never leaves the request body', async () => {
  const code = '0000 1111 2222 3333';
  const m = mockFetch(() => ({ status: 200, body: { ok: false, error: 'invalid_credentials' } }));
  const c = A.createClient({ url: URL, publishableKey: KEY, fetch: m.fn });
  const logged = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  Object.keys(orig).forEach((k) => { console[k] = (...a) => logged.push(a.join(' ')); });
  try {
    await assert.rejects(c.login(code), (e) => e.kind === 'invalid_credentials' && !String(e.message).includes('0000'));
  } finally { Object.assign(console, orig); }
  assert.equal(m.calls[0].url.includes('0000111122223333'), false);
  assert.equal(JSON.stringify(m.calls[0].init.headers).includes('0000111122223333'), false);
  assert.equal(m.calls[0].body.p_code, '0000111122223333', 'leading zeros kept');
  assert.equal(logged.length, 0, 'nothing written to the console');
});
