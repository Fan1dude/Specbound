-- Stops the alerts. The recovery, health and history jobs are not touched.
begin;
do $$
begin
    if to_regclass('cron.job') is not null then
        perform cron.unschedule(jobid) from cron.job where jobname = 'account-deletion-alert';
    end if;
end $$;
drop function if exists private.alert_on_account_deletion_health();
drop function if exists private.request_account_deletion_alert(boolean);
drop table if exists private.account_deletion_alerts;
commit;
