-- Read-only. Prints no secret values. Every "ok" must be true.
select 'one hourly job, active' as what,
    (select count(*) = 1 from cron.job where jobname = 'account-deletion-alert' and schedule = '12 * * * *'
        and command = 'select private.alert_on_account_deletion_health()' and active) as ok
union all select 'the three jobs from before, still active',
    (select count(*) = 3 from cron.job where active
        and jobname in ('account-deletion-recovery', 'account-deletion-health', 'account-deletion-history'))
union all select 'requests go to the production function',
    position('https://xpxjqyraizntbtijzoyp.supabase.co/functions/v1/account-deletion-alert'
        in pg_get_functiondef('private.request_account_deletion_alert(jsonb)'::regprocedure)) > 0
union all select 'no app role can run the functions',
    not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) as r
        where has_function_privilege(r, 'private.request_account_deletion_alert(jsonb)', 'execute')
           or has_function_privilege(r, 'private.alert_on_account_deletion_health()', 'execute'))
union all select 'no app role can use the table',
    not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) as r
        where has_table_privilege(r, 'private.account_deletion_alerts', 'select,insert,update,delete'))
union all select 'row-level security is on',
    (select relrowsecurity from pg_class where oid = 'private.account_deletion_alerts'::regclass);
