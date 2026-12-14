// Per-network failure allowance for new browsers
// (supabase/migrations/20261213233000_login_network_allowance.sql), against a
// throwaway local Postgres. Codes are generated at runtime for temporary test
// members and never printed. Skipped when Postgres binaries are missing.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const pg = require('./support/local-postgres.js');

const env = pg.available();
const skip = env.bin ? false : env.reason;
const HEADER = 'x-test-client-ip'; // stands in for the platform's trusted header

test('login network allowance (local Postgres)', { skip }, async (t) => {
  const db = pg.start();
  t.after(() => db.stop());

  const asOwner = (q) => {
    const r = db.sql(q);
    if (!r.ok) throw new Error(r.error);
    return r.out;
  };
  const provision = (name) => JSON.parse(asOwner(
    `select json_build_object('id', member_id, 'code', code) from private.provision_member('${name}', false, true)`));
  const wrong = () => Array.from({ length: 16 }, () => crypto.randomInt(10)).join('');
  const args = (code, device) => `'${code}'` + (device ? `, '${device}'` : '');
  /** tw_login as the Data API would run it, with the given request headers. */
  const login = (code, headers, device) => {
    const r = db.sql(`select public.tw_login(${args(code, device)})`, { role: 'anon', headers });
    if (!r.ok) throw new Error(r.error);
    return JSON.parse(r.out);
  };
  const from = (ip) => ({ [HEADER]: ip });
  const configure = (settings) => {
    asOwner('delete from private.login_attempts');
    asOwner(`update private.auth_settings set client_ip_header = '${HEADER}', client_ip_hop = 0, ipv6_prefix = 48,
      max_failures_new = 30, new_window = '1 minute', max_failures_per_client = 3, client_window = '15 minutes'`);
    if (settings) asOwner('update private.auth_settings set ' + settings);
  };
  const failures = (where) => asOwner(`select count(*) from private.login_attempts where not succeeded${where ? ' and ' + where : ''}`);

  const member = provision('Test Allowance Member');
  const other = provision('Test Allowance Other');

  await t.test('off by default: no network is recorded and behaviour is unchanged', () => {
    assert.equal(asOwner('select coalesce(client_ip_header, \'off\') from private.auth_settings'), 'off');
    asOwner('update private.auth_settings set max_failures_new = 2');
    login(wrong(), from('203.0.113.1'));
    login(wrong(), from('203.0.113.2'));
    assert.equal(login(member.code, from('203.0.113.3')).error, 'rate_limited', 'one shared allowance, as before');
    assert.equal(failures('client_key is not null'), '0');
  });

  await t.test('one network using up its allowance does not block another new browser', () => {
    configure();
    for (let i = 0; i < 3; i++) assert.equal(login(wrong(), from('203.0.113.10')).error, 'invalid_credentials');
    assert.equal(login(wrong(), from('203.0.113.10')).error, 'rate_limited');
    assert.equal(login(member.code, from('203.0.113.10')).error, 'rate_limited', 'that network waits, even with a right code');
    const ok = login(member.code, from('198.51.100.20'));
    assert.equal(ok.ok, true, 'a new browser elsewhere still signs in');
    assert.equal(failures(), '3', 'refused attempts are not counted');
  });

  await t.test('the shared cap is unchanged, so spreading guesses over networks gains nothing', () => {
    configure('max_failures_new = 6');
    for (let i = 0; i < 6; i++) assert.equal(login(wrong(), from('192.0.2.' + (i + 1))).error, 'invalid_credentials');
    assert.equal(login(wrong(), from('192.0.2.200')).error, 'rate_limited', 'a fresh network still meets the shared cap');
    assert.equal(failures(), '6');
  });

  await t.test('a forged X-Forwarded-For does not change the network', () => {
    configure();
    for (let i = 0; i < 3; i++) login(wrong(), { [HEADER]: '203.0.113.30', 'x-forwarded-for': '10.0.0.' + i });
    assert.equal(login(wrong(), { [HEADER]: '203.0.113.30', 'x-forwarded-for': '10.9.9.9' }).error, 'rate_limited');
  });

  await t.test('list headers use the entry appended by the nearest proxy, not what the caller prepended', () => {
    configure(`client_ip_header = 'x-forwarded-for', client_ip_hop = 0`);
    for (let i = 0; i < 3; i++) login(wrong(), { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.40` });
    assert.equal(login(wrong(), { 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 203.0.113.40' }).error, 'rate_limited');
    assert.equal(asOwner(`select string_agg(distinct client_key, ',') from private.login_attempts`), '203.0.113.40');
    configure(`client_ip_header = 'x-forwarded-for', client_ip_hop = 1`);
    login(wrong(), { 'x-forwarded-for': '9.9.9.9, 203.0.113.41, 172.16.0.1' });
    assert.equal(asOwner(`select client_key from private.login_attempts`), '203.0.113.41', 'hop 1 = second from the right');
  });

  await t.test('IPv6 addresses are grouped by prefix', () => {
    configure();
    login(wrong(), from('2001:db8:1:2::1'));
    login(wrong(), from('2001:db8:1:ffff::9'));
    login(wrong(), from('2001:db8:1::abcd'));
    assert.equal(login(wrong(), from('2001:db8:1:7::1')).error, 'rate_limited', 'same /48');
    assert.equal(login(wrong(), from('2001:db8:2::1')).error, 'invalid_credentials', 'another /48');
    assert.equal(asOwner(`select string_agg(distinct client_key, ',' order by client_key) from private.login_attempts`), '2001:db8:1::/48,2001:db8:2::/48');
    configure();
    login(wrong(), from('::ffff:203.0.113.50'));
    assert.equal(asOwner('select client_key from private.login_attempts'), '203.0.113.50', 'IPv4-mapped is not lumped into one IPv6 block');
  });

  await t.test('a missing or unreadable header falls back to the shared cap only', () => {
    configure('max_failures_new = 4');
    [{}, from(''), from('not-an-ip'), from('999.1.1.1'), from('x'.repeat(2000)), { [HEADER]: ' , ' }].forEach((h) => {
      assert.ok(['invalid_credentials', 'rate_limited'].includes(login(wrong(), h).error));
    });
    assert.equal(failures('client_key is not null'), '0');
    assert.equal(failures(), '4', 'still capped by the shared allowance');
  });

  await t.test('parallel guesses from one network cannot exceed its allowance', async () => {
    configure();
    const results = await Promise.all(Array.from({ length: 15 }, () =>
      db.sqlAsync(`select public.tw_login('${wrong()}')->>'error'`, { role: 'anon', headers: from('203.0.113.60') })));
    assert.equal(results.filter((r) => r.out === 'invalid_credentials').length, 3);
    assert.equal(results.filter((r) => r.out === 'rate_limited').length, 12);
  });

  await t.test('a browser that signed in before is not limited by its network', () => {
    configure();
    const device = login(other.code, from('203.0.113.70')).device_token;
    for (let i = 0; i < 3; i++) login(wrong(), from('203.0.113.70'));
    assert.equal(login(other.code, from('203.0.113.70')).error, 'rate_limited', 'a new browser on that network waits');
    assert.equal(login(other.code, from('203.0.113.70'), device).ok, true, 'the known browser does not');
    assert.equal(failures('bucket <> \'new\''), '0');
  });

  await t.test('the window clears: a network can try again later', () => {
    configure();
    for (let i = 0; i < 3; i++) login(wrong(), from('203.0.113.80'));
    asOwner(`update private.login_attempts set attempted_at = attempted_at - interval '16 minutes'`);
    assert.equal(login(member.code, from('203.0.113.80')).ok, true);
  });

  await t.test('settings reject unsafe values', () => {
    ['client_ip_header = \'X-Bad Header\'', 'client_ip_header = \'a;b\'', 'client_ip_hop = -1', 'max_failures_per_client = 0',
      'ipv6_prefix = 128', "client_window = '2 days'"].forEach((s) => {
      assert.equal(db.sql(`update private.auth_settings set ${s}`).ok, false, s);
    });
  });

  await t.test('the helper and the recorded networks stay private', () => {
    ['anon', 'authenticated'].forEach((role) => {
      assert.match(db.sql('select private.client_key()', { role }).error, /permission denied/);
      assert.match(db.sql('select client_key from private.login_attempts', { role }).error, /permission denied/);
      assert.match(db.sql(`update private.auth_settings set client_ip_header = null`, { role }).error, /permission denied/);
    });
  });

  asOwner(`delete from private.members where id in ('${member.id}', '${other.id}')`);
});
