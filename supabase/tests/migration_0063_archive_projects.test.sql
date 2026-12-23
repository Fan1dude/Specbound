-- Migration 0063 test —
-- supabase/tests/migration_0063_archive_projects.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises. Who may call the functions is in
-- access_matrix.test.sql.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0063';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000063' || lpad(n::text, 2, '0'))::uuid;
$$;

-- Runs p_sql as this person. Returns null, or the code and text of the error.
create function pg_temp.try(p_user integer, p_sql text) returns text language plpgsql as $$
declare
    v_error text;
begin
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(p_user), 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
        execute p_sql;
    exception when others then
        v_error := sqlstate || ' ' || sqlerrm;
    end;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v_error;
end;
$$;

-- 1 is the builder, 2 somebody else.
insert into auth.users (id, email)
select pg_temp.uid(n), 'm0063-' || n || '@example.test' from generate_series(1, 2) n;
insert into public.builds (id, user_id, title, slug, category, visibility, updated_at)
    values (pg_temp.uid(10), pg_temp.uid(1), 'Desk', 'm0063', 'workstation', 'public', '2026-01-01');
insert into public.project_drafts (id, user_id, title, category, updated_at)
    values (pg_temp.uid(12), pg_temp.uid(1), 'Shelf', 'workstation', '2026-01-01');

do $$
declare
    v_error text;
    v_before jsonb;
    v_build public.builds;
begin
    select to_jsonb(b) into v_before from public.builds b where id = pg_temp.uid(10);

    v_error := pg_temp.try(1, format('select public.set_build_archived(%L, true)', pg_temp.uid(10)));
    select * into v_build from public.builds where id = pg_temp.uid(10);
    perform pg_temp.ok('the builder can archive a project', v_error is null and v_build.archived_at = now(), v_error);
    perform pg_temp.ok('and nothing else about it changes', to_jsonb(v_build) - 'archived_at' = v_before - 'archived_at', to_jsonb(v_build)::text);

    update public.builds set archived_at = '2026-02-02' where id = pg_temp.uid(10);
    perform pg_temp.try(1, format('select public.set_build_archived(%L, true)', pg_temp.uid(10)));
    perform pg_temp.ok('archiving twice keeps the first date',
        (select archived_at = '2026-02-02' from public.builds where id = pg_temp.uid(10)));

    v_error := pg_temp.try(2, format('select public.set_build_archived(%L, false)', pg_temp.uid(10)));
    perform pg_temp.ok('nobody else can restore it', v_error = 'P0001 Project not found.'
        and (select archived_at is not null from public.builds where id = pg_temp.uid(10)), v_error);
    perform pg_temp.ok('and one that does not exist gets the same answer',
        pg_temp.try(2, format('select public.set_build_archived(%L, false)', pg_temp.uid(99))) = v_error);

    v_error := pg_temp.try(1, format('select public.set_build_archived(%L, false)', pg_temp.uid(10)));
    perform pg_temp.ok('the builder can restore it', v_error is null
        and (select to_jsonb(b) from public.builds b where id = pg_temp.uid(10)) = v_before, v_error);

    v_error := pg_temp.try(1, format('update public.project_drafts set archived_at = now() where id = %L', pg_temp.uid(12)));
    perform pg_temp.ok('the builder can archive a draft', v_error is null
        and (select archived_at is not null from public.project_drafts where id = pg_temp.uid(12)), v_error);
    perform pg_temp.ok('which does not count as work on it',
        (select updated_at = '2026-01-01' from public.project_drafts where id = pg_temp.uid(12)));
    perform pg_temp.try(2, format('update public.project_drafts set archived_at = null where id = %L', pg_temp.uid(12)));
    perform pg_temp.ok('nobody else can restore it',
        (select archived_at is not null from public.project_drafts where id = pg_temp.uid(12)));

    v_error := pg_temp.try(1, format('update public.project_drafts set title = ''Shelves'' where id = %L', pg_temp.uid(12)));
    perform pg_temp.ok('a real edit does', v_error is null
        and (select updated_at = now() from public.project_drafts where id = pg_temp.uid(12)), v_error);
end;
$$;

rollback;
