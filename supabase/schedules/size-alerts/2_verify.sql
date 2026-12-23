-- Read-only. Every "ok" must be true.
select 'one daily job, active' as what,
    (select count(*) = 1 from cron.job where jobname = 'size-alert' and schedule = '42 13 * * *'
        and command = 'select private.alert_on_size()' and active) as ok
union all select 'no app role can run the functions',
    not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) as r
        where has_function_privilege(r, 'private.size_health()', 'execute')
           or has_function_privilege(r, 'private.alert_on_size()', 'execute'));
