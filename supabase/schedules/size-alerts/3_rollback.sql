-- Stops the size alerts. The other jobs are not touched.
begin;
do $$
begin
    if to_regclass('cron.job') is not null then
        perform cron.unschedule(jobid) from cron.job where jobname = 'size-alert';
    end if;
end $$;
drop function if exists private.alert_on_size();
drop function if exists private.size_health();
commit;
