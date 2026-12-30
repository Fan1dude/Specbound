-- Migration 0064 test —
-- supabase/tests/migration_0064_tags.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises. Who may call the functions is in
-- access_matrix.test.sql.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0064';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000064' || lpad(n::text, 2, '0'))::uuid;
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

-- 1 is the builder.
insert into auth.users (id, email) values (pg_temp.uid(1), 'm0064@example.test');
insert into public.project_drafts (id, user_id, title, description, category, tags)
    values (pg_temp.uid(12), pg_temp.uid(1), 'Desk', repeat('x', 20), 'workstation', 'walnut,esp32');
insert into storage.objects (bucket_id, name, owner_id)
    values ('project-images', 'projects/' || pg_temp.uid(12) || '/a.jpg', pg_temp.uid(1)::text);
insert into public.project_media (id, draft_id, storage_path)
    values (pg_temp.uid(13), pg_temp.uid(12), 'projects/' || pg_temp.uid(12) || '/a.jpg');
update public.project_drafts set cover_media_id = pg_temp.uid(13) where id = pg_temp.uid(12);

do $$
declare
    v_error text;
    v_tags text;
    v_first uuid;
    v_publish constant text := format('select public.publish_draft(%L)', pg_temp.uid(12));
    v_save constant text := format('update public.project_drafts set tags = %%L where id = %L', pg_temp.uid(12));
    v_restore constant text := 'select public.restore_revision_to_draft(%L, (select updated_at from public.project_drafts))';
begin
    -- What fits -----------------------------------------------------------
    foreach v_tags in array array['', 'a', 'raspberry pi', repeat('ä', 30), 'a,b,c,d,e,f,g,h,i,j'] loop
        v_error := pg_temp.try(1, format(v_save, v_tags));
        perform pg_temp.ok('saved: ' || v_tags, v_error is null, v_error);
    end loop;
    foreach v_tags in array array[',', 'a,', ',a', 'a,,b', repeat('ä', 31), 'a,b,c,d,e,f,g,h,i,j,k', E'a\n,'] loop
        v_error := pg_temp.try(1, format(v_save, v_tags));
        perform pg_temp.ok('refused: ' || v_tags, v_error like '23514 %', v_error);
    end loop;

    -- Publishing and restoring ----------------------------------------------
    perform pg_temp.try(1, format(v_save, 'walnut,esp32'));
    v_error := pg_temp.try(1, v_publish);
    perform pg_temp.ok('the first version has the tags', v_error is null
        and (select tags from public.builds where user_id = pg_temp.uid(1)) = 'walnut,esp32'
        and (select tags from public.build_revisions where user_id = pg_temp.uid(1)) = 'walnut,esp32', v_error);
    select id into v_first from public.build_revisions where user_id = pg_temp.uid(1);

    perform pg_temp.try(1, format(v_save, 'oak'));
    perform pg_temp.ok('a change of the draft is not public yet',
        (select tags from public.builds where user_id = pg_temp.uid(1)) = 'walnut,esp32');
    v_error := pg_temp.try(1, v_publish);
    perform pg_temp.ok('the next version has the new ones', v_error is null
        and (select tags from public.builds where user_id = pg_temp.uid(1)) = 'oak'
        and (select tags from public.build_revisions where user_id = pg_temp.uid(1) and id <> v_first) = 'oak', v_error);
    perform pg_temp.ok('and the first one keeps its own',
        (select tags from public.build_revisions where id = v_first) = 'walnut,esp32');

    v_error := pg_temp.try(1, format(v_restore, v_first));
    perform pg_temp.ok('restoring brings them back', v_error is null
        and (select tags from public.project_drafts where id = pg_temp.uid(12)) = 'walnut,esp32', v_error);

    update public.build_revisions set tags = null where id = v_first;
    perform pg_temp.try(1, format(v_save, 'ash'));
    v_error := pg_temp.try(1, format(v_restore, v_first));
    perform pg_temp.ok('a version that does not know its tags leaves them alone', v_error is null
        and (select tags from public.project_drafts where id = pg_temp.uid(12)) = 'ash', v_error);

    delete from public.project_drafts where id = pg_temp.uid(12);
    v_error := pg_temp.try(1, format('select public.restore_revision_to_draft(%L)', v_first));
    perform pg_temp.ok('and a new draft gets those of the project', v_error is null
        and (select tags from public.project_drafts where user_id = pg_temp.uid(1)) = 'oak', v_error);
end;
$$;

rollback;
