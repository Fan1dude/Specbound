-- Migration 0056 test —
-- supabase/tests/migration_0056_draft_build_ownership.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every FAIL raises errcode M0056. Works with or without 0044-0054.
-- The clearing of older links is covered by migration_0056_legacy_upgrade.

begin;
insert into auth.users (id, email) values
    ('00000000-0000-0000-0000-00000000aa01', 'v@example.test'), ('00000000-0000-0000-0000-00000000aa02', 'a@example.test');
insert into public.builds (id, user_id, title, slug, description, category) values
    ('00000000-0000-0000-0000-00000000bb01', '00000000-0000-0000-0000-00000000aa01', 'Other title', 'm0056-other', 'd', 'workstation'),
    ('00000000-0000-0000-0000-00000000bb02', '00000000-0000-0000-0000-00000000aa02', 'Own title', 'm0056-own', 'd', 'workstation');
insert into storage.objects (bucket_id, name, owner_id) values ('project-images', 'x.jpg', '00000000-0000-0000-0000-00000000aa02');
set local role authenticated;
do $$
declare
    v_user constant uuid := '00000000-0000-0000-0000-00000000aa02';
    v_draft uuid := gen_random_uuid();
    v_media uuid := gen_random_uuid();
begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    insert into public.project_drafts (id, user_id, title, description, category, published_build_id)
        values (v_draft, v_user, 'Mine', 'A synthetic description long enough', 'workstation', '00000000-0000-0000-0000-00000000bb02');
    insert into public.project_media (id, draft_id, storage_path) values (v_media, v_draft, 'x.jpg');
    update public.project_drafts set cover_media_id = v_media where id = v_draft;
    perform public.publish_draft(v_draft);
    raise notice 'PASS: publishing to one''s own build works';
    begin
        update public.project_drafts set published_build_id = '00000000-0000-0000-0000-00000000bb01' where id = v_draft;
        raise exception 'FAIL: a draft was linked to another user''s build' using errcode = 'M0056';
    exception when raise_exception then raise notice 'PASS: refused on update'; end;
    begin
        insert into public.project_drafts (user_id, title, category, published_build_id)
            values (v_user, 'x', 'workstation', '00000000-0000-0000-0000-00000000bb01');
        raise exception 'FAIL: a draft was created with another user''s build' using errcode = 'M0056';
    exception when raise_exception then raise notice 'PASS: refused on insert'; end;
end $$;
rollback;
