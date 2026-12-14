-- =============================================================================
-- API entries linked to a task (a task can describe a whole feature that needs
-- several endpoints). Additive: needs the shared-workspace migration
-- (20261213130000) and changes no auth function.
--
-- Data model
--   private.reservations stays what it was: one developer's claim on an
--   endpoint for a work scope, released when done. It is not an endpoint
--   catalogue, so a task does not point at it for its data. Each task keeps
--   its own entries here (method, path as typed, note). `reservation_id` only
--   records which reservation an entry was picked from; releasing that
--   reservation changes nothing here.
--
-- Saving
--   tw_save_task accepts an optional `endpoints` array in p_data. When present
--   it replaces the task's entries in the same transaction as the task row, so
--   a refused entry leaves the task unchanged. When absent or null (older
--   clients) the entries are left alone. Authorisation is api_save_task's: assignee,
--   creator or admin; managers are read-only.
--
-- Limits (documented in README and js/core.js LIMITS)
--   at most 50 entries per task; path 2-200 characters from
--   [A-Za-z0-9 - . _ ~ / { } : %], starting with "/"; note at most 300
--   characters, one line. One entry per method + path key in a task.
--
-- Path key: the same comparison the reservations already use (normalizePath()
-- in js/core.js and api_reserve_endpoint): lower case, repeated and trailing
-- slashes ignored, every path parameter ({id}, {userId}, :id) equal.
-- =============================================================================

/** Same expression as in api_reserve_endpoint; kept identical on purpose. */
create function private.endpoint_path_key(p_path text)
returns text
language sql immutable
set search_path = ''
as $$
  select regexp_replace(regexp_replace(regexp_replace(lower(p_path), '/{2,}', '/', 'g'), '(.)/+$', '\1'),
                        '/(\{[^/{}]*\}|:[^/]+)(?=/|$)', '/{}', 'g');
$$;

create table private.task_endpoints (
  task_id        text not null references private.tasks (id) on delete cascade,
  position       smallint not null check (position between 0 and 49),
  method         text not null check (method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
  path           text not null check (char_length(path) between 2 and 200 and path ~ '^/[A-Za-z0-9._~/{}:%-]*$'),
  path_key       text not null,
  note           text not null default '' check (char_length(note) <= 300 and note !~ '[[:cntrl:]]'),
  reservation_id text references private.reservations (id) on delete set null,
  primary key (task_id, position)
);
-- One entry per endpoint in a task. The same endpoint may appear in other tasks.
create unique index task_endpoints_key_idx on private.task_endpoints (task_id, method, path_key);

alter table private.task_endpoints enable row level security;
revoke all on private.task_endpoints from public, anon, authenticated, service_role;

/** Replaces a task's entries from p_data -> 'endpoints'. Caller has authorised the task. */
create function private.replace_task_endpoints(p_task text, p_project text, p_list jsonb)
returns void
language plpgsql volatile
set search_path = ''
as $$
begin
  if jsonb_typeof(p_list) is distinct from 'array' or jsonb_array_length(p_list) > 50
     or exists (select 1 from jsonb_array_elements(p_list) e where jsonb_typeof(e) <> 'object'
                  or jsonb_typeof(e -> 'method') is distinct from 'string'
                  or jsonb_typeof(e -> 'path') is distinct from 'string'
                  or coalesce(jsonb_typeof(e -> 'note'), 'null') not in ('string', 'null')
                  or coalesce(jsonb_typeof(e -> 'reservationId'), 'null') not in ('string', 'null')) then
    raise exception 'invalid';
  end if;
  -- A link may only name a reservation for the same endpoint in the task's project.
  if exists (select 1 from jsonb_array_elements(p_list) e
              where nullif(e ->> 'reservationId', '') is not null
                and not exists (select 1 from private.reservations r
                                 where r.id = e ->> 'reservationId' and r.project_id = p_project
                                   and r.method = e ->> 'method'
                                   and r.path_key = private.endpoint_path_key(btrim(e ->> 'path')))) then
    raise exception 'invalid';
  end if;

  delete from private.task_endpoints where task_id = p_task;
  insert into private.task_endpoints (task_id, position, method, path, path_key, note, reservation_id)
  select p_task, (x.ord - 1)::smallint, x.e ->> 'method', btrim(x.e ->> 'path'),
         private.endpoint_path_key(btrim(x.e ->> 'path')), btrim(coalesce(x.e ->> 'note', '')),
         nullif(x.e ->> 'reservationId', '')
    from jsonb_array_elements(p_list) with ordinality as x(e, ord);
end;
$$;

-- Unchanged from 20261213130000 except the block after the insert/update:
-- the task's entries are saved with it, in the same transaction.
create or replace function private.api_save_task(p_token text, p_data jsonb)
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

  if coalesce(jsonb_typeof(p_data -> 'endpoints'), 'null') <> 'null' then
    perform private.replace_task_endpoints(p_data ->> 'id', v_project, p_data -> 'endpoints');
  elsif old.id is not null and v_project is distinct from old.project_id then
    -- An older client moved the task: keep the entries, drop links into the old project.
    update private.task_endpoints set reservation_id = null where task_id = old.id and reservation_id is not null;
  end if;
  return jsonb_build_object('ok', true, 'rev', v_rev);
exception
  when unique_violation then raise exception 'duplicate';
end;
$$;

-- Unchanged from 20261213130000 except: each task carries its `endpoints`,
-- and `features.taskEndpoints` tells the client this server stores them.
create or replace function private.api_workspace(p_token text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  s record;
begin
  select * into s from private.require_session(p_token);
  return jsonb_build_object(
    'features', jsonb_build_object('taskEndpoints', true),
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
               'id', t.id, 'projectId', t.project_id, 'assigneeId', t.assignee_id, 'createdBy', t.created_by,
               'title', t.title, 'description', t.description, 'status', t.status, 'blocker', t.blocker, 'due', t.due,
               'estimateMinutes', t.estimate_minutes, 'createdAt', t.created_at, 'updatedAt', t.updated_at, 'rev', t.rev,
               'endpoints', coalesce((
                 select jsonb_agg(jsonb_build_object('method', e.method, 'path', e.path, 'note', e.note,
                                                     'reservationId', e.reservation_id) order by e.position)
                   from private.task_endpoints e where e.task_id = t.id), '[]'::jsonb))
             order by t.created_at, t.id)
        from private.tasks t), '[]'::jsonb),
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

-- New helpers are internal only. (create or replace kept the grants of
-- api_save_task and api_workspace as they were.)
revoke all on function
  private.endpoint_path_key(text), private.replace_task_endpoints(text, text, jsonb)
from public, anon, authenticated, service_role;
