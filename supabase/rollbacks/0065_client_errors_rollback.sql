-- Rollback for: 0065_client_errors
--
-- The website can stay: a report that fails is dropped without a word.
--
-- The errors reported so far are deleted.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

drop function public.report_client_error(text, text, text, text);
drop table public.client_errors;

commit;
