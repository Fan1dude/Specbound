-- Read-only. Prints no secret values.
select jobname, schedule, command, username, active from cron.job where jobname like 'account-deletion-%' order by jobname;
select position('https://xpxjqyraizntbtijzoyp.supabase.co/functions/v1/account-deletion-alert'
    in pg_get_functiondef('private.request_account_deletion_alert(boolean)'::regprocedure)) > 0 as address_is_production;
select r as role,
       has_function_privilege(r, 'private.request_account_deletion_alert(boolean)', 'execute') as can_request,
       has_function_privilege(r, 'private.alert_on_account_deletion_health()', 'execute') as can_alert,
       has_table_privilege(r, 'private.account_deletion_alerts', 'select') as can_read_table
from unnest(array['anon', 'authenticated', 'service_role']) r;
select sent_on from private.account_deletion_alerts order by sent_on desc limit 5;
select id, status_code, timed_out, created from net._http_response order by created desc limit 5;
