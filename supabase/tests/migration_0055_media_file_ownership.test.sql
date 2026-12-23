-- Migration 0055 test —
-- supabase/tests/migration_0055_media_file_ownership.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every FAIL raises errcode M0055. Works with or without 0044-0054.

begin;

create function pg_temp.ok(p_name text, p_pass boolean) returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: %', p_name using errcode = 'M0055';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

-- Runs a statement as a signed-in user (null: signed out). Returns the rows
-- it affected or returned, or -1 if 0055 refused it. Any other error fails.
create function pg_temp.run_as(p_user uuid, p_sql text) returns integer language plpgsql as $$
declare
    v_count integer;
begin
    perform set_config('request.jwt.claims', case when p_user is null then '{"role":"anon"}'
        else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true);
    execute 'set local role ' || case when p_user is null then 'anon' else 'authenticated' end;
    begin
        execute p_sql;
        get diagnostics v_count = row_count;
    exception when raise_exception then
        if sqlerrm not like 'That image is not available%' then raise; end if;
        v_count := -1;
    end;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v_count;
end;
$$;

create function pg_temp.reads(p_user uuid, p_path text) returns boolean language sql as $$
    select pg_temp.run_as(p_user, format(
        'select 1 from storage.objects where bucket_id = ''project-images'' and name = %L', p_path)) = 1;
$$;

insert into auth.users (id, email) values
    ('00000000-0000-0000-0000-000000005501', 'm0055-one@example.test'),
    ('00000000-0000-0000-0000-000000005502', 'm0055-two@example.test');
insert into public.project_drafts (id, user_id, title, description, category) values
    ('00000000-0000-0000-0000-000000005511', '00000000-0000-0000-0000-000000005501', 'First', 'A synthetic description, long enough.', 'workstation'),
    ('00000000-0000-0000-0000-000000005512', '00000000-0000-0000-0000-000000005502', 'Second', 'A synthetic description, long enough.', 'workstation');
insert into storage.objects (bucket_id, name, owner_id) values
    ('project-images', 'projects/00000000-0000-0000-0000-000000005511/one.jpg', '00000000-0000-0000-0000-000000005501'),
    ('project-images', 'projects/00000000-0000-0000-0000-000000005511/no-owner.jpg', null),
    ('project-images', 'projects/00000000-0000-0000-0000-000000005512/other-owner.jpg', '00000000-0000-0000-0000-000000005501'),
    ('project-images', 'projects/00000000-0000-0000-0000-000000005512/two.jpg', '00000000-0000-0000-0000-000000005502');

-- project_media
select pg_temp.ok('a user can add an image they uploaded', pg_temp.run_as('00000000-0000-0000-0000-000000005501',
    $q$insert into public.project_media (id, draft_id, storage_path) values ('00000000-0000-0000-0000-000000005521', '00000000-0000-0000-0000-000000005511', 'projects/00000000-0000-0000-0000-000000005511/one.jpg')$q$) = 1);
select pg_temp.ok('but not one somebody else uploaded', pg_temp.run_as('00000000-0000-0000-0000-000000005502',
    $q$insert into public.project_media (draft_id, storage_path) values ('00000000-0000-0000-0000-000000005512', 'projects/00000000-0000-0000-0000-000000005511/one.jpg')$q$) = -1);
select pg_temp.ok('nor one with no recorded owner', pg_temp.run_as('00000000-0000-0000-0000-000000005501',
    $q$insert into public.project_media (draft_id, storage_path) values ('00000000-0000-0000-0000-000000005511', 'projects/00000000-0000-0000-0000-000000005511/no-owner.jpg')$q$) = -1);
select pg_temp.ok('nor one that does not exist', pg_temp.run_as('00000000-0000-0000-0000-000000005501',
    $q$insert into public.project_media (draft_id, storage_path) values ('00000000-0000-0000-0000-000000005511', 'missing.jpg')$q$) = -1);
select pg_temp.ok('an existing row cannot be changed to one either', pg_temp.run_as('00000000-0000-0000-0000-000000005501',
    $q$update public.project_media set storage_path = 'projects/00000000-0000-0000-0000-000000005512/two.jpg' where id = '00000000-0000-0000-0000-000000005521'$q$) = -1);
select pg_temp.ok('ordinary edits to the row still work', pg_temp.run_as('00000000-0000-0000-0000-000000005501',
    $q$update public.project_media set alt_text = 'x', display_order = 2 where id = '00000000-0000-0000-0000-000000005521'$q$) = 1);

