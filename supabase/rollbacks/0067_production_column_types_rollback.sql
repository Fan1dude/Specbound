-- Rollback for: 0067_production_column_types
--
-- Lets the columns be empty again, as they could be in production, in case
-- something turns out to need that. The types stay: every version of the
-- website works with them, and going back would bring the wrong dates back.
-- On a database made from the migrations these columns were never allowed to be
-- empty; there, apply 0067 again afterwards.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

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

commit;
