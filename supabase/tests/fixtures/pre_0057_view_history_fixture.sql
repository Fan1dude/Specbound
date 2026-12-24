-- Fixture for migration_0057_legacy_upgrade.test.sql. Load it at version 0056.
-- 01 has an account, 02 a soft-deleted one. The accounts of 03, 04 and 05 are
-- gone; 04 is still under a legal hold, the hold on 05 was released.
insert into auth.users (id, email, deleted_at) values
    ('00000000-0000-0000-0000-000000005701', 'pre0057-one@example.test', null),
    ('00000000-0000-0000-0000-000000005702', 'pre0057-two@example.test', now());
insert into public.legal_holds (user_id, reason, released_at) values
    ('00000000-0000-0000-0000-000000005704', 'x', null),
    ('00000000-0000-0000-0000-000000005705', 'x', now());
insert into public.builds (id, user_id, title, slug, description, category) values
    ('00000000-0000-0000-0000-000000005710', '00000000-0000-0000-0000-000000005701', 'x', 'pre0057', 'd', 'workstation');
insert into public.build_view_cooldowns (build_id, viewer_key)
    select '00000000-0000-0000-0000-000000005710', key from unnest(array[
        'anon:00000000-0000-0000-0000-000000005703',
        'user:00000000-0000-0000-0000-000000005701',
        'user:00000000-0000-0000-0000-000000005702',
        'user:00000000-0000-0000-0000-000000005703',
        'user:00000000-0000-0000-0000-000000005704',
        'user:00000000-0000-0000-0000-000000005705']) as key;
