-- Fixture for migration_0056_legacy_upgrade.test.sql. Load it at version 0055.
insert into auth.users (id, email) values
    ('00000000-0000-0000-0000-000000005601', 'm0056-one@example.test'),
    ('00000000-0000-0000-0000-000000005602', 'm0056-two@example.test');
insert into public.builds (id, user_id, title, slug, description, category) values
    ('00000000-0000-0000-0000-000000005611', '00000000-0000-0000-0000-000000005601', 'One', 'm0056-fixture-one', 'd', 'workstation'),
    ('00000000-0000-0000-0000-000000005612', '00000000-0000-0000-0000-000000005602', 'Two', 'm0056-fixture-two', 'd', 'workstation');
insert into public.project_drafts (id, user_id, title, category, published_build_id) values
    ('00000000-0000-0000-0000-000000005621', '00000000-0000-0000-0000-000000005602', 'Mismatched', 'workstation', '00000000-0000-0000-0000-000000005611'),
    ('00000000-0000-0000-0000-000000005622', '00000000-0000-0000-0000-000000005602', 'Matching', 'workstation', '00000000-0000-0000-0000-000000005612');
