// Authentication and authorization tests for the member-code login
// (supabase/migrations/*_member_code_auth.sql), run against a throwaway local
// Postgres that imitates Supabase's roles and default grants.
//
// Codes used here are generated at runtime for temporary test members and
// never printed. Skipped when Postgres server binaries are not installed.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const pg = require('./support/local-postgres.js');

const env = pg.available();
const skip = env.bin ? false : env.reason;

let db;
let ipSeq = 0;
const nextIp = () => `198.51.100.${(++ipSeq % 250) + 1}`;

/** Calls an exposed endpoint the way the Data API would: role anon, with a client IP. */
function call(fn, args, ip) {
  const list = args.map((a) => (a === null ? 'null' : `'${String(a).replace(/'/g, "''")}'`)).join(', ');
  const r = db.sql(`select public.${fn}(${list})`, { role: 'anon', ip: ip || nextIp() });
  return r.ok ? { ok: true, body: JSON.parse(r.out) } : { ok: false, error: r.error };
}
const asOwner = (q) => {
  const r = db.sql(q);
  if (!r.ok) throw new Error(r.error);
  return r.out;
};
const provision = (name, isAdmin) => JSON.parse(asOwner(
  `select json_build_object('id', member_id, 'code', code) from private.provision_member('${name}', ${!!isAdmin}, true)`));
const randomWrongCode = () => Array.from({ length: 16 }, () => crypto.randomInt(10)).join('');
const login = (code, ip) => call('tw_login', [code], ip).body;

