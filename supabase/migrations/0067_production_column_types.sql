-- Migration: 0067_production_column_types
-- Status: see migrations.md.
--
-- The oldest tables were made by hand, before there were migrations, and 0000
-- describes them from memory. Production was compared with the migrations on
-- 2026-12-23: some columns have another type there, or may be empty. This gives
-- them the types of 0000, so that what the tests prove also holds there:
--
-- 1. builds.updated_at had no time zone. Browsers read such a date as local
--    time, so west of Greenwich a project seemed to change hours after it did,
--    and the Workshop overlooked changes made soon after publishing.
-- 2. views and likes_count ended at 32,767. The next one would have failed.
-- 3. Columns that are always filled in could be empty.
--
-- On a database made from these migrations it changes nothing.
--
-- Rollback: 0067_production_column_types_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

do $$
begin
    -- now() was stored in the time zone of the database, which is UTC.
    if (select atttypid from pg_attribute
        where attrelid = 'public.builds'::regclass and attname = 'updated_at') = 'timestamp'::regtype then
        alter table public.builds
            alter column updated_at drop default,
            alter column updated_at type timestamptz using updated_at at time zone 'UTC',
            alter column updated_at set default now();
    end if;
end;
$$;

alter table public.builds
    alter column views type integer,
    alter column likes_count type integer,
    alter column featured_order type integer,
    alter column user_id set not null,
    alter column slug set not null,
    alter column category set not null,
    alter column description set not null,
    alter column description set default '',
    alter column specifications set not null,
    alter column status set not null,
    alter column featured set not null,
    alter column views set not null,
    alter column likes_count set not null,
    alter column created_at set not null,
    alter column updated_at set not null;

alter table public.build_revisions
    alter column progress type integer,
    alter column build_id set not null,
    alter column description set not null,
    alter column description set default '',
    alter column update_type set not null,
    alter column progress set not null,
    alter column milestone set not null,
    alter column attachments set not null,
    alter column created_at set not null;

alter table public.profiles alter column username set not null;

commit;
