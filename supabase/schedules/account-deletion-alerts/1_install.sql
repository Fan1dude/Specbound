-- PROPOSED, NOT APPLIED. Not a migration: no push or reset can run it. Run it
-- by hand, as its own approved step, after the test message has arrived
-- (README.md). Hourly, asks account-deletion-alert to send an email if a
-- deletion needs a person, at most once per UTC day.
--
-- Production project only: the address is fixed below. Adds one table, two
-- functions and one job, and leaves the three existing jobs alone. Contains
-- no secret values. Safe to re-run.

begin;

do $$
begin
    if to_regprocedure('private.check_account_deletion_health()') is null then
        raise exception 'Install supabase/schedules/account-deletion-recovery first.';
    end if;
    if (select count(*) from vault.decrypted_secrets
        where name = 'account_deletion_recovery_secret' and length(decrypted_secret) >= 32) <> 1 then
        raise exception 'The Vault secret account_deletion_recovery_secret must exist, once, and be valid.';
    end if;
end $$;

-- One row per day on which an alert was requested. The primary key is what
-- limits alerts to one a day, even if two runs overlap.
create table if not exists private.account_deletion_alerts (
    sent_on date primary key
);
alter table private.account_deletion_alerts enable row level security;
revoke all on private.account_deletion_alerts from public, anon, authenticated, service_role;

-- p_test sends the harmless test message, whatever the health and the limit.
create or replace function private.request_account_deletion_alert(p_test boolean)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_secret text;
    v_request_id bigint;
begin
    select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'account_deletion_recovery_secret';
    if v_secret is null or length(v_secret) < 32 then
        raise exception 'account_deletion_recovery_secret is missing or invalid';
    end if;

    select net.http_post(
        url := 'https://xpxjqyraizntbtijzoyp.supabase.co/functions/v1/account-deletion-alert',
        body := jsonb_build_object('test', p_test),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-recovery-secret', v_secret
        ),
        timeout_milliseconds := 60000
    ) into v_request_id;
    return v_request_id;
end;
$$;

-- Returns null, and sends nothing, if all is well or today's alert has gone.
create or replace function private.alert_on_account_deletion_health()
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_today date := (now() at time zone 'utc')::date;
begin
    if not (select needs_attention from public.account_deletion_health()) then
        return null;
    end if;

    insert into private.account_deletion_alerts (sent_on) values (v_today) on conflict do nothing;
    if not found then
        return null;
    end if;
    delete from private.account_deletion_alerts where sent_on < v_today - 90;

    return private.request_account_deletion_alert(false);
end;
$$;

revoke all on function
    private.request_account_deletion_alert(boolean),
    private.alert_on_account_deletion_health()
from public, anon, authenticated, service_role;

select cron.schedule('account-deletion-alert', '12 * * * *', 'select private.alert_on_account_deletion_health()');

commit;
