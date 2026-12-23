-- Migration: 0065_client_errors
-- Status: see migrations.md.
--
-- When a page breaks for somebody, nobody else hears about it
-- (docs/OPERATIONS.md §7). The website now reports the error here.
--
-- 1. One row for each error and page. It says how often it happened, and nothing
--    about who it happened to, except whether anybody signed in was among them.
-- 2. Everybody can report, so the function sets the limits: how long a report
--    is, how many new ones there are in a day, and how long they stay. What the
--    website sends is plain ASCII. Anything else becomes a "?", so that every
--    character is one byte and the table stays under about 50 MB, counting
--    the room that Postgres keeps after changing a row.
--
-- Rollback: 0065_client_errors_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- 1. Without a policy and without rights: only the owner of the project reads
-- it, in the Supabase dashboard.
create table public.client_errors (
    id uuid primary key default gen_random_uuid(),
    first_seen timestamptz not null default now(),
    last_seen timestamptz not null default now(),
    times integer not null default 1,
    signed_in boolean not null,
    page text not null,
    message text not null,
    stack text not null,
    user_agent text not null,
    unique (page, message)
);

create index client_errors_first_seen_idx on public.client_errors (first_seen);

alter table public.client_errors enable row level security;
revoke all on public.client_errors from public, anon, authenticated;

-- As on every table, see 0054.
create trigger account_deletion_guard
    before insert or update on public.client_errors
    for each row execute function public.guard_writes_during_account_deletion();

-- 2.
create function public.report_client_error(p_page text, p_message text, p_stack text default '', p_user_agent text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_page constant text := regexp_replace(left(coalesce(p_page, ''), 200), '[^ -~]', '?', 'g');
    v_message constant text := regexp_replace(left(coalesce(p_message, ''), 300), '[^ -~]', '?', 'g');
begin
    -- One report at a time. Another one that arrives right now is dropped, so
    -- that a flood of them never makes the database wait.
    if v_message = '' or not pg_try_advisory_xact_lock(hashtextextended('report_client_error', 0)) then
        return;
    end if;

    -- By when it was first seen: repeating an old one must not keep it for ever.
    delete from public.client_errors where first_seen < now() - interval '30 days';

    update public.client_errors
    set times = least(times, 2147483646) + 1,
        last_seen = now(),
        signed_in = signed_in or auth.uid() is not null
    where page = v_page and message = v_message;

    if found then
        return;
    end if;

    -- Nobody reads more in a day.
    if (select count(*) from public.client_errors where first_seen > now() - interval '1 day') >= 200 then
        return;
    end if;

    insert into public.client_errors (signed_in, page, message, stack, user_agent)
    values (auth.uid() is not null, v_page, v_message,
        regexp_replace(left(coalesce(p_stack, ''), 2000), '[^ -~\n]', '?', 'g'),
        regexp_replace(left(coalesce(p_user_agent, ''), 300), '[^ -~]', '?', 'g'));
end;
$$;

revoke all on function public.report_client_error(text, text, text, text) from public;
grant execute on function public.report_client_error(text, text, text, text) to anon, authenticated;

commit;