test('member-code auth (local Postgres)', { skip }, async (t) => {
  db = pg.start();
  t.after(() => db.stop());

  const a = provision('Test Member A');
  const b = provision('Test Member B');
  const admin = provision('Test Admin', true);

  await t.test('codes are 16-digit strings, unique, and only stored as bcrypt hashes', () => {
    [a, b, admin].forEach((m) => assert.match(m.code, /^[0-9]{16}$/));
    assert.equal(new Set([a.code, b.code, admin.code]).size, 3);
    const hashes = asOwner(`select string_agg(code_hash, '|') from private.members`);
    assert.ok(hashes.split('|').every((h) => /^\$2a\$10\$/.test(h)), 'bcrypt with cost 10');
    [a, b, admin].forEach((m) => assert.equal(hashes.includes(m.code), false, 'no readable code stored'));
    const cols = asOwner(`select string_agg(column_name, ',') from information_schema.columns where table_schema = 'private' and table_name = 'members'`);
    assert.equal(/(^|,)code(,|$)/.test(cols), false, 'no plain code column');
  });

  await t.test('the generator is uniform over digits and keeps leading zeros', () => {
    const codes = asOwner(`select string_agg(private.generate_code(), ',') from generate_series(1, 2000)`).split(',');
    assert.ok(codes.every((c) => /^[0-9]{16}$/.test(c)));
    assert.ok(codes.some((c) => c[0] === '0'), 'leading zero appears and is kept');
    const counts = Array(10).fill(0);
    codes.join('').split('').forEach((d) => counts[d]++);
    const expected = (2000 * 16) / 10;
    const chi2 = counts.reduce((s, c) => s + ((c - expected) ** 2) / expected, 0);
    assert.ok(chi2 < 33.7, 'digit frequencies look uniform (chi² ' + chi2.toFixed(1) + ', p≈0.0001 cutoff)');
  });

  let tokenA;
  let tokenB;

  await t.test('1. two members each sign in with their own code', () => {
    const ra = login(a.code);
    const rb = login(b.code);
    assert.equal(ra.ok, true);
    assert.equal(rb.ok, true);
    assert.equal(ra.member.id, a.id);
    assert.equal(rb.member.id, b.id);
    assert.match(ra.session_token, /^[0-9a-f]{64}$/);
    assert.notEqual(ra.session_token, rb.session_token);
    assert.ok(Date.parse(ra.expires_at) > Date.now() + 11 * 3600e3, 'expires in about 12 hours');
    tokenA = ra.session_token;
    tokenB = rb.session_token;
    assert.equal(call('tw_session', [tokenA]).body.member.id, a.id);
    assert.equal(call('tw_session', [tokenB]).body.member.id, b.id);
    const stored = asOwner(`select count(*) from private.member_sessions where token_hash = sha256(decode('${tokenA}', 'hex'))`);
    assert.equal(stored, '1', 'only the SHA-256 of the token is stored');
    assert.equal(asOwner(`select count(*) from private.member_sessions where encode(token_hash, 'hex') = '${tokenA}'`), '0');
  });

  await t.test('a code with leading zeros is handled as a string', () => {
    const z = provision('Test Leading Zero');
    asOwner(`update private.members set code_hash = extensions.crypt('0000012345678901', extensions.gen_salt('bf', 10)) where id = '${z.id}'`);
    assert.equal(login('0000012345678901').member.id, z.id);
    assert.equal(login('12345678901').ok, false, 'the number without zeros is not accepted');
    asOwner(`delete from private.members where id = '${z.id}'`);
  });

  await t.test('2. wrong and malformed codes get the same generic error', () => {
    const inputs = [randomWrongCode(), '123', a.code + '0', a.code.slice(0, 15) + 'x', ' ' + a.code, '', null, "1' or '1'='1"];
    inputs.forEach((input) => {
      const r = call('tw_login', [input]);
      assert.equal(r.ok, true);
      assert.deepEqual(r.body, { ok: false, error: 'invalid_credentials' });
    });
  });

  await t.test('3. unauthenticated callers cannot read protected member data', () => {
    // Through the exposed endpoints, without a valid session.
    [null, '', 'not-a-token', 'f'.repeat(64), tokenA.slice(0, 63) + (tokenA[63] === '0' ? '1' : '0')].forEach((token) => {
      ['tw_members', 'tw_session'].forEach((fn) => {
        const r = call(fn, [token]);
        assert.equal(r.ok, false, fn + ' must fail');
        assert.match(r.error, /not_authenticated/);
      });
    });
    // Directly, as the Data API roles.
    ['anon', 'authenticated'].forEach((role) => {
      ['members', 'member_sessions', 'member_devices', 'login_attempts', 'auth_settings'].forEach((table) => {
        const r = db.sql(`select * from private.${table}`, { role });
        assert.equal(r.ok, false);
        assert.match(r.error, /permission denied/, role + ' on ' + table);
      });
      ['update private.members set is_admin = true', "insert into private.member_sessions (member_id, token_hash, credential_version, expires_at) select id, sha256('x'), credential_version, now() + interval '1 day' from private.members"]
        .forEach((q) => assert.match(db.sql(q, { role }).error, /permission denied/));
      // Internal and admin-only functions are not callable.
      ["private.provision_member('X')", 'private.generate_code()', `private.issue_code('${a.id}')`, `private.disable_member('${a.id}')`,
        `private.require_session('${tokenA}')`, "private.member_for_code('1234567890123456')", `private.revoke_member_sessions('${a.id}', 'x')`]
        .forEach((f) => assert.match(db.sql(`select ${f}`, { role }).error, /permission denied/, f));
    });
    // Exactly the documented endpoints are callable by anon in exposed schemas.
    const exposed = asOwner(`select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'graphql_public') and has_function_privilege('anon', p.oid, 'execute')`);
    assert.equal(exposed, ['tw_admin_disable_member', 'tw_admin_replace_code', 'tw_delete_project', 'tw_delete_task', 'tw_login', 'tw_logout',
      'tw_members', 'tw_release_reservation', 'tw_reserve_endpoint', 'tw_save_project', 'tw_save_task', 'tw_session',
      'tw_update_profile', 'tw_workspace'].join(','));
    // In `private`, anon may execute only the endpoint implementations.
    // (Postgres grants EXECUTE to PUBLIC on every new function, so this fails
    // if a later migration forgets to revoke it.)
    const privateExec = asOwner(`select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' and has_function_privilege('anon', p.oid, 'execute')`);
    assert.equal(privateExec, ['api_admin_disable_member', 'api_admin_replace_code', 'api_delete_project', 'api_delete_task',
      'api_list_members', 'api_login', 'api_logout', 'api_release_reservation', 'api_reserve_endpoint', 'api_save_project',
      'api_save_task', 'api_session', 'api_update_profile', 'api_workspace'].join(','));
    // No exposed tables or views at all.
    assert.equal(asOwner(`select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'graphql_public') and c.relkind in ('r', 'v', 'm', 'p', 'f')`), '0');
    // With a valid session, member data is returned without any credential data.
    const list = call('tw_members', [tokenA]).body;
    assert.ok(list.some((m) => m.id === b.id && m.display_name === 'Test Member B'));
    assert.equal(JSON.stringify(list).includes('$2a$'), false);
    assert.deepEqual(Object.keys(list[0]).sort(), ['active', 'display_name', 'id', 'is_admin']);
  });

  await t.test('admin endpoints require an admin session', () => {
    const r1 = call('tw_admin_replace_code', [tokenA, b.id]);
    assert.equal(r1.ok, false);
    assert.match(r1.error, /forbidden/);
    const r2 = call('tw_admin_disable_member', [null, b.id]);
    assert.match(r2.error, /not_authenticated/);
    assert.equal(login(b.code).ok, true, 'nothing changed for B');
  });

  let adminToken;
  await t.test('4+5. a replaced code stops working and its sessions are rejected', () => {
    adminToken = login(admin.code).session_token;
    const extraB = login(b.code).session_token;
    const replaced = call('tw_admin_replace_code', [adminToken, b.id]).body;
    assert.equal(replaced.member_id, b.id);
    assert.match(replaced.code, /^[0-9]{16}$/);
    assert.notEqual(replaced.code, b.code);
    assert.deepEqual(login(b.code), { ok: false, error: 'invalid_credentials' }, 'old code rejected');
    [tokenB, extraB].forEach((tok) => assert.match(call('tw_session', [tok]).error, /not_authenticated/, 'old session rejected'));
    assert.match(call('tw_members', [tokenB]).error, /not_authenticated/);
    const fresh = login(replaced.code);
    assert.equal(fresh.member.id, b.id, 'new code works');
    assert.equal(call('tw_session', [tokenA]).body.member.id, a.id, 'other members are unaffected');
    assert.equal(asOwner(`select count(*) from private.member_sessions where member_id = '${b.id}' and revoke_reason = 'code_replaced'`) >= '2', true);
  });

  await t.test('4+5. a disabled member cannot sign in and their sessions are rejected', () => {
    assert.match(call('tw_admin_disable_member', [adminToken, admin.id]).error, /cannot disable your own account/);
    assert.deepEqual(call('tw_admin_disable_member', [adminToken, a.id]).body, { ok: true });
    assert.deepEqual(login(a.code), { ok: false, error: 'invalid_credentials' }, 'same generic error');
    assert.match(call('tw_session', [tokenA]).error, /not_authenticated/);
    assert.match(call('tw_members', [tokenA]).error, /not_authenticated/);
    assert.equal(asOwner(`select code_hash is null and disabled_at is not null from private.members where id = '${a.id}'`), 't');
    // Re-enabling issues a brand-new code; the disabled one never works again.
    const newCode = asOwner(`select private.enable_member('${a.id}')`);
    assert.match(newCode, /^[0-9]{16}$/);
    assert.equal(login(a.code).ok, false);
    assert.match(call('tw_session', [tokenA]).error, /not_authenticated/, 'old session stays revoked');
    assert.equal(login(newCode).member.id, a.id);
  });

  await t.test('logout and expiry end a session', () => {
    const tok = login(admin.code).session_token;
    assert.deepEqual(call('tw_logout', [tok]).body, { ok: true });
    assert.match(call('tw_session', [tok]).error, /not_authenticated/);
    assert.deepEqual(call('tw_logout', ['garbage']).body, { ok: true }, 'idempotent');
    const tok2 = login(admin.code).session_token;
    asOwner(`update private.member_sessions set expires_at = now() - interval '1 second' where token_hash = sha256(decode('${tok2}', 'hex'))`);
    assert.match(call('tw_session', [tok2]).error, /not_authenticated/);
  });

  const resetLimits = (settings) => {
    asOwner('delete from private.login_attempts');
    asOwner('update private.auth_settings set ' + (settings || 'max_failures_new = 30, max_failures_known = 10'));
  };
  /** Wraps a private function so that it pauses, to hold a race window open. */
  async function slowed(name, argTypes, params, body, during) {
    asOwner(`alter function private.${name}(${argTypes}) rename to ${name}_real`);
    asOwner(`create function private.${name}(${params}) ${body}`);
    try {
      await during();
    } finally {
      asOwner(`drop function private.${name}(${argTypes})`);
      asOwner(`alter function private.${name}_real(${argTypes}) rename to ${name}`);
    }
  }
  const slowMatch = (during) => slowed('member_for_code', 'text', 'p_code text',
    `returns uuid language plpgsql volatile set search_path = '' as $f$ declare v uuid; begin v := private.member_for_code_real(p_code); if v is not null then perform pg_sleep(1.5); end if; return v; end $f$`, during);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const anon = (q) => db.sqlAsync(q, { role: 'anon' });
  const loginWith = (code, device) => call('tw_login', device ? [code, device] : [code]).body;

  await t.test('parallel guesses cannot slip past the rate limit', async () => {
    resetLimits('max_failures_new = 3');
    const results = await Promise.all(Array.from({ length: 20 }, () =>
      anon(`select public.tw_login('${randomWrongCode()}')->>'error'`)));
    assert.equal(results.filter((r) => r.out === 'invalid_credentials').length, 3, 'only the allowed number were checked');
    assert.equal(results.filter((r) => r.out === 'rate_limited').length, 17);
    assert.equal(asOwner('select count(*) from private.login_attempts'), '3');
  });

  await t.test('a code replaced while it is being used to sign in yields no session', async () => {
    resetLimits();
    const c = provision('Test Race');
    // Widen the gap between "code matched" and "session created", in this
    // throwaway database only, so the replacement lands inside it every time.
    asOwner(`alter function private.member_for_code(text) rename to member_for_code_real`);
    asOwner(`create function private.member_for_code(p_code text) returns uuid language plpgsql volatile set search_path = '' as
      $f$ declare v uuid; begin v := private.member_for_code_real(p_code); if v is not null then perform pg_sleep(1.5); end if; return v; end $f$`);
    try {
      const signingIn = db.sqlAsync(`select public.tw_login('${c.code}')`, { role: 'anon' });
      await new Promise((resolve) => setTimeout(resolve, 600));
      asOwner(`select private.issue_code('${c.id}')`);
      const body = JSON.parse((await signingIn).out);
      assert.deepEqual(body, { ok: false, error: 'invalid_credentials' });
      assert.equal(asOwner(`select count(*) from private.member_sessions where member_id = '${c.id}' and revoked_at is null`), '0');
    } finally {
      asOwner('drop function private.member_for_code(text)');
      asOwner('alter function private.member_for_code_real(text) rename to member_for_code');
      asOwner(`delete from private.members where id = '${c.id}'`);
    }
  });

  await t.test('a member disabled while signing in gets no session', async () => {
    resetLimits();
    const c = provision('Test Disable Race');
    await slowMatch(async () => {
      const signingIn = anon(`select public.tw_login('${c.code}')`);
      await pause(600);
      asOwner(`select private.disable_member('${c.id}')`);
      assert.equal(JSON.parse((await signingIn).out).ok, false);
      assert.equal(asOwner(`select count(*) from private.member_sessions where member_id = '${c.id}' and revoked_at is null`), '0');
    });
    asOwner(`delete from private.members where id = '${c.id}'`);
  });

  await t.test('two admins disabling each other at once cannot both succeed', async () => {
    resetLimits();
    const x = provision('Test Admin X', true);
    const y = provision('Test Admin Y', true);
    const tx = login(x.code).session_token;
    const ty = login(y.code).session_token;
    await slowed('disable_member', 'uuid', 'p_member_id uuid',
      `returns void language plpgsql volatile set search_path = '' as $f$ begin perform pg_sleep(1); perform private.disable_member_real(p_member_id); end $f$`,
      async () => {
        const results = await Promise.all([
          anon(`select public.tw_admin_disable_member('${tx}', '${y.id}')`),
          anon(`select public.tw_admin_disable_member('${ty}', '${x.id}')`)]);
        assert.equal(results.filter((r) => r.ok).length, 1, results.map((r) => r.error).join(' '));
      });
    assert.equal(asOwner(`select count(*) from private.members where id in ('${x.id}', '${y.id}') and disabled_at is null`), '1');
    asOwner(`delete from private.members where id in ('${x.id}', '${y.id}')`);
  });

  await t.test('admin rights cannot be taken away in the middle of an admin action', async () => {
    resetLimits();
    const boss = provision('Test Admin Z', true);
    const target = provision('Test Target');
    const tok = login(boss.code).session_token;
    await slowed('issue_code', 'uuid', 'p_member_id uuid',
      `returns text language plpgsql volatile set search_path = '' as $f$ begin perform pg_sleep(1.5); return private.issue_code_real(p_member_id); end $f$`,
      async () => {
        const action = anon(`select public.tw_admin_replace_code('${tok}', '${target.id}')->>'member_id'`);
        await pause(500);
        const started = Date.now();
        await db.sqlAsync(`update private.members set is_admin = false where id = '${boss.id}'`);
        assert.ok(Date.now() - started > 600, 'the demotion waited for the action to finish');
        assert.equal((await action).out, target.id);
      });
    assert.match(call('tw_admin_replace_code', [tok, target.id]).error, /forbidden/);
    asOwner(`delete from private.members where id in ('${boss.id}', '${target.id}')`);
  });

  await t.test('parallel logout and protected reads end with the session rejected', async () => {
    resetLimits();
    const tok = login(admin.code).session_token;
    const results = await Promise.all([
      ...Array.from({ length: 5 }, () => anon(`select public.tw_members('${tok}')`)),
      anon(`select public.tw_logout('${tok}')`),
      ...Array.from({ length: 5 }, () => anon(`select public.tw_session('${tok}')`))]);
    results.filter((r) => !r.ok).forEach((r) => assert.match(r.error, /not_authenticated/));
    assert.equal(results[5].ok, true, 'logout succeeded');
    assert.match(call('tw_session', [tok]).error, /not_authenticated/);
  });

  await t.test('failed guesses from new browsers do not block browsers that signed in before', () => {
    resetLimits('max_failures_new = 5, max_failures_known = 3');
    const first = loginWith(admin.code);
    const device = first.device_token;
    assert.match(device, /^[0-9a-f]{64}$/);
    assert.equal(asOwner(`select count(*) from private.member_devices where encode(token_hash, 'hex') = '${device}'`), '0', 'only the hash is stored');
    // A flood of wrong codes, with whatever IP headers the attacker likes.
    for (let i = 0; i < 5; i++) assert.equal(login(randomWrongCode(), '192.0.2.' + i).error, 'invalid_credentials');
    assert.equal(login(randomWrongCode(), '192.0.2.99').error, 'rate_limited', 'changing X-Forwarded-For does not help');
    assert.equal(loginWith(admin.code).error, 'rate_limited', 'a new browser must wait');
    assert.equal(loginWith(admin.code, 'f'.repeat(64)).error, 'rate_limited', 'a made-up device token is just a new browser');
    const again = loginWith(admin.code, device);
    assert.equal(again.ok, true, 'the known browser still signs in');
    assert.equal(again.device_token, device, 'and keeps its device token');
    // The known browser has its own limit too.
    for (let i = 0; i < 3; i++) assert.equal(loginWith(randomWrongCode(), device).error, 'invalid_credentials');
    assert.equal(loginWith(admin.code, device).error, 'rate_limited');
  });

  await t.test('a flood of new browsers clears by itself after the short window', () => {
    asOwner(`update private.login_attempts set attempted_at = attempted_at - interval '61 seconds'`);
    assert.equal(loginWith(admin.code).ok, true);
  });

  await t.test('malformed input is not counted against anyone', () => {
    resetLimits('max_failures_new = 2');
    for (let i = 0; i < 10; i++) loginWith('123');
    assert.equal(asOwner('select count(*) from private.login_attempts'), '0');
    assert.equal(loginWith(admin.code).ok, true);
  });

  await t.test('many devices share one allowance per member, and old devices are pruned', () => {
    resetLimits('max_failures_known = 3, max_devices_per_member = 2');
    const devices = [1, 2, 3, 4].map(() => loginWith(admin.code).device_token);
    assert.equal(asOwner(`select count(*) from private.member_devices where member_id = '${admin.id}'`), '2');
    for (let i = 0; i < 3; i++) loginWith(randomWrongCode(), devices[3]);
    assert.equal(loginWith(admin.code, devices[2]).error, 'rate_limited', 'minting more devices buys no extra guesses');
  });

  await t.test('replacing a code forgets that member\'s devices and sessions, and nobody else\'s', () => {
    resetLimits();
    const target = provision('Test Replaced');
    const other = provision('Test Bystander');
    const boss = provision('Test Replacer', true);
    const old = [loginWith(target.code), loginWith(target.code)];
    const kept = loginWith(other.code);
    const bossToken = loginWith(boss.code).session_token;
    const devicesOf = (id) => asOwner(`select count(*) from private.member_devices where member_id = '${id}'`);
    assert.equal(devicesOf(target.id), '2');

    const replaced = call('tw_admin_replace_code', [bossToken, target.id]).body;

    assert.equal(devicesOf(target.id), '0');
    assert.equal(devicesOf(other.id), '1');
    old.forEach((s) => assert.match(call('tw_session', [s.session_token]).error, /not_authenticated/));
    assert.equal(call('tw_session', [kept.session_token]).body.member.id, other.id);

    // With the new-browser allowance used up, only a known browser gets through.
    resetLimits('max_failures_new = 1');
    assert.equal(login(randomWrongCode()).error, 'invalid_credentials');
    old.forEach((s) => assert.equal(loginWith(replaced.code, s.device_token).error, 'rate_limited',
      'the old device token counts as a new browser'));
    assert.equal(loginWith(other.code, kept.device_token).ok, true, 'the other member\'s browser is still known');

    // Once that allowance is free again, the new code works and issues a new device token.
    resetLimits();
    const fresh = loginWith(replaced.code, old[0].device_token);
    assert.equal(fresh.member.id, target.id);
    assert.notEqual(fresh.device_token, old[0].device_token);
    assert.equal(call('tw_session', [fresh.session_token]).body.member.id, target.id);
    assert.equal(devicesOf(target.id), '1');
    asOwner(`delete from private.members where id in ('${target.id}', '${other.id}', '${boss.id}')`);
  });

  await t.test('disabling a member forgets their devices', () => {
    resetLimits();
    const d = provision('Test Device Owner');
    assert.equal(loginWith(d.code).ok, true);
    asOwner(`select private.disable_member('${d.id}')`);
    assert.equal(asOwner(`select count(*) from private.member_devices where member_id = '${d.id}'`), '0');
  });
});
