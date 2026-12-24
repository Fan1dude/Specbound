-- One JSON object that describes what a backup has to bring back: a digest of every table's rows, and one of each
-- table, function, policy, trigger, grant and so on. Run on the source and on a restored copy, the two must be equal.
--   :platform   schemas that Supabase itself creates and keeps up to date
--   :skipped    tables whose rows are deliberately left out of the backup
set local statement_timeout = 0; -- A hosted project ends a statement after two minutes, and a large table can take longer.
set local timezone = 'UTC'; set local datestyle = 'ISO'; set local intervalstyle = 'postgres';
set local extra_float_digits = 1; set local bytea_output = 'hex'; set local search_path = '';

-- First the rows, table by table: one that cannot be read, for example because part of it is damaged, must not hide the others.
set local backup.platform = :'platform'; set local backup.skipped = :'skipped';
do $$
declare
    v_table text;
    v_digest text;
    v_digests jsonb := '{}';
begin
    for v_table in
        select format('%I.%I', n.nspname, c.relname)
        from pg_class as c join pg_namespace as n on n.oid = c.relnamespace
        where c.relkind = 'r'
          and (n.nspname in ('auth', 'storage') or n.nspname !~ '^(pg_|_?timescaledb_)' and n.nspname <> all (current_setting('backup.platform')::name[]))
          and not exists (select 1 from pg_depend as d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
          and format('%I.%I', n.nspname, c.relname) <> all (current_setting('backup.skipped')::text[])
    loop
        begin
            execute format('select count(*) || '':'' || coalesce(sum(hashtextextended(x::text, 0)), 0) from %s as x',
                -- An uploaded file gets a new version and new times in its metadata, so only what has to come back is compared.
                case v_table when 'storage.objects' then '(select id, bucket_id, name, owner, owner_id, created_at, updated_at, user_metadata,
                    metadata->>''size'', metadata->>''mimetype'', metadata->>''contentEncoding'', metadata->>''cacheControl'' from storage.objects)' else v_table end) into v_digest;
        exception when others then
            v_digest := 'unreadable, ' || sqlstate;
        end;
        v_digests := v_digests || jsonb_build_object(v_table, v_digest);
    end loop;
    perform set_config('backup.digests', v_digests::text, true);
end $$;

with app as (
    select oid, nspname from pg_namespace where nspname !~ '^(pg_|_?timescaledb_)' and nspname <> all (:'platform'::name[])
), rel as (
    select c.*, n.nspname, format('%I.%I', n.nspname, c.relname) as name, n.oid in (select oid from app) as is_app
    from pg_class as c join pg_namespace as n on n.oid = c.relnamespace
    where (n.oid in (select oid from app) or n.nspname in ('auth', 'storage'))
      and not exists (select 1 from pg_depend as d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
), func as (
    select p.*, p.oid::regprocedure::text as name from pg_proc as p
    where p.pronamespace in (select oid from app)
      and not exists (select 1 from pg_depend as d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
), facts(kind, name, fact) as (
    select 'rows', key, value from jsonb_each_text(current_setting('backup.digests')::jsonb)
    union all
    select 'relation', name, concat_ws(' ', relkind, relowner::regrole, relpersistence, relrowsecurity, relforcerowsecurity,
        relispartition, relreplident, reloptions, case when relkind in ('v', 'm') then pg_get_viewdef(oid) end)
    from rel where is_app and relkind in ('r', 'p', 'v', 'm', 'S', 'f', 'c')
    union all
    select 'row security', name, relrowsecurity || ' ' || relforcerowsecurity from rel where not is_app and relkind = 'r'
    union all
    select 'columns', r.name, string_agg(concat_ws(' ', a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity,
        a.attgenerated, a.attstorage, a.attcompression, a.attcollation::regcollation, pg_get_expr(d.adbin, d.adrelid), a.attacl,
        (select string_agg(o, ',' order by o) from unnest(a.attoptions) as o where o not like 'pg_attver=%')), ', ' order by a.attnum)
    from rel as r join pg_attribute as a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef as d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where r.is_app and r.relkind in ('r', 'p', 'v', 'm', 'f', 'c') group by r.name
    union all
    select 'constraint', r.name || ' ' || c.conname, pg_get_constraintdef(c.oid) || ' ' || c.convalidated
    from pg_constraint as c join rel as r on r.oid = c.conrelid where r.is_app
    union all
    select 'index', r.name || ' ' || i.indexrelid::regclass, pg_get_indexdef(i.indexrelid) || ' ' || i.indisvalid
    from pg_index as i join rel as r on r.oid = i.indrelid where r.is_app
    union all
    select 'rule', r.name || ' ' || w.rulename, concat_ws(' ', w.ev_enabled, pg_get_ruledef(w.oid))
    from pg_rewrite as w join rel as r on r.oid = w.ev_class where r.is_app and w.rulename <> '_RETURN'
    union all
    select 'comment', pg_describe_object(classoid, objoid, objsubid), description from pg_description
    where (classoid = 'pg_class'::regclass and objoid in (select oid from rel where is_app)) or (classoid = 'pg_proc'::regclass and objoid in (select oid from func))
    union all
    select 'sequence', format('%I.%I', schemaname, sequencename), concat_ws(' ', data_type, start_value, increment_by, max_value, cycle, last_value)
    from pg_sequences where schemaname in (select nspname from app)
    union all
    select 'function', name, concat_ws(' ', proowner::regrole, case prokind when 'a' then 'aggregate' else pg_get_functiondef(oid) end) from func
    union all
    select 'trigger', r.name || ' ' || t.tgname, concat_ws(' ', t.tgenabled, pg_get_triggerdef(t.oid))
    from pg_trigger as t join rel as r on r.oid = t.tgrelid join pg_proc as p on p.oid = t.tgfoid
    where not t.tgisinternal and (r.is_app or p.pronamespace in (select oid from app))
    union all
    select 'policy', format('%I.%I %s', schemaname, tablename, policyname), concat_ws(' ', permissive, roles, cmd, 'using', qual, 'check', with_check)
    from pg_policies where schemaname in (select nspname from app) or schemaname in ('auth', 'storage')
    union all
    select 'type', format('%I.%I', n.nspname, t.typname), concat_ws(' ', t.typtype, format_type(t.typbasetype, t.typtypmod), t.typnotnull, t.typdefault,
        (select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum as e where e.enumtypid = t.oid))
    from pg_type as t join app as n on n.oid = t.typnamespace where t.typtype in ('d', 'e', 'r')
    union all
    select 'schema', nspname, nspowner::regrole::text from pg_namespace where oid in (select oid from app)
    union all
    select 'extension', extname, '' from pg_extension
    union all
    select 'grant', object, string_agg(privilege, ', ' order by privilege collate "C") from (
        select what || ' ' || name as object, concat(case grantee when 0 then 'public' else grantee::regrole::text end, ' ', privilege_type,
            case when is_grantable then ' with grant option' end) as privilege
        from (
            select 'schema' as what, nspname::text as name, coalesce(nspacl, acldefault('n', nspowner)) as acl from pg_namespace where oid in (select oid from app)
            union all
            select 'relation', name, coalesce(relacl, acldefault(case relkind when 'S' then 's' else 'r' end::"char", relowner)) from rel where is_app and relkind in ('r', 'p', 'v', 'm', 'S', 'f')
            union all
            select 'function', name, coalesce(proacl, acldefault('f', proowner)) from func
            union all
            select 'type', format('%I.%I', a.nspname, typname), coalesce(typacl, acldefault('T', typowner)) from pg_type join app as a on a.oid = typnamespace where typtype in ('d', 'e', 'r')
            union all
            select concat('new objects of type ', defaclobjtype, ' in'), case defaclnamespace when 0 then 'any schema' else defaclnamespace::regnamespace::text end, defaclacl
            from pg_default_acl where defaclrole = 'postgres'::regrole and (defaclnamespace = 0 or defaclnamespace in (select oid from app))
        ) as object, aclexplode(acl)
    ) as privileges group by object
    -- Not in a backup, because these belong to what Supabase manages. A restore names the ones that differ.
    union all
    select 'by hand: published table', pubname || ' ' || schemaname || '.' || tablename, coalesce(rowfilter, '') from pg_publication_tables
    union all
    select 'by hand: event trigger', evtname, concat_ws(' ', evtenabled, evtevent, evttags, evtfoid::regprocedure) from pg_event_trigger where evtowner = 'postgres'::regrole
    union all
    select 'by hand: setting of role', s.setrole::regrole || ' ' || split_part(v, '=', 1), v from pg_db_role_setting as s cross join unnest(s.setconfig) as v
    where s.setrole <> 0 and s.setrole::regrole::text !~ '^"?(supabase_|cli_login_|pgbouncer)'
    union all
    select 'by hand: policy', format('%I.%I %s', p.schemaname, p.tablename, p.policyname), concat_ws(' ', p.permissive, p.roles, p.cmd, 'using', p.qual, 'check', p.with_check)
    from pg_policies as p where p.schemaname = any (:'platform'::name[]) and p.schemaname not in ('auth', 'storage', 'cron')
)
select jsonb_object_agg(kind || ' ' || name, case kind when 'rows' then fact else md5(coalesce(fact, '')) end) from facts;
