-- =============================================================================
-- Login: a failure allowance per network for browsers that never signed in.
--
-- Builds on 20261213120954_member_code_auth.sql (already applied; not edited).
-- Independent of 20261213130000_shared_workspace.sql: it touches only the
-- login tables and private.api_login, so it can be applied on its own.
--
-- Problem: browsers without a device token share one allowance (by default 30
-- failures a minute). One person sending wrong codes from one machine can use
-- it up, and then no new browser can sign in.
--
-- Change: when the operator names a request header that the hosting platform
-- sets and the caller cannot forge (see README → "Network allowance"), each
-- network first gets its own small allowance (by default 10 failures per 15
-- minutes). Attempts refused by it are not counted anywhere, so one network
-- can never fill the shared allowance on its own.
--
-- What stays the same:
--   * The shared allowance is still checked for every new-browser attempt, so
--     the most guesses the whole internet can make per minute is unchanged.
--   * Known browsers (device token) keep their per-member allowance.
--   * With no header configured (the default after this migration) the login
--     behaves exactly as before.
--   * If the configured header turns out to be forgeable, an attacker gets
--     back at most today's behaviour: the shared allowance still caps them.
-- =============================================================================

alter table private.auth_settings
  -- Lower-case request header holding the client address, e.g. 'cf-connecting-ip'.
  -- NULL = off. Set it only after checking that callers cannot forge it.
  add column client_ip_header text
    check (client_ip_header is null or client_ip_header ~ '^[a-z0-9-]{1,64}$'),
  -- For a comma-separated list (X-Forwarded-For style): which entry, counted
  -- from the right. 0 = the last one, which the nearest proxy appended.
  add column client_ip_hop integer not null default 0 check (client_ip_hop between 0 and 5),
  add column client_window interval not null default interval '15 minutes'
    check (client_window > interval '0' and client_window <= interval '1 day'),
  add column max_failures_per_client integer not null default 10 check (max_failures_per_client > 0),
  -- IPv6 users usually control a whole block, so they are grouped by prefix.
  add column ipv6_prefix integer not null default 48 check (ipv6_prefix between 32 and 64);

-- The network a failed new-browser attempt came from (null when unknown).
alter table private.login_attempts add column client_key text check (client_key is null or char_length(client_key) <= 64);
create index login_attempts_client_idx on private.login_attempts (client_key, attempted_at) where client_key is not null;

/** The caller's network as a short key, or null when no trusted header is
    configured or it holds no usable address. IPv4: the address. IPv6: its
    /ipv6_prefix block (IPv4-mapped IPv6 is treated as the IPv4 address). */
create function private.client_key()
returns text
language plpgsql stable
set search_path = ''
as $$
declare
  v_header text;
  v_hop    integer;
  v_prefix integer;
  v_raw    text;
  v_parts  text[];
  v_idx    integer;
  v_ip     inet;
begin
  select client_ip_header, client_ip_hop, ipv6_prefix into v_header, v_hop, v_prefix from private.auth_settings;
  if v_header is null then
    return null;
  end if;
  begin
    v_raw := nullif(current_setting('request.headers', true), '')::jsonb ->> v_header;
  exception when others then
    return null;
  end;
  if v_raw is null or char_length(v_raw) > 1000 then
    return null;
  end if;
  v_parts := string_to_array(v_raw, ',');
  v_idx := array_length(v_parts, 1) - v_hop;
  if v_idx is null or v_idx < 1 then
    return null;
  end if;
  begin
    v_ip := btrim(v_parts[v_idx])::inet;
  exception when others then
    return null;
  end;
  if family(v_ip) = 6 and v_ip <<= '::ffff:0.0.0.0/96'::inet then
    return regexp_replace(host(v_ip), '^::ffff:', '');
  end if;
  if family(v_ip) = 6 then
    return network(set_masklen(v_ip, v_prefix))::text;
  end if;
  return host(v_ip);
end;
$$;

/** Same contract as before (see 20261213120954_member_code_auth.sql). The only
    change is the per-network check for browsers without a device token. */
create or replace function private.api_login(p_code text, p_device text default null)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  cfg        private.auth_settings%rowtype;
  v_device   private.member_devices%rowtype;
  v_bucket   text := 'new';
  v_client   text;
  v_window   interval;
  v_max      integer;
  v_member   uuid;
  v_token    bytea;
  v_new_device bytea;
  v_expires  timestamptz;
  m          record;
