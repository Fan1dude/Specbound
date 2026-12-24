# Runs inside the throwaway container, which has no network. Rebuilds the database from the files of a backup.
set -euo pipefail
cd /work
. ./env
query() { psql -XqAt -h /var/run/postgresql -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@"; }

# A new project comes with Supabase's own tables. This empty Postgres does not, so it gets the source's.
query -U supabase_admin -c "drop schema if exists auth cascade" -c "drop schema if exists storage cascade" -f platform.sql > /dev/null

# From here on this is what a real restore does, with no more rights than a project's owner has.
query -U postgres --single-transaction -f schema.sql -f data.sql -f managed.sql > /dev/null
{ echo "begin;"; cat fingerprint.sql; } | query -U postgres -v platform="$PLATFORM" -v skipped="$SKIPPED" -f - > restored.json
