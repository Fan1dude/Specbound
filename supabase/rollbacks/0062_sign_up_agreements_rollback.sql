-- Rollback for: 0062_sign_up_agreements
--
-- What people agreed to, and when, is deleted. Save public.agreements first.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

drop trigger record_sign_up_agreements on auth.users;
drop function public.record_sign_up_agreements();
drop function public.agree(jsonb);
drop function public.valid_agreements(jsonb);
drop table public.agreements;
drop table public.required_agreements;

commit;
