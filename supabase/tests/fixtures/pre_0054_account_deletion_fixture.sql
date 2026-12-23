-- Fixture for migration_0054_legacy_upgrade.test.sql: a database at 0053
-- that already holds a hold, and jobs written by the vulnerable
-- self_delete_account(). Load after a reset to version 0053, before 0054.
-- Disposable local database only.

-- An upgrade that stops before 0054 must leave no way to run the unsafe
-- versions.
do $$
begin
    if exists (
        select 1 from pg_proc as p, unnest(array['anon', 'authenticated', 'service_role']) as r
        where p.pronamespace = 'public'::regnamespace and p.proname = 'self_delete_account'
          and has_function_privilege(r, p.oid, 'execute')
    ) then
        raise exception 'FAIL: self_delete_account() is callable before 0054';
    end if;
end $$;

insert into auth.users (id, email) values
    ('00000000-0000-0000-0000-000000005601', 'pre0054-attacker@example.test'),
    ('00000000-0000-0000-0000-000000005602', 'pre0054-victim@example.test'),
    ('00000000-0000-0000-0000-000000005603', 'pre0054-held@example.test'),
    ('00000000-0000-0000-0000-000000005604', 'pre0054-bystander@example.test');

insert into storage.objects (bucket_id, name, owner_id) values
    ('project-images', 'avatars/00000000-0000-0000-0000-000000005601/500.jpg', '00000000-0000-0000-0000-000000005601'),
    ('project-images', 'avatars/00000000-0000-0000-0000-000000005602/500.jpg', '00000000-0000-0000-0000-000000005602');

insert into public.builds (id, user_id, title, slug, description, category) values
    ('00000000-0000-0000-0000-000000005610', '00000000-0000-0000-0000-000000005604', 'Bystander', 'pre0054-bystander', 'd', 'workstation');

insert into public.account_deletion_jobs (former_user_id, state, storage_paths) values
    ('00000000-0000-0000-0000-000000005601', 'auth_deleted', array[
        'avatars/00000000-0000-0000-0000-000000005601/500.jpg',
        'avatars/00000000-0000-0000-0000-000000005602/500.jpg']),
    ('00000000-0000-0000-0000-000000005603', 'db_prepared', '{}');

insert into public.legal_holds (user_id, reason) values
    ('00000000-0000-0000-0000-000000005603', 'Placed before 0054');
