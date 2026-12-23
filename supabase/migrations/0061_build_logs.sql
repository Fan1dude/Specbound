-- Migration: 0061_build_logs
-- Status: see migrations.md.
--
-- A Build Log answers: what changed, why, what happened, what was learned and
-- what is next (docs/VISION.md, docs/TERMINOLOGY.md). Until now it had room for
-- the first and the third, and the website never asked for either.
--
-- 1. Room for the other three.
-- 2. The builder can write the text of a log, now and later. Everything else in
--    a published version stays as it is: publish_draft() is not changed.
-- 3. Publishing and writing the log happen together or not at all.
--
-- Rollback: 0061_build_logs_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- 1. What changed is `title` and what happened is `description`, as before.
alter table public.build_revisions
    add column reason text check (char_length(reason) <= 2000),
    add column learned text check (char_length(learned) <= 2000),
    add column next_step text check (char_length(next_step) <= 2000);

-- 2. Whoever may not write this log gets the same answer as for one that does
-- not exist.
create function public.edit_build_log(
    p_revision_id uuid,
    p_title text,
    p_description text default null,
    p_reason text default null,
    p_learned text default null,
    p_next_step text default null
)
returns public.build_revisions
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_blank constant text := E' \t\r\n';
    v_revision public.build_revisions;
begin
    if btrim(coalesce(p_title, ''), v_blank) = '' then
        raise exception 'Say in a few words what changed.' using errcode = 'check_violation';
    end if;

    if char_length(p_title) > 120
        or greatest(char_length(p_description), char_length(p_reason), char_length(p_learned), char_length(p_next_step)) > 2000 then
        raise exception 'This is too long to save. Please shorten it.' using errcode = 'PT413';
    end if;

    update public.build_revisions as r
    set title = btrim(p_title, v_blank),
        description = btrim(coalesce(p_description, ''), v_blank),
        reason = nullif(btrim(p_reason, v_blank), ''),
        learned = nullif(btrim(p_learned, v_blank), ''),
        next_step = nullif(btrim(p_next_step, v_blank), '')
    from public.builds as b
    where r.id = p_revision_id and b.id = r.build_id and b.user_id = auth.uid()
    returning r.* into v_revision;

    if not found then
        raise exception 'Build Log not found.' using errcode = 'no_data_found';
    end if;

    return v_revision;
end;
$$;

-- 3. With the rights of whoever calls it: both functions check for themselves.
create function public.publish_draft_with_log(
    p_draft_id uuid,
    p_title text default null,
    p_description text default null,
    p_reason text default null,
    p_learned text default null,
    p_next_step text default null
)
returns public.builds
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_build public.builds;
    v_revision public.build_revisions;
begin
    select * into v_build from public.publish_draft(p_draft_id);

    -- The version from this transaction, also if another one was published at
    -- the same time.
    select * into strict v_revision
    from public.build_revisions as r
    where r.build_id = v_build.id and r.created_at = now();

    -- Without a title, the one from publish_draft() stays.
    perform public.edit_build_log(
        v_revision.id,
        coalesce(nullif(btrim(p_title, E' \t\r\n'), ''), v_revision.title),
        p_description, p_reason, p_learned, p_next_step
    );

    return v_build;
end;
$$;

revoke all on function
    public.edit_build_log(uuid, text, text, text, text, text),
    public.publish_draft_with_log(uuid, text, text, text, text, text)
    from public, anon;
grant execute on function
    public.edit_build_log(uuid, text, text, text, text, text),
    public.publish_draft_with_log(uuid, text, text, text, text, text)
    to authenticated;

commit;
