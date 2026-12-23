-- Installed in production on 2026-12-23 (UTC). Not a migration: it sits outside
-- supabase/migrations so that no push or reset can run it. Run it by hand, as
-- its own approved step, after both functions are deployed and checked
-- (docs/DEPLOYMENT.md §8.2). Schedules account-deletion-recovery every 15 minutes
-- on the production project, xpxjqyraizntbtijzoyp, and nowhere else: the
-- address is fixed below, so no Vault value can send the secret elsewhere.
--
-- Prerequisites (the script stops, changing nothing, if one is missing):
--   * migrations through 0054, the private-file fix (0055) and the build
--     ownership fix (0056)
--   * no draft or build using another account's file (checked below)
--   * Vault secret 'account_deletion_recovery_secret', equal to the Edge
--     Function secret ACCOUNT_DELETION_RECOVERY_SECRET. Create it as
--     docs/DEPLOYMENT.md §8.2 describes, so the value stays out of the logs.
-- Contains no secret values. Safe to re-run: the jobs are upserted by name.

begin;

do $$
begin
    if to_regprocedure('public.account_deletion_work_due()') is null then
        raise exception 'Apply migrations through 0054 first.';
    end if;
    if not exists (select 1 from pg_trigger
                   where tgrelid = 'public.project_media'::regclass and tgname = 'enforce_media_file_ownership') then
        raise exception 'Apply the private-file fix (0055) first: without it, one user can hold up another''s deletion.';
    end if;
    if not exists (select 1 from pg_trigger
                   where tgrelid = 'public.project_drafts'::regclass and tgname = 'enforce_draft_build_ownership') then
        raise exception 'Apply the build ownership fix (0056) first.';
    end if;
    -- One left from before 0055 would send its owner's deletion to review.
    if exists (
        select 1 from (
            select pm.storage_path, d.user_id from public.project_media pm
            join public.project_drafts d on d.id = pm.draft_id
            union all
            select rm.storage_path, b.user_id from public.revision_media rm
            join public.build_revisions br on br.id = rm.revision_id
            join public.builds b on b.id = br.build_id
        ) as used
        join storage.objects as so on so.bucket_id = 'project-images' and so.name = used.storage_path
        where so.owner_id is not null and so.owner_id <> used.user_id::text
    ) then
        raise exception 'A draft or build uses another account''s file. Resolve that first.';
    end if;
    if (select count(*) from vault.decrypted_secrets
        where name = 'account_deletion_recovery_secret' and length(decrypted_secret) >= 32) <> 1 then
        raise exception 'The Vault secret must exist, once, and be valid before scheduling.';
    end if;
end $$;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- An existing schema keeps its grants; the functions are closed off below.
create schema if not exists private;

-- Called only by the cron job, which runs as the function's owner. The
-- secret is read from Vault at run time, so it never appears in
-- cron.job, cron.job_run_details or this function's source.
create or replace function private.invoke_account_deletion_recovery()
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_secret text;
    v_request_id bigint;
begin
    -- Send nothing (so never queue the secret) unless a job is due.
    if not public.account_deletion_work_due() then
        return null;
    end if;

    select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'account_deletion_recovery_secret';

    -- Fails loudly in cron.job_run_details, without echoing the value.
    if v_secret is null or length(v_secret) < 32 then
        raise exception 'account_deletion_recovery_secret is missing or invalid';
    end if;

    select net.http_post(
        url := 'https://xpxjqyraizntbtijzoyp.supabase.co/functions/v1/account-deletion-recovery',
        body := '{}'::jsonb,
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-recovery-secret', v_secret
        ),
        timeout_milliseconds := 60000
    ) into v_request_id;

    return v_request_id;
end;
$$;

-- Fails, and so shows as a failed run in cron.job_run_details, while a
-- deletion needs a person.
create or replace function private.check_account_deletion_health()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_health record;
begin
    select * into v_health from public.account_deletion_health();
    if v_health.needs_attention then
        raise exception 'ACCOUNT_DELETION_ALERT failed=% review_required=% overdue=%',
            v_health.failed, v_health.review_required, v_health.overdue;
    end if;
end;
$$;

-- pg_cron never trims its own history.
create or replace function private.trim_account_deletion_cron_history()
returns void
language sql
security invoker
set search_path = ''
as $$
    delete from cron.job_run_details as d
    using cron.job as j
    where j.jobid = d.jobid
      and j.jobname like 'account-deletion-%'
      and d.end_time < now() - interval '14 days';
$$;

revoke all on function
    private.invoke_account_deletion_recovery(),
    private.check_account_deletion_health(),
    private.trim_account_deletion_cron_history()
from public, anon, authenticated, service_role;

select cron.schedule('account-deletion-recovery', '*/15 * * * *', 'select private.invoke_account_deletion_recovery()');
select cron.schedule('account-deletion-health', '7 * * * *', 'select private.check_account_deletion_health()');
select cron.schedule('account-deletion-history', '23 4 * * *', 'select private.trim_account_deletion_cron_history()');

commit;
