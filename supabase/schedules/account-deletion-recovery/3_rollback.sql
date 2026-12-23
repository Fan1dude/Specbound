-- Stops the schedule. Leaves the extensions, the Vault secret and the
-- private schema alone, since other features may come to use them. A request
-- already queued still goes out; recovery is safe to run at any time.
begin;
do $$
begin
    if to_regclass('cron.job') is not null then
        perform cron.unschedule(jobid) from cron.job
        where jobname in ('account-deletion-recovery', 'account-deletion-health', 'account-deletion-history');
    end if;
end $$;
drop function if exists private.invoke_account_deletion_recovery();
drop function if exists private.check_account_deletion_health();
drop function if exists private.trim_account_deletion_cron_history();
commit;
