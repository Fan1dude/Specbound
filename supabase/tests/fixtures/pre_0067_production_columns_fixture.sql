-- Fixture: pre_0067_production_columns_fixture.sql
--
-- Gives a local database with 0000-0066 the columns that production had when it
-- was compared with the migrations on 2026-12-23, and one project in them.
-- Never run this against anything but a disposable local database.

alter table public.builds
    alter column updated_at type timestamp using updated_at at time zone 'UTC',
    alter column views type smallint,
    alter column likes_count type smallint,
    alter column featured_order type smallint,
    alter column featured_order set default 0,
    alter column status set default 'in_progress',
    alter column description drop default;
alter table public.build_revisions
    alter column progress type smallint,
    alter column update_type set default 'progress',
    alter column description drop default;
alter table public.builds
    alter column user_id drop not null,
    alter column slug drop not null,
    alter column category drop not null,
    alter column description drop not null,
    alter column specifications drop not null,
    alter column status drop not null,
    alter column featured drop not null,
    alter column views drop not null,
    alter column likes_count drop not null,
    alter column created_at drop not null,
    alter column updated_at drop not null;
alter table public.build_revisions
    alter column build_id drop not null,
    alter column description drop not null,
    alter column update_type drop not null,
    alter column progress drop not null,
    alter column milestone drop not null,
    alter column attachments drop not null,
    alter column created_at drop not null;
alter table public.profiles alter column username drop not null;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000006701', 'm0067@example.test');
insert into public.builds (id, user_id, title, slug, category, description, views, updated_at)
    values ('00000000-0000-0000-0000-000000006710', '00000000-0000-0000-0000-000000006701', 'Desk', 'm0067', 'workstation', '', 32767, '2026-01-02 03:04:05');
insert into public.build_revisions (build_id, user_id, title, description, version, progress)
    values ('00000000-0000-0000-0000-000000006710', '00000000-0000-0000-0000-000000006701', 'First', '', '1', 40);
