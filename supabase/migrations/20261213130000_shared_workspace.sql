-- =============================================================================
-- Milestone 2: shared team data (profiles, availability, projects, tasks and
-- endpoint reservations). Additive: it needs the member-code auth migration and
-- changes none of its functions.
--
-- Every operation takes the caller's session token and is authorised here, in
-- the database. Tables stay in the non-exposed `private` schema.
--
-- Who may do what (PRODUCT_BRIEF.md section 2):
--   * any signed-in member reads the whole workspace;
--   * a manager (members.is_manager) is read-only;
--   * profile and availability: only the member themself;
--   * projects: anyone creates; creator, primary, backup or admin edits;
--     only the creator or an admin archives or deletes;
--   * tasks: anyone creates and assigns; assignee, creator or admin edits;
--     creator or admin deletes;
--   * reservations: only in your own name; owner or admin releases.
-- =============================================================================

alter table private.members add column is_manager boolean not null default false;

create table private.member_profiles (
  member_id               uuid primary key references private.members (id) on delete cascade,
  job_title               text not null default 'تطوير Flutter' check (char_length(job_title) between 2 and 60),
  availability            text not null default 'away' check (availability in ('available', 'focused', 'away', 'leave')),
  availability_updated_at timestamptz,
  telegram                text not null default '' check (telegram = '' or telegram ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  photo                   text not null default '' check (photo = '' or (char_length(photo) <= 250000
                            and photo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'))
);

create table private.projects (
  id          text primary key check (id ~ '^prj-[a-z0-9]{6,40}$'),
  name        text not null check (char_length(name) between 2 and 60),
  description text not null default '' check (char_length(description) <= 300),
  status      text not null check (status in ('active', 'on_hold', 'archived')),
  primary_id  uuid references private.members (id),
  backup_id   uuid references private.members (id),
  created_by  uuid not null references private.members (id),
  created_at  timestamptz not null default now(),
  rev         integer not null default 1,
  check (primary_id is distinct from backup_id or primary_id is null)
);
create unique index projects_name_idx on private.projects (lower(name));

create table private.tasks (
  id               text primary key check (id ~ '^tsk-[a-z0-9]{6,40}$'),
  project_id       text not null references private.projects (id) on delete cascade,
  assignee_id      uuid not null references private.members (id),
  created_by       uuid not null references private.members (id),
  title            text not null check (char_length(title) between 3 and 120),
  description      text not null default '' check (char_length(description) <= 1000),
  status           text not null check (status in ('todo', 'in_progress', 'blocked', 'done')),
  blocker          text not null default '' check (char_length(blocker) <= 300),
  due              date not null,
  estimate_minutes integer check (estimate_minutes between 15 and 12000 and estimate_minutes % 15 = 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  rev              integer not null default 1,
  check ((status = 'blocked') = (char_length(blocker) >= 5))
);
create index tasks_project_idx on private.tasks (project_id);

create table private.reservations (
  id           text primary key check (id ~ '^res-[a-z0-9]{6,40}$'),
  project_id   text not null references private.projects (id) on delete cascade,
  developer_id uuid not null references private.members (id),
  method       text not null check (method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
  path         text not null check (char_length(path) between 2 and 200 and path ~ '^/' and path !~ '[[:space:]?#]'),
  path_key     text not null,
  scope        text not null check (char_length(scope) between 3 and 120),
  status       text not null default 'active' check (status in ('active', 'released')),
  created_at   timestamptz not null default now(),
  released_at  timestamptz
);
-- The same scope on the same route cannot be held twice, even by parallel requests.
-- The scope is compared the way normalizeScope() in js/core.js does it.
create unique index reservations_active_idx on private.reservations (project_id, method, path_key,
  (btrim(regexp_replace(regexp_replace(lower(scope), '[.,،؛;:!?؟"''()_-]', ' ', 'g'), '\s+', ' ', 'g'))))
  where status = 'active';

alter table private.member_profiles enable row level security;
alter table private.projects        enable row level security;
alter table private.tasks           enable row level security;
alter table private.reservations    enable row level security;

-- -----------------------------------------------------------------------------
-- Internal helpers
-- -----------------------------------------------------------------------------

/** A valid session belonging to someone who may change data (not a manager). */
create function private.require_writer(p_token text)
returns table (member_id uuid, is_admin boolean)
language plpgsql volatile
set search_path = ''
as $$
declare
  s record;
  m record;
begin
  select * into s from private.require_session(p_token);
  -- Hold the row until commit so disabling or demoting cannot slip in between.
  select x.is_admin, x.is_manager into m from private.members x
   where x.id = s.member_id and x.disabled_at is null for share;
  if not found then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if m.is_manager then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  member_id := s.member_id; is_admin := m.is_admin;
  return next;
end;
$$;

/** An active member who can hold work (not disabled, not a manager). */
create function private.is_developer(p_id uuid)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from private.members where id = p_id and disabled_at is null and not is_manager);
$$;

-- -----------------------------------------------------------------------------
-- Endpoint implementations
-- -----------------------------------------------------------------------------

/** The whole shared workspace, in the shape the website already renders. */
create function private.api_workspace(p_token text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  s record;
begin
  select * into s from private.require_session(p_token);
  return jsonb_build_object(
    'me', (select jsonb_build_object('id', id, 'displayName', display_name, 'isAdmin', is_admin, 'isManager', is_manager)
             from private.members where id = s.member_id),
    'developers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', m.id, 'name', m.display_name, 'isLead', m.is_admin, 'isTest', m.is_test,
               'active', m.disabled_at is null,
               'role', coalesce(p.job_title, 'تطوير Flutter'),
               'availability', coalesce(p.availability, 'away'),
               'availabilityUpdatedAt', coalesce(to_jsonb(p.availability_updated_at), '""'::jsonb),
               'telegram', coalesce(p.telegram, ''), 'photo', coalesce(p.photo, ''))
             order by m.created_at, m.id)
        from private.members m
        left join private.member_profiles p on p.member_id = m.id
       where not m.is_manager
         -- Disabled members stay only while existing work still names them.
         and (m.disabled_at is null
              or exists (select 1 from private.tasks t where t.assignee_id = m.id)
              or exists (select 1 from private.reservations r where r.developer_id = m.id)
              or exists (select 1 from private.projects j where m.id in (j.primary_id, j.backup_id)))
    ), '[]'::jsonb),
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', id, 'name', name, 'description', description, 'status', status, 'createdAt', created_at,
               'primaryDeveloperId', primary_id, 'backupDeveloperId', backup_id, 'createdBy', created_by, 'rev', rev)
             order by created_at, id)
        from private.projects), '[]'::jsonb),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', id, 'projectId', project_id, 'assigneeId', assignee_id, 'createdBy', created_by,
               'title', title, 'description', description, 'status', status, 'blocker', blocker, 'due', due,
               'estimateMinutes', estimate_minutes, 'createdAt', created_at, 'updatedAt', updated_at, 'rev', rev)
             order by created_at, id)
        from private.tasks), '[]'::jsonb),
    'reservations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', id, 'projectId', project_id, 'developerId', developer_id, 'method', method, 'path', path,
               'scope', scope, 'status', status, 'createdAt', created_at,
               'releasedAt', coalesce(to_jsonb(released_at), '""'::jsonb))
             order by created_at, id)
        from private.reservations), '[]'::jsonb)
  );
