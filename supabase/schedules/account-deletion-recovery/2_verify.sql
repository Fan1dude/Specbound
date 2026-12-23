-- Read-only. Prints no secret values.
select jobname, schedule, command, username, active from cron.job where jobname like 'account-deletion-%' order by jobname;
select position('https://xpxjqyraizntbtijzoyp.supabase.co/functions/v1/account-deletion-recovery'
    in pg_get_functiondef('private.invoke_account_deletion_recovery()'::regprocedure)) > 0 as address_is_production;
select r as role,
       has_function_privilege(r, 'private.invoke_account_deletion_recovery()', 'execute') as can_execute,
       has_schema_privilege(r, 'private', 'usage') as private_usage,
       has_table_privilege(r, 'vault.decrypted_secrets', 'select') as can_read_vault
from unnest(array['anon', 'authenticated', 'service_role']) r;
select j.jobname, d.status, d.return_message, d.start_time
from cron.job_run_details d join cron.job j using (jobid)
where j.jobname like 'account-deletion-%' order by d.start_time desc limit 5;
select id, status_code, timed_out, created from net._http_response order by created desc limit 5;
select * from public.account_deletion_health();
