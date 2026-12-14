-- =============================================================================
-- Milestone 1: sign-in with one static 16-digit code per team member.
--
-- Design (see README → "Login and sessions"):
--   * Codes are verified only here, in Postgres. Only bcrypt hashes are stored.
--   * A successful login returns a random 256-bit session token. Only its
--     SHA-256 digest is stored, with an expiry and a revocation timestamp.
--   * Every protected operation checks that token again, server-side, so a
--     revoked or expired session is rejected immediately.
--   * All data lives in the `private` schema, which is not exposed by the Data
--     API and grants nothing to `anon` / `authenticated`. Callers use the
--     publishable key (role `anon`) and can only run the small set of `tw_*`
--     endpoints in `public`, which are SECURITY INVOKER wrappers around
--     SECURITY DEFINER functions in `private`.
--   * No Supabase secret / service-role key is needed by any client.
--
-- Codes are never written to tables, logs or this file. Administrators
-- provision and replace them as described in the README.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
comment on schema private is 'Team workspace server-side data. Not exposed by the Data API.';

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

create table private.members (
  id                 uuid primary key default gen_random_uuid(),
  display_name       text not null check (char_length(display_name) between 2 and 60),
  is_admin           boolean not null default false,
  -- bcrypt hash of the member's current code; null = no usable code (disabled
  -- or not issued yet). The readable code is never stored.
  code_hash          text check (code_hash is null or code_hash like '$2_$%'),
  -- Bumped whenever the code is replaced or the member is disabled; sessions
  -- created under an older version are no longer accepted.
  credential_version integer not null default 0,
  disabled_at        timestamptz,
  is_test            boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table private.member_sessions (
  id                 uuid primary key default gen_random_uuid(),
  member_id          uuid not null references private.members (id) on delete cascade,
  token_hash         bytea not null unique check (octet_length(token_hash) = 32),
  credential_version integer not null,
  created_at         timestamptz not null default now(),
  expires_at         timestamptz not null,
  last_seen_at       timestamptz not null default now(),
  revoked_at         timestamptz,
  revoke_reason      text
);
create index member_sessions_member_idx on private.member_sessions (member_id) where revoked_at is null;

create table private.login_attempts (
  id           bigint generated always as identity primary key,
  -- 'member:<id>' for a browser that signed in before, otherwise 'new'.
  bucket       text not null,
  attempted_at timestamptz not null default now(),
  succeeded    boolean not null
);
create index login_attempts_time_idx on private.login_attempts (attempted_at);
create index login_attempts_bucket_idx on private.login_attempts (bucket, attempted_at);

