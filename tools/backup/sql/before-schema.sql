-- A new project grants its API roles access to everything created in "public". The dump lists only the privileges
-- that exist, not the ones that are missing, so without this a restore would open up tables and functions that
-- Specbound has closed. The project's own default privileges are restored at the end.
do $$
declare
    d record;
begin
    for d in
        select a.grantee, n.nspname,
               case p.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' when 'T' then 'types' end as kind
        from pg_default_acl as p join pg_namespace as n on n.oid = p.defaclnamespace cross join aclexplode(p.defaclacl) as a
        where p.defaclrole = 'postgres'::regrole and n.nspname = 'public'
        group by 1, 2, 3
    loop
        execute format('alter default privileges for role postgres in schema %I revoke all on %s from %s', d.nspname, d.kind,
            case d.grantee when 0 then 'public' else d.grantee::regrole::text end);
    end loop;
end $$;
