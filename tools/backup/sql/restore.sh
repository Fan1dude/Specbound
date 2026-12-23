# Runs inside the throwaway container. Fills a new, empty project from the files of a backup, in two parts.
set -euo pipefail
cd /work
. ./env
query() { psql -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -c "set role postgres" "$@"; }

if [ "$1" = database ]; then
    found=$(query -v platform="$PLATFORM" -f - <<'SQL'
select (select count(*) from auth.users) + (select count(*) from storage.buckets)
    + (select count(*) from pg_namespace where nspname !~ '^(pg_|_?timescaledb_)' and nspname <> 'public' and nspname <> all (:'platform'::name[]))
    + (select count(*) from pg_class where relnamespace = 'public'::regnamespace);
SQL
    )
    if [ "$found" != 0 ]; then
        echo "The target is not an empty project, so nothing was changed" >&2
        exit 1
    fi
    # Next the files are uploaded. Whatever would refuse one comes after that: a bucket's limits, which can be newer
    # than its files, and the trigger that protects the files of an account under a legal hold or being deleted.
    query --single-transaction -f schema.sql -f data.sql \
        -c "update storage.buckets set file_size_limit = null, allowed_mime_types = null" > /dev/null
else
    query --single-transaction -c "set session_replication_role = replica" -f managed.sql -f - <<'SQL' > /dev/null
create temporary table files (f jsonb);
-- The quote and the delimiter are characters that JSON never contains, so every line is taken as it is.
\copy files from files.jsonl with (format csv, quote E'\x01', delimiter E'\x02')
update storage.objects as o set owner = (r->>'owner')::uuid, owner_id = r->>'owner_id', created_at = (r->>'created_at')::timestamptz,
    updated_at = (r->>'updated_at')::timestamptz, user_metadata = nullif(r->'user_metadata', 'null')
from (select f->>'bucket' as bucket, f->>'name' as name, f->'row' as r from files) as f
where o.bucket_id = f.bucket and o.name = f.name;
\set buckets `cat buckets.json`
update storage.buckets as b set file_size_limit = (l->>'file_size_limit')::bigint,
    allowed_mime_types = case jsonb_typeof(l->'allowed_mime_types') when 'array' then array(select jsonb_array_elements_text(l->'allowed_mime_types')) end
from jsonb_array_elements(:'buckets'::jsonb) as l where b.id = l->>'id';
SQL
    { echo "begin;"; cat fingerprint.sql; } | query -v platform="$PLATFORM" -v skipped="$SKIPPED" -f - > restored.json
fi