-- A browser that has signed in successfully before. The token grants no access:
-- it only gives that member's browsers their own failure allowance, so other
-- people's failed guesses cannot block them. Only its SHA-256 is stored.
create table private.member_devices (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid not null references private.members (id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create index member_devices_member_idx on private.member_devices (member_id);

-- Tunable limits (single row). Edit with SQL as the database owner.
create table private.auth_settings (
  id                     boolean primary key default true check (id),
  session_ttl            interval not null default interval '12 hours',
  -- Browsers with no device token share one short, self-clearing allowance.
  new_window             interval not null default interval '1 minute',
  max_failures_new       integer not null default 30 check (max_failures_new > 0),
  -- Browsers that signed in before: allowance per member.
  known_window           interval not null default interval '15 minutes',
  max_failures_known     integer not null default 10 check (max_failures_known > 0),
  max_devices_per_member integer not null default 10 check (max_devices_per_member > 0),
  bcrypt_cost            integer not null default 10 check (bcrypt_cost between 8 and 14)
);
insert into private.auth_settings default values;

-- Defence in depth: RLS on, and no policies, so even a role that somehow got
-- table privileges would see nothing. The functions below run as the owner.
alter table private.members         enable row level security;
alter table private.member_sessions enable row level security;
alter table private.login_attempts  enable row level security;
alter table private.member_devices  enable row level security;
alter table private.auth_settings   enable row level security;

-- -----------------------------------------------------------------------------
-- Internal helpers (not callable by anon / authenticated)
-- -----------------------------------------------------------------------------

/** 16 random decimal digits from a CSPRNG, as text (leading zeros kept).
    Bytes >= 250 are discarded so every digit is uniformly distributed. */
create function private.generate_code()
returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  v_code  text := '';
  v_bytes bytea;
  v_byte  integer;
  i       integer;
begin
  while char_length(v_code) < 16 loop
    v_bytes := extensions.gen_random_bytes(32);
    for i in 0 .. 31 loop
      exit when char_length(v_code) = 16;
      v_byte := get_byte(v_bytes, i);
      if v_byte < 250 then
        v_code := v_code || (v_byte % 10)::text;
      end if;
    end loop;
  end loop;
  return v_code;
end;
$$;

/** Id of the active member whose code matches, or null. Codes have no
    separate username, so each active member's salted hash is checked. */
create function private.member_for_code(p_code text)
returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  m record;
begin
  if p_code is null or p_code !~ '^[0-9]{16}$' then
    return null;
  end if;
  for m in
    select id, code_hash from private.members
    where disabled_at is null and code_hash is not null
  loop
    if extensions.crypt(p_code, m.code_hash) = m.code_hash then
      return m.id;
    end if;
  end loop;
  return null;
end;
$$;

create function private.revoke_member_sessions(p_member_id uuid, p_reason text)
returns integer
language sql volatile
set search_path = ''
as $$
  with revoked as (
    update private.member_sessions
       set revoked_at = now(), revoke_reason = p_reason
     where member_id = p_member_id and revoked_at is null
    returning 1
  )
  select count(*)::integer from revoked;
$$;

/** Issues a new code for an active member, replacing the old one, revokes
    every session of that member and forgets their known browsers (device
    tokens). Returns the readable code exactly once. */
create function private.issue_code(p_member_id uuid)
returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  v_code text;
  v_cost integer;
begin
  perform 1 from private.members where id = p_member_id and disabled_at is null for update;
  if not found then
    raise exception 'member not found or disabled' using errcode = 'P0002';
  end if;
  select bcrypt_cost into v_cost from private.auth_settings;
  -- Never hand out a code that already opens another account (astronomically
  -- unlikely, but cheap to rule out for a small team).
  loop
    v_code := private.generate_code();
    exit when private.member_for_code(v_code) is null;
  end loop;
  update private.members
     set code_hash = extensions.crypt(v_code, extensions.gen_salt('bf', v_cost)),
         credential_version = credential_version + 1,
         updated_at = now()
   where id = p_member_id;
  perform private.revoke_member_sessions(p_member_id, 'code_replaced');
  delete from private.member_devices where member_id = p_member_id;
  return v_code;
end;
$$;

/** Creates a member and their first code. For administrators (SQL as owner). */
create function private.provision_member(p_display_name text, p_is_admin boolean default false, p_is_test boolean default false)
returns table (member_id uuid, code text)
language plpgsql volatile
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into private.members (display_name, is_admin, is_test)
  values (btrim(p_display_name), coalesce(p_is_admin, false), coalesce(p_is_test, false))
  returning id into v_id;
  member_id := v_id;
  code := private.issue_code(v_id);
  return next;
end;
$$;

/** Disables a member: removes the code and revokes all of their sessions. */
create function private.disable_member(p_member_id uuid)
returns void
language plpgsql volatile
set search_path = ''
as $$
begin
  update private.members
     set disabled_at = coalesce(disabled_at, now()),
         code_hash = null,
         credential_version = credential_version + 1,
         updated_at = now()
   where id = p_member_id;
  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
  perform private.revoke_member_sessions(p_member_id, 'member_disabled');
  delete from private.member_devices where member_id = p_member_id;
end;
$$;

/** Re-enables a disabled member with a brand-new code (the old one never returns). */
create function private.enable_member(p_member_id uuid)
returns text
language plpgsql volatile
set search_path = ''
as $$
begin
  update private.members set disabled_at = null, updated_at = now() where id = p_member_id;
  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
  return private.issue_code(p_member_id);
end;
$$;

/** Validates a session token. Raises 28000 (not_authenticated) unless the
    session exists, is not revoked or expired, and its member is still active
    with the same credentials. */
create function private.require_session(p_token text)
returns table (session_id uuid, member_id uuid, display_name text, is_admin boolean)
language plpgsql volatile
set search_path = ''
as $$
declare
  r record;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select s.id as sid, m.id as mid, m.display_name as name, m.is_admin as admin
    into r
    from private.member_sessions s
    join private.members m on m.id = s.member_id
   where s.token_hash = sha256(decode(p_token, 'hex'))
     and s.revoked_at is null
     and s.expires_at > now()
     and s.credential_version = m.credential_version
     and m.disabled_at is null
     and m.code_hash is not null;
  if not found then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  update private.member_sessions set last_seen_at = now() where id = r.sid;
  session_id := r.sid; member_id := r.mid; display_name := r.name; is_admin := r.admin;
  return next;
end;
$$;

-- -----------------------------------------------------------------------------
-- Endpoint implementations (SECURITY DEFINER, in the non-exposed schema)
-- -----------------------------------------------------------------------------

/** Signs in with a 16-digit code. Always returns JSON (never raises), so that
    failed attempts are committed and counted. Errors are generic.

    Rate limiting does not use the client's IP address: headers such as
    X-Forwarded-For can be set by the caller, and a team in one office shares
    one address. p_device only selects which failure allowance applies. */
create function private.api_login(p_code text, p_device text default null)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  cfg        private.auth_settings%rowtype;
  v_device   private.member_devices%rowtype;
  v_bucket   text := 'new';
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
  v_window := case when v_bucket = 'new' then cfg.new_window else cfg.known_window end;
  v_max    := case when v_bucket = 'new' then cfg.max_failures_new else cfg.max_failures_known end;

  -- Cheap refusal first, so a flood does not queue on the lock below.
  if (select count(*) from private.login_attempts
       where bucket = v_bucket and not succeeded and attempted_at > now() - v_window) >= v_max then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  -- One hashing attempt at a time per bucket (held until commit), otherwise
  -- parallel requests would all count the same past failures. A flood of new
  -- browsers therefore never queues ahead of a known one.
  perform pg_advisory_xact_lock(hashtextextended('private.api_login:' || v_bucket, 0));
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
  insert into private.login_attempts (bucket, attempted_at, succeeded)
  values (v_bucket, clock_timestamp(), v_member is not null);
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

create function private.api_session(p_token text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  s record;
begin
  select * into s from private.require_session(p_token);
  return jsonb_build_object('member', jsonb_build_object('id', s.member_id, 'display_name', s.display_name, 'is_admin', s.is_admin));
end;
$$;

/** Protected member data: only for a valid session. Never includes hashes. */
create function private.api_list_members(p_token text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  perform private.require_session(p_token);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', id, 'display_name', display_name, 'is_admin', is_admin, 'active', disabled_at is null)
           order by display_name)
      from private.members
  ), '[]'::jsonb);
end;
$$;

/** Ends the caller's own session. Idempotent: unknown tokens are ignored. */
create function private.api_logout(p_token text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if p_token ~ '^[0-9a-f]{64}$' then
    update private.member_sessions
       set revoked_at = now(), revoke_reason = 'logout'
     where token_hash = sha256(decode(p_token, 'hex')) and revoked_at is null;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create function private.require_admin(p_token text)
returns uuid
language plpgsql volatile
set search_path = ''
as $$
declare
  s record;
begin
  select * into s from private.require_session(p_token);
  if not s.is_admin then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Hold the admin's row until this action commits, then check again. Without
  -- this, two admins could disable each other at the same moment.
  perform 1 from private.members
   where id = s.member_id and is_admin and disabled_at is null for share;
  if not found then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  return s.member_id;
end;
$$;

/** Admin: replace a member's forgotten code. Returns the new code once, revokes
    all of that member's sessions and forgets their known browsers. */
create function private.api_admin_replace_code(p_token text, p_member_id uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  perform private.require_admin(p_token);
  v_code := private.issue_code(p_member_id);
  return jsonb_build_object('member_id', p_member_id, 'code', v_code);
end;
$$;

/** Admin: disable another member's code and revoke their sessions. */
create function private.api_admin_disable_member(p_token text, p_member_id uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_admin uuid;
begin
  v_admin := private.require_admin(p_token);
  if v_admin = p_member_id then
    raise exception 'cannot disable your own account' using errcode = '22023';
  end if;
  perform private.disable_member(p_member_id);
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Public API: thin SECURITY INVOKER wrappers (the only exposed surface)
-- Call with POST /rest/v1/rpc/<name> and the publishable key.
-- -----------------------------------------------------------------------------

create function public.tw_login(p_code text, p_device text default null)
returns jsonb language sql volatile set search_path = ''
as $$ select private.api_login(p_code, p_device) $$;

create function public.tw_session(p_token text)
returns jsonb language sql volatile set search_path = ''
as $$ select private.api_session(p_token) $$;

create function public.tw_members(p_token text)
returns jsonb language sql volatile set search_path = ''
as $$ select private.api_list_members(p_token) $$;

create function public.tw_logout(p_token text)
returns jsonb language sql volatile set search_path = ''
as $$ select private.api_logout(p_token) $$;

create function public.tw_admin_replace_code(p_token text, p_member_id uuid)
returns jsonb language sql volatile set search_path = ''
as $$ select private.api_admin_replace_code(p_token, p_member_id) $$;

create function public.tw_admin_disable_member(p_token text, p_member_id uuid)
returns jsonb language sql volatile set search_path = ''
as $$ select private.api_admin_disable_member(p_token, p_member_id) $$;

-- -----------------------------------------------------------------------------
-- Privileges. Supabase grants new tables and functions to anon/authenticated
-- by default, and Postgres grants EXECUTE to PUBLIC, so everything is revoked
-- explicitly and only the endpoints are granted back.
-- -----------------------------------------------------------------------------

revoke all on schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
revoke all on all sequences in schema private from public, anon, authenticated, service_role;
revoke all on all functions in schema private from public, anon, authenticated, service_role;
alter default privileges in schema private revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema private revoke all on sequences from public, anon, authenticated, service_role;
-- Note for later migrations: Postgres grants EXECUTE on every new function to
-- PUBLIC, and a per-schema default privilege cannot take that away. Revoke it
-- explicitly for each new function in `private` (a test checks this).

-- The invoker wrappers need to resolve and call the endpoint implementations.
-- USAGE on a schema does not grant access to anything inside it.
grant usage on schema private to anon, authenticated;
grant execute on function
  private.api_login(text, text),
  private.api_session(text),
  private.api_list_members(text),
  private.api_logout(text),
  private.api_admin_replace_code(text, uuid),
  private.api_admin_disable_member(text, uuid)
to anon, authenticated;

revoke all on function
  public.tw_login(text, text), public.tw_session(text), public.tw_members(text), public.tw_logout(text),
  public.tw_admin_replace_code(text, uuid), public.tw_admin_disable_member(text, uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.tw_login(text, text), public.tw_session(text), public.tw_members(text), public.tw_logout(text),
  public.tw_admin_replace_code(text, uuid), public.tw_admin_disable_member(text, uuid)
to anon, authenticated;
