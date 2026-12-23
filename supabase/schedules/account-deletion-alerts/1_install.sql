-- PROPOSED, NOT APPLIED. Not a migration: no push or reset can run it. Run it
-- by hand, as its own approved step (README.md). Every hour, if an account
-- deletion needs a person, asks account-deletion-alert to send an email.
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

-- One row for each UTC day on which an alert was requested.
create table if not exists private.account_deletion_alerts (
    alert_day date primary key,
    attempts integer not null default 1 check (attempts between 1 and 3),
    requested_at timestamptz not null default now(),
    request_id bigint,
    accepted boolean not null default false
);
alter table private.account_deletion_alerts enable row level security;
revoke all on private.account_deletion_alerts from public, anon, authenticated, service_role;

-- Called with no argument, sends the harmless test message.
create or replace function private.request_account_deletion_alert(p_body jsonb default '{"test": true}')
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
        body := p_body,
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-recovery-secret', v_secret
        ),
        timeout_milliseconds := 60000
    ) into v_request_id;
    return v_request_id;
end;
$$;

-- Returns null if there was nothing to send. Otherwise asks for one email. If
-- Microsoft's acceptance does not come back within five minutes, a later run
-- asks again, at most three times a UTC day. So a lost or late answer can mean
-- a duplicate email.
create or replace function private.alert_on_account_deletion_health()
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_today date := (now() at time zone 'utc')::date;
    v_health record;
    v_request_id bigint;
begin
    -- The answer arrives after the run that asked, so this records the last
    -- one's. Its time is checked because request ids start again after a crash.
    update private.account_deletion_alerts as a
        set accepted = true
    from net._http_response as r
    where not a.accepted
      and r.id = a.request_id
      and r.created between a.requested_at and a.requested_at + interval '5 minutes'
      and r.status_code = 200
      and r.content = '{"sent":true}';

    select * into v_health from public.account_deletion_health();
    if v_health.needs_attention is not true then
        return null;
    end if;

    -- An hour later, a request still in the queue means that pg_net has
    -- stopped. Another would only pile up, so fail: cron's history shows it.
    if exists (
        select 1 from net.http_request_queue as q
        join private.account_deletion_alerts as a on a.request_id = q.id
    ) then
        raise exception 'The last alert request is still waiting: pg_net may have stopped.';
    end if;

    -- One statement, so that two runs at once cannot both go ahead.
    insert into private.account_deletion_alerts as a (alert_day) values (v_today)
    on conflict (alert_day) do update
        set attempts = a.attempts + 1, requested_at = now()
        where not a.accepted
          and a.attempts < 3
          and a.requested_at < now() - interval '50 minutes';
    if not found then
        return null;
    end if;

    v_request_id := private.request_account_deletion_alert(jsonb_build_object(
        'failed', v_health.failed,
        'review_required', v_health.review_required,
        'overdue', v_health.overdue
    ));
    update private.account_deletion_alerts set request_id = v_request_id where alert_day = v_today;
    delete from private.account_deletion_alerts where alert_day < v_today - 90;
    return v_request_id;
end;
$$;

revoke all on function
    private.request_account_deletion_alert(jsonb),
    private.alert_on_account_deletion_health()
from public, anon, authenticated, service_role;

select cron.schedule('account-deletion-alert', '12 * * * *', 'select private.alert_on_account_deletion_health()');

commit;
