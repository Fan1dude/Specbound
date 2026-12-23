-- Rollback for: 0061_build_logs
--
-- Roll the website back first: it calls these functions.
--
-- The answers to "why", "what did you learn" and "what is next" are deleted.
-- Read them out first. What changed and what happened stay.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

drop function public.publish_draft_with_log(uuid, text, text, text, text, text);
drop function public.edit_build_log(uuid, text, text, text, text, text);

alter table public.build_revisions
    drop column reason,
    drop column learned,
    drop column next_step;

commit;
