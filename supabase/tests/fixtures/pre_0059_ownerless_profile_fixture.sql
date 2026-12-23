-- For migration_0059_legacy_upgrade.test.sql: profiles as they can be before
-- 0059. A profile without an account behind it can have somebody's name.
insert into auth.users (id, email, raw_user_meta_data) values
    ('00000000-0000-0000-0000-000000005901', 'one@example.test', '{"username": "Taken_Name"}'),
    ('00000000-0000-0000-0000-000000005902', 'two@example.test', '{"username": "somebody"}');
insert into public.profiles (id, username, display_name) values
    ('00000000-0000-0000-0000-000000005903', 'taken_name', 'Nobody'),
    ('00000000-0000-0000-0000-000000005904', 'x', 'Nobody either');