begin
  -- A malformed code can never match: answer without hashing or counting it.
  if p_code is null or p_code !~ '^[0-9]{16}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  select * into cfg from private.auth_settings;
  if p_device ~ '^[0-9a-f]{64}$' then
    select * into v_device from private.member_devices where token_hash = sha256(decode(p_device, 'hex'));
    if v_device.id is not null then
      v_bucket := 'member:' || v_device.member_id::text;
    end if;
  end if;
  if v_bucket = 'new' then
    v_client := private.client_key();
  end if;
  v_window := case when v_bucket = 'new' then cfg.new_window else cfg.known_window end;
  v_max    := case when v_bucket = 'new' then cfg.max_failures_new else cfg.max_failures_known end;

  -- Cheap refusals first, so a flood does not queue on the lock below. The
  -- network check comes first: what it refuses is not counted anywhere.
  if v_client is not null and (select count(*) from private.login_attempts
       where client_key = v_client and bucket = 'new' and not succeeded
         and attempted_at > now() - cfg.client_window) >= cfg.max_failures_per_client then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if (select count(*) from private.login_attempts
       where bucket = v_bucket and not succeeded and attempted_at > now() - v_window) >= v_max then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  -- One hashing attempt at a time per bucket (held until commit), otherwise
  -- parallel requests would all count the same past failures. All new-browser
  -- attempts share one lock, which also keeps each network's count exact.
  perform pg_advisory_xact_lock(hashtextextended('private.api_login:' || v_bucket, 0));
  if v_client is not null and (select count(*) from private.login_attempts
       where client_key = v_client and bucket = 'new' and not succeeded
         and attempted_at > clock_timestamp() - cfg.client_window) >= cfg.max_failures_per_client then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if (select count(*) from private.login_attempts
       where bucket = v_bucket and not succeeded and attempted_at > clock_timestamp() - v_window) >= v_max then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  -- Housekeeping. SKIP LOCKED: parallel logins must not wait on each other.
  delete from private.login_attempts where id in (
    select id from private.login_attempts where attempted_at < now() - interval '1 day' for update skip locked);
  delete from private.member_sessions where id in (
    select id from private.member_sessions where expires_at < now() - interval '30 days' for update skip locked);

  v_member := private.member_for_code(p_code);
  if v_member is not null then
    -- The code may have been replaced, or the member disabled, since it was
    -- matched. Lock the row and check again: a concurrent replacement either
    -- finished first (the check fails) or waits for this login to commit and
    -- then revokes the new session.
    select id, display_name, is_admin, credential_version, code_hash, disabled_at
      into m from private.members where id = v_member for share;
    if not found or m.disabled_at is not null or m.code_hash is null
       or extensions.crypt(p_code, m.code_hash) <> m.code_hash then
      v_member := null;
    end if;
  end if;
  insert into private.login_attempts (bucket, client_key, attempted_at, succeeded)
  values (v_bucket, v_client, clock_timestamp(), v_member is not null);
  if v_member is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  v_token := extensions.gen_random_bytes(32);
  v_expires := now() + cfg.session_ttl;
  insert into private.member_sessions (member_id, token_hash, credential_version, expires_at)
  values (m.id, sha256(v_token), m.credential_version, v_expires);

  -- Keep this browser's device token, or give it one for this member.
  if v_device.id is not null and v_device.member_id = m.id then
    update private.member_devices set last_used_at = clock_timestamp() where id = v_device.id;
  else
    v_new_device := extensions.gen_random_bytes(32);
    insert into private.member_devices (member_id, token_hash, last_used_at)
    values (m.id, sha256(v_new_device), clock_timestamp());
    delete from private.member_devices where id in (
      select id from private.member_devices where member_id = m.id
      order by last_used_at desc offset cfg.max_devices_per_member);
  end if;

  return jsonb_build_object(
    'ok', true,
    'session_token', encode(v_token, 'hex'),
    'device_token', case when v_new_device is null then p_device else encode(v_new_device, 'hex') end,
    'expires_at', v_expires,
    'member', jsonb_build_object('id', m.id, 'display_name', m.display_name, 'is_admin', m.is_admin)
  );
end;
$$;

-- New functions get EXECUTE for PUBLIC by default; the helper is internal.
-- (CREATE OR REPLACE keeps api_login's existing grants.)
revoke all on function private.client_key() from public, anon, authenticated, service_role;
