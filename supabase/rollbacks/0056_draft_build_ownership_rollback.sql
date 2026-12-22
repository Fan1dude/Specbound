-- Rollback for: 0056_draft_build_ownership
--
-- WARNING: removes an ownership check. Links it cleared are not restored.

begin;
set local lock_timeout = '5s';

drop trigger if exists enforce_draft_build_ownership on public.project_drafts;
drop function if exists public.enforce_draft_build_ownership();

commit;
