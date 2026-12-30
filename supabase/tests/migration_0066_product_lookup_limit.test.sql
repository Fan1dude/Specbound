-- Migration 0066 test —
-- supabase/tests/migration_0066_product_lookup_limit.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises. Who may call the function is in
-- access_matrix.test.sql.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0066';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000066' || lpad(n::text, 2, '0'))::uuid;
$$;

create function pg_temp.look(p_user integer) returns boolean language plpgsql as $$
declare
    v_allowed boolean;
begin
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(p_user), 'role', 'authenticated')::text, true);
    set local role authenticated;
    v_allowed := public.count_product_lookup();
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v_allowed;
end;
$$;

insert into auth.users (id, email)
select pg_temp.uid(n), 'm0066-' || n || '@example.test' from generate_series(1, 2) n;

do $$
declare
    v_row public.write_counts;
begin
    perform pg_temp.ok('a hundred lookups in an hour are fine',
        (select bool_and(pg_temp.look(1)) from generate_series(1, 100)));
    perform pg_temp.ok('the next one is not', not pg_temp.look(1));
    perform pg_temp.ok('somebody else is not affected', pg_temp.look(2));
    select * into v_row from public.write_counts where user_id = pg_temp.uid(1);
    perform pg_temp.ok('all of it is one row', v_row.kind = 'product_lookup' and v_row.writes = 101, v_row::text);

    update public.write_counts set since = now() - interval '61 minutes' where user_id = pg_temp.uid(1);
    perform pg_temp.ok('an hour later it works again', pg_temp.look(1));
    select * into v_row from public.write_counts where user_id = pg_temp.uid(1);
    perform pg_temp.ok('and counts from the start', v_row.writes = 1 and v_row.since = now(), v_row::text);
end;
$$;

rollback;
