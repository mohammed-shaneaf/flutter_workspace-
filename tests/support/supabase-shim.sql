-- Recreates the parts of a Supabase database that matter for the auth tests,
-- on a plain local Postgres. Run as a superuser before the migrations.
--
-- * Roles used by the Data API: anon, authenticated, service_role.
-- * A non-superuser `postgres` owner that runs migrations (as on Supabase).
-- * The `extensions` schema.
-- * Supabase's default grants: new tables, sequences and functions in
--   `public` are granted to anon/authenticated/service_role. The migration
--   must not rely on these and must revoke what it does not want exposed.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role postgres login createrole bypassrls;
grant anon, authenticated, service_role to postgres;

alter role anon set statement_timeout = '3s';
alter role authenticated set statement_timeout = '8s';

grant create, connect, temporary on database tw to postgres;
grant connect on database tw to anon, authenticated, service_role;

alter schema public owner to postgres;
grant usage on schema public to anon, authenticated, service_role;

create schema extensions authorization postgres;
grant usage on schema extensions to anon, authenticated, service_role;

alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated, service_role;
