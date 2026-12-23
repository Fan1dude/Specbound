-- Rollback for: 0063_archive_projects
--
-- Roll the website back first: it calls this function.
--
-- Which projects were archived is forgotten: they are back in the main list of
-- the Workshop. The projects themselves stay.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

drop function public.set_build_archived(uuid, boolean);

-- As in 0001.
drop trigger set_project_drafts_updated_at on public.project_drafts;
create trigger set_project_drafts_updated_at
    before update on public.project_drafts
    for each row
    execute function public.set_updated_at();

alter table public.project_drafts drop column archived_at;
alter table public.builds drop column archived_at;

commit;
