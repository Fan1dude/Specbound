-- Migration: 0056_draft_build_ownership
-- Status: see migrations.md.
--
-- A draft may only be linked (published_build_id) to a build with the same
-- owner. This covers publish_draft(), restore_revision_to_draft() and direct
-- API writes.
--
-- Links that do not match are cleared. The draft is kept;
-- its next publish creates a new build. The ids are written to the Postgres
-- log; `supabase db push` does not show them. Run the read-only check in
-- migrations.md before applying.
--
-- Numbering: 0044-0054 are reserved for the account-deletion work. This file depends on 0000-0043 only and works with or
-- without them. See "Numbering of 0055 and 0056" in migrations.md.
--
-- Rollback: 0056_draft_build_ownership_rollback.sql. Cleared links are not
-- restored.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

create function public.enforce_draft_build_ownership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.published_build_id is not null and not exists (
        select 1 from public.builds as b
        where b.id = new.published_build_id and b.user_id = new.user_id
    ) then
        raise exception 'That project is not available.';
    end if;
    return new;
end;
$$;

revoke all on function public.enforce_draft_build_ownership() from public, anon, authenticated, service_role;

create trigger enforce_draft_build_ownership
    before insert or update of published_build_id, user_id on public.project_drafts
    for each row execute function public.enforce_draft_build_ownership();

-- Creating the trigger locked the table against writes until commit.
do $$
declare
    v_cleared text;
begin
    with cleared as (
        update public.project_drafts as d set published_build_id = null
        from public.builds as b
        where b.id = d.published_build_id and b.user_id is distinct from d.user_id
        returning d.id as draft_id, b.id as build_id
    )
    select string_agg(format('draft %s from build %s', draft_id, build_id), ', ') into v_cleared from cleared;
    if v_cleared is not null then
        raise warning '0056 unlinked: %', v_cleared;
    end if;
end $$;

commit;
