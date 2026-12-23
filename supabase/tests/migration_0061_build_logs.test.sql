-- Migration 0061 test —
-- supabase/tests/migration_0061_build_logs.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises. Who may call the functions is in
-- access_matrix.test.sql.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0061';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000061' || lpad(n::text, 2, '0'))::uuid;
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

-- The version from this test's publishing. The one it starts with is older.
create function pg_temp.newest() returns public.build_revisions language sql as $$
    select r.* from public.build_revisions as r where r.user_id = pg_temp.uid(1) order by r.created_at desc limit 1;
$$;

-- 1 is the builder, 2 somebody else.
insert into auth.users (id, email)
select pg_temp.uid(n), 'm0061-' || n || '@example.test' from generate_series(1, 2) n;
insert into public.builds (id, user_id, title, slug, category, visibility)
    values (pg_temp.uid(10), pg_temp.uid(1), 'Desk', 'm0061', 'workstation', 'public');
insert into public.build_revisions (id, build_id, user_id, title, description, version, update_type, snapshot_title, snapshot_description, category, created_at)
    values (pg_temp.uid(11), pg_temp.uid(10), pg_temp.uid(1), 'Initial publish', '', 'v1.0', 'documentation', 'Desk', 'As it was', 'workstation', now() - interval '1 day');
insert into public.project_drafts (id, user_id, title, description, category, published_build_id)
    values (pg_temp.uid(12), pg_temp.uid(1), 'Desk, second try', repeat('x', 20), 'workstation', pg_temp.uid(10));
insert into storage.objects (bucket_id, name, owner_id)
    values ('project-images', 'projects/' || pg_temp.uid(12) || '/a.jpg', pg_temp.uid(1)::text);
insert into public.project_media (id, draft_id, storage_path)
    values (pg_temp.uid(13), pg_temp.uid(12), 'projects/' || pg_temp.uid(12) || '/a.jpg');
update public.project_drafts set cover_media_id = pg_temp.uid(13) where id = pg_temp.uid(12);

do $$
declare
    v_error text;
    v_before jsonb;
    v_after jsonb;
    v_text constant text[] := array['title', 'description', 'reason', 'learned', 'next_step'];
    v_new public.build_revisions;