-- Draft files
select pg_temp.ok('a draft image is readable by its owner only',
    pg_temp.reads('00000000-0000-0000-0000-000000005501', 'projects/00000000-0000-0000-0000-000000005511/one.jpg')
    and not pg_temp.reads('00000000-0000-0000-0000-000000005502', 'projects/00000000-0000-0000-0000-000000005511/one.jpg')
    and not pg_temp.reads(null, 'projects/00000000-0000-0000-0000-000000005511/one.jpg'));
select pg_temp.ok('a file is only available to its uploader',
    not pg_temp.reads('00000000-0000-0000-0000-000000005502', 'projects/00000000-0000-0000-0000-000000005512/other-owner.jpg')
    and pg_temp.run_as('00000000-0000-0000-0000-000000005502',
        $q$update storage.objects set metadata = '{}' where name = 'projects/00000000-0000-0000-0000-000000005512/other-owner.jpg'$q$) = 0);
select pg_temp.ok('an owner can still replace their own', pg_temp.run_as('00000000-0000-0000-0000-000000005501',
    $q$update storage.objects set metadata = '{}' where name = 'projects/00000000-0000-0000-0000-000000005511/one.jpg'$q$) = 1);

-- Publish, unpublish, restore
select pg_temp.run_as('00000000-0000-0000-0000-000000005501',
    $q$update public.project_drafts set cover_media_id = '00000000-0000-0000-0000-000000005521' where id = '00000000-0000-0000-0000-000000005511'$q$);
select pg_temp.ok('publishing works', pg_temp.run_as('00000000-0000-0000-0000-000000005501',
    $q$select public.publish_draft('00000000-0000-0000-0000-000000005511')$q$) = 1);
select pg_temp.ok('a published image is public',
    pg_temp.reads(null, 'projects/00000000-0000-0000-0000-000000005511/one.jpg')
    and pg_temp.reads('00000000-0000-0000-0000-000000005502', 'projects/00000000-0000-0000-0000-000000005511/one.jpg'));
update public.builds set visibility = 'private' where user_id = '00000000-0000-0000-0000-000000005501';
select pg_temp.ok('and private again once unpublished',
    pg_temp.reads('00000000-0000-0000-0000-000000005501', 'projects/00000000-0000-0000-0000-000000005511/one.jpg')
    and not pg_temp.reads('00000000-0000-0000-0000-000000005502', 'projects/00000000-0000-0000-0000-000000005511/one.jpg')
    and not pg_temp.reads(null, 'projects/00000000-0000-0000-0000-000000005511/one.jpg'));

-- Written with triggers off.
set local session_replication_role = replica;
insert into public.builds (id, user_id, title, slug, description, category) values
    ('00000000-0000-0000-0000-000000005531', '00000000-0000-0000-0000-000000005502', 'Old', 'm0055-old', 'd', 'workstation');
insert into public.build_revisions (id, build_id, user_id, title, version, update_type) values
    ('00000000-0000-0000-0000-000000005532', '00000000-0000-0000-0000-000000005531', '00000000-0000-0000-0000-000000005502', 'r', 'v1.0', 'documentation');
insert into public.revision_media (revision_id, storage_path) values
    ('00000000-0000-0000-0000-000000005532', 'projects/00000000-0000-0000-0000-000000005511/one.jpg');
set local session_replication_role = origin;
select pg_temp.ok('a mismatched row grants nothing',
    not pg_temp.reads(null, 'projects/00000000-0000-0000-0000-000000005511/one.jpg')
    and not pg_temp.reads('00000000-0000-0000-0000-000000005502', 'projects/00000000-0000-0000-0000-000000005511/one.jpg'));

do $$
begin
    insert into public.revision_media (revision_id, storage_path) values
        ('00000000-0000-0000-0000-000000005532', 'projects/00000000-0000-0000-0000-000000005511/one.jpg');
    raise exception 'FAIL: revision_media accepted another user''s file' using errcode = 'M0055';
exception when raise_exception then
    perform pg_temp.ok('revision_media refuses another user''s file, whoever writes it', sqlerrm like 'That image is not available%');
end $$;
insert into public.revision_media (revision_id, storage_path) values ('00000000-0000-0000-0000-000000005532', 'lost.jpg');
select pg_temp.ok('a lost file does not block publishing a revision', true);

select pg_temp.ok('every policy that depends on a draft or build checks the file''s owner', (
    select count(*) = 5 and bool_and(qual like '%owner_id%') from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and (qual like '%project_drafts%' or qual like '%revision_media%')));
select pg_temp.ok('the trigger function cannot be called directly', not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role']) as r
    where has_function_privilege(r, 'public.enforce_media_file_ownership()', 'execute')));

rollback;
