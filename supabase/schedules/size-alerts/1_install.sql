-- PROPOSED, NOT APPLIED. Not a migration: no push or reset can run it. Run it
-- by hand, as its own approved step (README.md). Once a day, if the database or
-- the stored files take up 80 % of what the Free plan includes, asks
-- account-deletion-alert to send an email.
--
-- Adds two functions and one job, and leaves the other jobs alone. Safe to re-run.

begin;

do $$
begin
    if to_regprocedure('private.request_account_deletion_alert(jsonb)') is null then
        raise exception 'Install supabase/schedules/account-deletion-alerts first.';
    end if;
end $$;

-- In MB of a million bytes, rounded up. Change the limits with the plan: 500 MB
-- of database and 1 GB of files on 2026-12-23, https://supabase.com/pricing.
create or replace function private.size_health()
returns table (database_mb bigint, storage_mb bigint, needs_attention boolean)
language sql
stable
security invoker
set search_path = ''
as $$
    select d.mb, s.mb, d.mb >= 400 or s.mb >= 800
    from (select ceil(pg_database_size(current_database()) / 1e6)::bigint as mb) as d,
        (select ceil(coalesce(sum((o.metadata ->> 'size')::numeric), 0) / 1e6)::bigint as mb from storage.objects as o) as s;
$$;

-- Returns null if there was nothing to send. It does not check whether the
-- email went out: if one is lost, the next day's says the same.
create or replace function private.alert_on_size()
returns bigint
language sql
security invoker
set search_path = ''
as $$
    select private.request_account_deletion_alert(
        jsonb_build_object('database_mb', h.database_mb, 'storage_mb', h.storage_mb))
    from private.size_health() as h
    where h.needs_attention;
$$;

revoke all on function private.size_health(), private.alert_on_size() from public, anon, authenticated, service_role;

select cron.schedule('size-alert', '42 13 * * *', 'select private.alert_on_size()');

commit;
