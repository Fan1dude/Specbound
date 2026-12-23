-- Fixture for migration_0054_legacy_upgrade.test.sql: a database at 0053
-- that already holds a hold, and jobs written by the vulnerable
-- self_delete_account(). Load after a reset to version 0053, before 0054.
-- Disposable local database only.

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
