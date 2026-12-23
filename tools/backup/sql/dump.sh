# Runs inside the throwaway container and reads the database without changing it. Everything is written to /work,
# which is memory, not disk. Needs ./env (connection and lists, see lib/database.js) and ./fingerprint.sql.
set -euo pipefail
cd /work
. ./env

# One read-only transaction stays open and every dump reads its snapshot, so all parts show the same moment.
coproc HOLD { psql -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -v platform="$PLATFORM" -v skipped="$SKIPPED"; }
{
    cat <<'SQL'
begin transaction isolation level repeatable read, read only;
set local role postgres;
\o snapshot
select pg_export_snapshot();
\o schemas
select nspname from pg_namespace where nspname !~ '^(pg_|_?timescaledb_)' and nspname <> all (:'platform'::name[]) order by 1;
\o triggers
-- Specbound's own triggers on tables that Supabase manages: the ones that call a function outside those schemas.
select string_agg(t.oid::text, '|') from pg_trigger as t
join pg_class as c on c.oid = t.tgrelid join pg_proc as p on p.oid = t.tgfoid
where not t.tgisinternal and c.relnamespace in ('auth'::regnamespace, 'storage'::regnamespace)
  and p.pronamespace not in ('auth'::regnamespace, 'storage'::regnamespace);
\o extensions.sql
select format('do $x$ begin create extension if not exists %I with schema %I; exception when others then raise warning ''extension %s was not created: %%'', sqlerrm; end $x$;',
    extname, extnamespace::regnamespace, extname) from pg_extension where extname <> 'plpgsql' order by oid;
\o defaults.sql
-- pg_dump leaves out default privileges that are not tied to a schema.
select format('alter default privileges for role postgres revoke all on %s from public, postgres;', kind) from (
    select case defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' when 'T' then 'types' when 'n' then 'schemas' end as kind
    from pg_default_acl where defaclrole = 'postgres'::regrole and defaclnamespace = 0) as d;
select format('alter default privileges for role postgres grant %s on %s to %s;', a.privilege_type,
    case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' when 'T' then 'types' when 'n' then 'schemas' end,
    case a.grantee when 0 then 'public' else a.grantee::regrole::text end)
from pg_default_acl as d cross join aclexplode(d.defaclacl) as a where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 0;
\o buckets.json
select coalesce(jsonb_agg(jsonb_build_object('id', id, 'file_size_limit', file_size_limit, 'allowed_mime_types', allowed_mime_types)), '[]') from storage.buckets;
\o files.jsonl
-- What it takes to upload every file again, and what an upload would change and has to be put back afterwards. One line
-- for each file: people choose part of what is in it, and all of them together could be too much for one value.
select jsonb_build_object('id', id, 'bucket', bucket_id, 'name', name, 'size', (metadata->>'size')::bigint,
    'type', metadata->>'mimetype', 'encoding', metadata->>'contentEncoding', 'cache', metadata->>'cacheControl', 'etag', metadata->>'eTag', 'row', jsonb_build_object('owner', owner,
    'owner_id', owner_id, 'created_at', created_at, 'updated_at', updated_at, 'user_metadata', user_metadata))
from storage.objects as o where coalesce(to_jsonb(o)->>'archived_at', '') = '' and coalesce(to_jsonb(o)->>'is_delete_marker', 'false') = 'false' order by bucket_id, name;
\set files :ROW_COUNT
\o again.json
-- Not in the backup. The names are kept, to show what has to be set up again.
select jsonb_build_object(
    'scheduled jobs', (select case when to_regclass('cron.job') is null then '[]'
        else (xpath('/row/c/text()', query_to_xml('select coalesce(jsonb_agg(jobname order by jobname), ''[]'') as c from cron.job', false, true, '')))[1]::text::jsonb end),
    'Vault secrets', (select case when to_regclass('vault.secrets') is null then '[]'
        else (xpath('/row/c/text()', query_to_xml('select coalesce(jsonb_agg(name order by name), ''[]'') as c from vault.secrets', false, true, '')))[1]::text::jsonb end),
    'roles', (select coalesce(jsonb_agg(rolname order by rolname), '[]') from pg_roles where rolname !~ '^(pg_|supabase_|cli_login_|pgsodium_)'
        and rolname not in ('anon', 'authenticated', 'authenticator', 'dashboard_user', 'pgbouncer', 'postgres', 'service_role', 'pgtle_admin')));
\o time
select extract(epoch from clock_timestamp())::bigint, coalesce((select max(version) from supabase_migrations.schema_migrations), '-'), :files;
\o fingerprint.json
SQL
    cat fingerprint.sql
    printf '%s\n' '\o' '\echo ready'
} >&"${HOLD[1]}"
read -r -t 300 ready <&"${HOLD[0]}"
[ "$ready" = ready ]

common=(--role=postgres --snapshot="$(cat snapshot)" --lock-wait-timeout=30000 --quote-all-identifiers)
schemas=()
while IFS= read -r name; do schemas+=(--schema="\"$name\""); done < schemas
managed=(--schema='"auth"' --schema='"storage"')
without=()
for table in $(tr -d '{}' <<< "$SKIPPED" | tr ',' ' '); do without+=(--exclude-table-data="$table"); done
# Supabase's own tables that are empty need no data, and a newer project may not have them or may refuse it. A table with
# a row that cannot be read would end pg_dump, and with it the backup of all the others. The restore test names it.
for table in $(grep -oE '"rows ((auth|storage)\.[a-z0-9_]+": "0:|[a-z0-9_.]+": "unreadable)' fingerprint.json | cut -d' ' -f2 | tr -d '":'); do without+=(--exclude-table-data="$table"); done

pg_dump "${common[@]}" "${schemas[@]}" --schema-only > schema.body
pg_dump "${common[@]}" "${schemas[@]}" "${managed[@]}" "${without[@]}" --data-only > data.body
pg_dump "${common[@]}" "${managed[@]}" --schema-only --no-comments --format=custom --file=managed.dump

# Policies (3256) are all Specbound's, and so are the triggers found above. The rest of auth and storage is Supabase's.
mine="^[0-9]+; (3256 [0-9]+|2620 ($(cat triggers))) "
pg_restore --list managed.dump > managed.list
grep -Ev "$mine" managed.list > platform.list
grep -E "$mine" managed.list > mine.list || true
pg_restore --use-list=platform.list --file=platform.all managed.dump
pg_restore --use-list=mine.list --file=managed.sql managed.dump

# Supabase's newest Postgres numbers every column in an internal option. It does so by itself, and older ones refuse it.
number='^ALTER TABLE ONLY "[^"]+"\."[^"]+" ALTER COLUMN "[^"]+" SET \((.*, )?pg_attver=[0-9]+'
unnumbered() { sed -E "/$number\);\$/{ /, pg_attver=/!d }; /$number/s/(, )?pg_attver=[0-9]+(, )?//" "$1"; }

unnumbered platform.all > platform.sql
{
    cat before-schema.sql extensions.sql
    # Supabase creates the public schema, and only Supabase may change what supabase_admin does.
    sed -E 's/^CREATE SCHEMA "/CREATE SCHEMA IF NOT EXISTS "/; s/^ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin"/-- &/' <(unnumbered schema.body)
    cat defaults.sql
} > schema.sql
{ echo "set session_replication_role = replica; -- no trigger or foreign key check runs while the rows load"; cat data.body; } > data.sql
printf 'commit;\n\\q\n' >&"${HOLD[1]}"