begin
    -- Correcting a log ----------------------------------------------------
    select to_jsonb(r) into v_before from public.build_revisions r where id = pg_temp.uid(11);

    v_error := pg_temp.try(1, format($s$select public.edit_build_log(%L, E' First version \n', E'It stands.\n\nIt holds.', 'No room', ' ', 'Paint')$s$, pg_temp.uid(11)));
    select to_jsonb(r) into v_after from public.build_revisions r where id = pg_temp.uid(11);
    perform pg_temp.ok('the builder can write a log later', v_error is null, v_error);
    perform pg_temp.ok('every answer is kept, without the spaces around it',
        v_after ->> 'title' = 'First version' and v_after ->> 'description' = E'It stands.\n\nIt holds.'
        and v_after ->> 'reason' = 'No room' and v_after ->> 'next_step' = 'Paint', v_after::text);
    perform pg_temp.ok('an answer of only spaces is none', v_after -> 'learned' = 'null'::jsonb);
    perform pg_temp.ok('nothing else in that version changes', v_after - v_text = v_before - v_text);

    v_error := pg_temp.try(1, format($s$select public.edit_build_log(%L, 'First version')$s$, pg_temp.uid(11)));
    perform pg_temp.ok('answers can be taken back', v_error is null and exists (
        select 1 from public.build_revisions where id = pg_temp.uid(11)
        and description = '' and reason is null and next_step is null), v_error);

    -- What is refused -----------------------------------------------------
    v_error := pg_temp.try(1, format($s$select public.edit_build_log(%L, E' \n')$s$, pg_temp.uid(11)));
    perform pg_temp.ok('a log needs a title', v_error = '23514 Say in a few words what changed.', v_error);
    v_error := pg_temp.try(1, format($s$select public.edit_build_log(%L, null)$s$, pg_temp.uid(11)));
    perform pg_temp.ok('also if there is none at all', v_error like '23514 Say in%', v_error);

    v_error := pg_temp.try(1, format($s$select public.edit_build_log(%L, repeat('x', 121))$s$, pg_temp.uid(11)));
    perform pg_temp.ok('a title has 120 characters at most', v_error like 'PT413 %', v_error);
    for i in 1..4 loop
        v_error := pg_temp.try(1, format($s$select public.edit_build_log(%L, 'x'%s, repeat('x', 2001))$s$, pg_temp.uid(11), repeat(', null', i - 1)));
        perform pg_temp.ok(format('answer %s has 2000 characters at most', i), v_error like 'PT413 %', v_error);
    end loop;
    v_error := pg_temp.try(1, format($s$select public.edit_build_log(%1$L, repeat('ä', 120), repeat('ä', 2000), repeat('ä', 2000), repeat('ä', 2000), repeat('ä', 2000))$s$, pg_temp.uid(11)));
    perform pg_temp.ok('exactly that many fit, in any language', v_error is null, v_error);

    v_error := pg_temp.try(2, format($s$select public.edit_build_log(%L, 'Mine')$s$, pg_temp.uid(11)));
    perform pg_temp.ok('nobody else can write it', v_error = 'P0002 Build Log not found.', v_error);
    perform pg_temp.ok('and one that does not exist gets the same answer',
        pg_temp.try(2, format($s$select public.edit_build_log(%L, 'Mine')$s$, pg_temp.uid(99))) = v_error);

    v_error := pg_temp.try(1, format($s$update public.build_revisions set snapshot_title = 'x' where id = %L$s$, pg_temp.uid(11)));
    perform pg_temp.ok('the version itself still cannot be changed directly',
        (select snapshot_title from public.build_revisions where id = pg_temp.uid(11)) = 'Desk', v_error);

    for v_error in select unnest(array['reason', 'learned', 'next_step']) loop
        begin
            execute format('update public.build_revisions set %I = repeat(''x'', 2001) where id = %L', v_error, pg_temp.uid(11));
            perform pg_temp.ok(v_error || ' has a limit of its own', false);
        exception when check_violation then
            perform pg_temp.ok(v_error || ' has a limit of its own', true);
        end;
    end loop;

    -- Publishing with a log -----------------------------------------------
    v_error := pg_temp.try(1, format($s$select public.publish_draft_with_log(%L, repeat('x', 121))$s$, pg_temp.uid(12)));
    perform pg_temp.ok('if the log is refused, nothing is published', v_error like 'PT413 %'
        and (select count(*) from public.build_revisions where build_id = pg_temp.uid(10)) = 1
        and (select title from public.builds where id = pg_temp.uid(10)) = 'Desk', v_error);

    v_error := pg_temp.try(2, format($s$select public.publish_draft_with_log(%L, 'Mine')$s$, pg_temp.uid(12)));
    perform pg_temp.ok('nobody else can publish it', v_error like 'P0001 Only the draft owner%', v_error);

    v_error := pg_temp.try(1, format($s$select public.publish_draft_with_log(%L, 'Quieter fan', 'Silence', 'Too loud', 'Size matters', 'Paint')$s$, pg_temp.uid(12)));
    v_new := pg_temp.newest();
    perform pg_temp.ok('a version is published with its log', v_error is null
        and (v_new.version, v_new.title, v_new.description, v_new.reason, v_new.learned, v_new.next_step)
            = ('v1.1', 'Quieter fan', 'Silence', 'Too loud', 'Size matters', 'Paint'), coalesce(v_error, v_new::text));
    perform pg_temp.ok('with what was in the draft', v_new.snapshot_title = 'Desk, second try'
        and (select count(*) from public.revision_media where revision_id = v_new.id) = 1);
    perform pg_temp.ok('and the older log stays as it was',
        (select title from public.build_revisions where id = pg_temp.uid(11)) = repeat('ä', 120));

    delete from public.build_revisions where id = v_new.id;
    v_error := pg_temp.try(1, format($s$select public.publish_draft_with_log(%L, p_next_step => 'Paint')$s$, pg_temp.uid(12)));
    v_new := pg_temp.newest();
    perform pg_temp.ok('a log can do without a title', v_error is null
        and (v_new.title, v_new.next_step) = ('Documentation update', 'Paint'), coalesce(v_error, v_new::text));
end;
$$;

rollback;
