-- Migration 0067 upgrade test: a database whose oldest columns are production's.
-- NOT part of the main test loop:
--   1. npx supabase db reset --local --no-seed --version 0066
--   2. load fixtures/pre_0067_production_columns_fixture.sql
--   3. npx supabase migration up --local
--   4. run this file. It rolls back what it changes.
begin;

do $$
declare
    v_build constant uuid := '00000000-0000-0000-0000-000000006710';
    v_columns text;
begin
    if (select updated_at from public.builds where id = v_build) is distinct from '2026-01-02 03:04:05+00'::timestamptz then
        raise exception 'FAIL: the project has another date: %', (select updated_at from public.builds where id = v_build);
    end if;
    raise notice 'PASS: the project kept its date, now with a time zone';

    if (select to_jsonb(b) ->> 'updated_at' from public.builds as b where id = v_build) !~ '(\+00:00|Z)$' then
        raise exception 'FAIL: the browser gets a date without a time zone';
    end if;
    raise notice 'PASS: the browser gets the time zone';

    update public.builds set views = views + 1, likes_count = 32768 where id = v_build;
    raise notice 'PASS: more than 32,767 views and likes';

    if (select progress from public.build_revisions where build_id = v_build) <> 40 then
        raise exception 'FAIL: the version lost its progress';
    end if;
    raise notice 'PASS: the version kept its progress';

    select string_agg(format('%s.%s %s', attrelid::regclass, attname, format_type(atttypid, atttypmod)), ', ' order by attrelid::regclass::text, attname)
    into v_columns
    from pg_attribute
    where attnum > 0 and not attisdropped and (
        (attrelid = 'public.builds'::regclass and (not attnotnull and attname in ('user_id', 'slug', 'category', 'description',
            'specifications', 'status', 'featured', 'views', 'likes_count', 'created_at', 'updated_at')
            or atttypid in ('smallint'::regtype, 'timestamp'::regtype)))
        or (attrelid = 'public.build_revisions'::regclass and (not attnotnull and attname in ('build_id', 'description',
            'update_type', 'progress', 'milestone', 'attachments', 'created_at')
            or atttypid in ('smallint'::regtype, 'timestamp'::regtype)))
        or (attrelid = 'public.profiles'::regclass and not attnotnull and attname = 'username'));
    if v_columns is not null then
        raise exception 'FAIL: still as before: %', v_columns;
    end if;
    raise notice 'PASS: every column has the type of 0000 and must be filled in';

    begin
        update public.profiles set username = null where id = '00000000-0000-0000-0000-000000006701';
        raise exception 'FAIL: a profile without a username';
    exception when not_null_violation then
        raise notice 'PASS: no profile without a username';
    end;

    insert into public.builds (user_id, title, slug, category) values ('00000000-0000-0000-0000-000000006701', 'New', 'm0067-new', 'workstation');
    if (select updated_at from public.builds where slug = 'm0067-new') is distinct from now() then
        raise exception 'FAIL: a new project does not get the time of now';
    end if;
    raise notice 'PASS: a new project gets the time of now';
end $$;

rollback;
