-- Rollback for: 0049_account_deletion_challenge
--
-- Removes self-service deletion entirely. 0048's zero-argument
-- self_delete_account() is deliberately NOT restored: it deletes the
-- caller's account with no proof of a recent password entry, so any live
-- session would be enough.
--
-- Also drops account_deletion_challenges. Losing an unused challenge is
-- harmless; a caller simply requests a new one.

begin;

-- If a table is busy, give up and change nothing, rather than hold up
-- every request queued behind this.
set local lock_timeout = '5s';

drop function if exists public.self_delete_account();
drop function if exists public.self_delete_account(uuid);
drop function if exists public.request_account_deletion_challenge();
drop table if exists public.account_deletion_challenges;

commit;