end;
$$;

/** Updates the caller's own profile and availability, nobody else's. */
create function private.api_update_profile(p_token text, p_data jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  w record;
  v_name text := btrim(p_data ->> 'name');
begin
  select * into w from private.require_writer(p_token);
  if (p_data ->> 'id') is distinct from w.member_id::text then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update private.members set display_name = v_name, updated_at = now()
   where id = w.member_id and display_name is distinct from v_name;
  insert into private.member_profiles as p (member_id, job_title, availability, availability_updated_at, telegram, photo)
  values (w.member_id, btrim(p_data ->> 'role'), p_data ->> 'availability',
          case when p_data ->> 'availability' <> 'away' then now() end,
          coalesce(p_data ->> 'telegram', ''), coalesce(p_data ->> 'photo', ''))
  on conflict (member_id) do update set
    job_title = excluded.job_title,
    availability = excluded.availability,
    availability_updated_at = case when p.availability <> excluded.availability then now() else p.availability_updated_at end,
    telegram = excluded.telegram,
    photo = excluded.photo;
  return jsonb_build_object('ok', true);
end;
$$;

/** Creates a project (no rev) or updates one (rev = the version that was edited). */
create function private.api_save_project(p_token text, p_data jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  w         record;
  old       private.projects%rowtype;
  v_primary uuid := (p_data ->> 'primaryDeveloperId')::uuid;
  v_backup  uuid := (p_data ->> 'backupDeveloperId')::uuid;
  v_status  text := p_data ->> 'status';
  v_rev     integer := 1;
begin
  select * into w from private.require_writer(p_token);
  select * into old from private.projects where id = p_data ->> 'id' for update;

  if old.id is null then
    if p_data ->> 'rev' is not null then
      raise exception 'conflict';
    end if;
    if v_primary is null or v_backup is null
       or not private.is_developer(v_primary) or not private.is_developer(v_backup) then
      raise exception 'invalid';
    end if;
    insert into private.projects (id, name, description, status, primary_id, backup_id, created_by)
    values (p_data ->> 'id', btrim(p_data ->> 'name'), coalesce(p_data ->> 'description', ''), v_status,
            v_primary, v_backup, w.member_id);
  else
    if not (w.is_admin or w.member_id = old.created_by
            or w.member_id is not distinct from old.primary_id or w.member_id is not distinct from old.backup_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if (old.status = 'archived') <> (v_status = 'archived') and not (w.is_admin or w.member_id = old.created_by) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if old.rev is distinct from (p_data ->> 'rev')::integer then
      raise exception 'conflict';
    end if;
    -- A role that is set can be changed but not cleared; a new holder must be active.
    if (old.primary_id is not null and v_primary is null) or (old.backup_id is not null and v_backup is null)
       or (v_primary is distinct from old.primary_id and not private.is_developer(v_primary))
       or (v_backup is distinct from old.backup_id and not private.is_developer(v_backup)) then
      raise exception 'invalid';
    end if;
    v_rev := old.rev + 1;
    update private.projects
       set name = btrim(p_data ->> 'name'), description = coalesce(p_data ->> 'description', ''), status = v_status,
           primary_id = v_primary, backup_id = v_backup, rev = v_rev
     where id = old.id;
  end if;
  return jsonb_build_object('ok', true, 'rev', v_rev);
exception
  when unique_violation then raise exception 'duplicate';
end;
$$;

create function private.api_delete_project(p_token text, p_id text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  w   record;
  old private.projects%rowtype;
begin
  select * into w from private.require_writer(p_token);
  select * into old from private.projects where id = p_id for update;
  if old.id is null then
    return jsonb_build_object('ok', true);
  end if;
  if not w.is_admin then
    if old.created_by <> w.member_id then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    -- Deleting would also remove other people's work: archive instead.
    if exists (select 1 from private.tasks where project_id = old.id and (created_by <> w.member_id or assignee_id <> w.member_id))
       or exists (select 1 from private.reservations where project_id = old.id and developer_id <> w.member_id) then
      raise exception 'has_others_work';
    end if;
  end if;
  delete from private.projects where id = old.id;
  return jsonb_build_object('ok', true);
end;
$$;

create function private.api_save_task(p_token text, p_data jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  w          record;
  old        private.tasks%rowtype;
  v_project  text := p_data ->> 'projectId';
  v_assignee uuid := (p_data ->> 'assigneeId')::uuid;
  v_status   text := p_data ->> 'status';
  v_blocker  text := case when p_data ->> 'status' = 'blocked' then btrim(coalesce(p_data ->> 'blocker', '')) else '' end;
  v_due      date := (p_data ->> 'due')::date;
  v_estimate integer := (p_data ->> 'estimateMinutes')::integer;
  v_project_status text;
  v_rev      integer := 1;
begin
  select * into w from private.require_writer(p_token);
  select * into old from private.tasks where id = p_data ->> 'id' for update;

  if old.id is not null then
    if not (w.is_admin or w.member_id in (old.created_by, old.assignee_id)) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if old.rev is distinct from (p_data ->> 'rev')::integer then
      raise exception 'conflict';
    end if;
  elsif p_data ->> 'rev' is not null then
    raise exception 'conflict';
  end if;

  select status into v_project_status from private.projects where id = v_project for share;
  if not found
     or (v_project_status = 'archived' and v_project is distinct from old.project_id)
     or (v_assignee is distinct from old.assignee_id and not private.is_developer(v_assignee))
     or (old.id is null and v_estimate is null)
     or (old.estimate_minutes is not null and v_estimate is null)
     or v_due > current_date + 731
     -- One day of slack for time zones ahead of or behind the database.
     or (v_due is distinct from old.due and v_due < current_date - 1) then
    raise exception 'invalid';
  end if;

  if old.id is null then
    insert into private.tasks (id, project_id, assignee_id, created_by, title, description, status, blocker, due, estimate_minutes)
    values (p_data ->> 'id', v_project, v_assignee, w.member_id, btrim(p_data ->> 'title'),
            coalesce(p_data ->> 'description', ''), v_status, v_blocker, v_due, v_estimate);
  else
    v_rev := old.rev + 1;
    update private.tasks
       set project_id = v_project, assignee_id = v_assignee, title = btrim(p_data ->> 'title'),
           description = coalesce(p_data ->> 'description', ''), status = v_status, blocker = v_blocker,
           due = v_due, estimate_minutes = v_estimate, updated_at = now(), rev = v_rev
     where id = old.id;
  end if;
  return jsonb_build_object('ok', true, 'rev', v_rev);
exception
  when unique_violation then raise exception 'duplicate';
end;
$$;

create function private.api_delete_task(p_token text, p_id text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  w   record;
  old private.tasks%rowtype;
begin
  select * into w from private.require_writer(p_token);
  select * into old from private.tasks where id = p_id for update;
  if old.id is not null then
    if not (w.is_admin or w.member_id = old.created_by) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    delete from private.tasks where id = old.id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create function private.api_reserve_endpoint(p_token text, p_data jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  w      record;
  v_path text := btrim(p_data ->> 'path');
begin
  select * into w from private.require_writer(p_token);
  if (p_data ->> 'developerId') is distinct from w.member_id::text then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform 1 from private.projects where id = p_data ->> 'projectId' and status <> 'archived' for share;
  if not found then
    raise exception 'invalid';
  end if;
  insert into private.reservations (id, project_id, developer_id, method, path, path_key, scope)
  values (p_data ->> 'id', p_data ->> 'projectId', w.member_id, p_data ->> 'method', v_path,
          -- Same comparison key as normalizePath() in js/core.js.
          regexp_replace(regexp_replace(regexp_replace(lower(v_path), '/{2,}', '/', 'g'), '(.)/+$', '\1'),
                         '/(\{[^/{}]*\}|:[^/]+)(?=/|$)', '/{}', 'g'),
          btrim(p_data ->> 'scope'));
  return jsonb_build_object('ok', true);
exception
  when unique_violation then raise exception 'duplicate';
end;
$$;

create function private.api_release_reservation(p_token text, p_id text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  w   record;
  old private.reservations%rowtype;
begin
  select * into w from private.require_writer(p_token);
  select * into old from private.reservations where id = p_id for update;
  if old.id is null then
    raise exception 'invalid';
  end if;
  if not (w.is_admin or w.member_id = old.developer_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update private.reservations set status = 'released', released_at = now() where id = old.id and status = 'active';
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Public wrappers and privileges
-- -----------------------------------------------------------------------------

create function public.tw_workspace(p_token text) returns jsonb language sql volatile set search_path = ''
as $$ select private.api_workspace(p_token) $$;
create function public.tw_update_profile(p_token text, p_data jsonb) returns jsonb language sql volatile set search_path = ''
as $$ select private.api_update_profile(p_token, p_data) $$;
create function public.tw_save_project(p_token text, p_data jsonb) returns jsonb language sql volatile set search_path = ''
as $$ select private.api_save_project(p_token, p_data) $$;
create function public.tw_delete_project(p_token text, p_id text) returns jsonb language sql volatile set search_path = ''
as $$ select private.api_delete_project(p_token, p_id) $$;
create function public.tw_save_task(p_token text, p_data jsonb) returns jsonb language sql volatile set search_path = ''
as $$ select private.api_save_task(p_token, p_data) $$;
create function public.tw_delete_task(p_token text, p_id text) returns jsonb language sql volatile set search_path = ''
as $$ select private.api_delete_task(p_token, p_id) $$;
create function public.tw_reserve_endpoint(p_token text, p_data jsonb) returns jsonb language sql volatile set search_path = ''
as $$ select private.api_reserve_endpoint(p_token, p_data) $$;
create function public.tw_release_reservation(p_token text, p_id text) returns jsonb language sql volatile set search_path = ''
as $$ select private.api_release_reservation(p_token, p_id) $$;

revoke all on all tables in schema private from public, anon, authenticated, service_role;

-- Postgres grants EXECUTE on every new function to PUBLIC, so revoke each one.
revoke all on function
  private.require_writer(text), private.is_developer(uuid),
  private.api_workspace(text), private.api_update_profile(text, jsonb),
  private.api_save_project(text, jsonb), private.api_delete_project(text, text),
  private.api_save_task(text, jsonb), private.api_delete_task(text, text),
  private.api_reserve_endpoint(text, jsonb), private.api_release_reservation(text, text),
  public.tw_workspace(text), public.tw_update_profile(text, jsonb),
  public.tw_save_project(text, jsonb), public.tw_delete_project(text, text),
  public.tw_save_task(text, jsonb), public.tw_delete_task(text, text),
  public.tw_reserve_endpoint(text, jsonb), public.tw_release_reservation(text, text)
from public, anon, authenticated, service_role;

grant execute on function
  private.api_workspace(text), private.api_update_profile(text, jsonb),
  private.api_save_project(text, jsonb), private.api_delete_project(text, text),
  private.api_save_task(text, jsonb), private.api_delete_task(text, text),
  private.api_reserve_endpoint(text, jsonb), private.api_release_reservation(text, text),
  public.tw_workspace(text), public.tw_update_profile(text, jsonb),
  public.tw_save_project(text, jsonb), public.tw_delete_project(text, text),
  public.tw_save_task(text, jsonb), public.tw_delete_task(text, text),
  public.tw_reserve_endpoint(text, jsonb), public.tw_release_reservation(text, text)
to anon, authenticated;
