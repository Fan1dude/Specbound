-- Migration: 0063_archive_projects
-- Status: see migrations.md.
--
-- A project can be archived and restored (docs/SCOPE.md §3). An archived project
-- leaves the main list of the Workshop. Everybody who could read it still can.
--
-- 1. When a project was archived. A draft that was never published has no row in
--    builds, so it has its own. The owner writes that one like the rest of the
--    draft.
-- 2. Nobody can write to builds directly, so a function does it.
--
-- Rollback: 0063_archive_projects_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- 1.
alter table public.builds add column archived_at timestamptz;
alter table public.project_drafts add column archived_at timestamptz;

-- 2. updated_at stays: nothing about the project changed. Whoever may not
-- archive it gets the same answer as for one that does not exist.
create function public.set_build_archived(p_build_id uuid, p_archived boolean)
returns public.builds
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_build public.builds;
begin
    update public.builds as b
    set archived_at = case when p_archived then coalesce(b.archived_at, now()) end
    where b.id = p_build_id and b.user_id = (select auth.uid())
    returning b.* into v_build;

    if not found then
        raise exception 'Project not found.';
    end if;

    return v_build;
end;
$$;

revoke all on function public.set_build_archived(uuid, boolean) from public, anon;
grant execute on function public.set_build_archived(uuid, boolean) to authenticated;

commit;
