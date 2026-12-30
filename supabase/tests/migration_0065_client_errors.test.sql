-- Migration 0065 test —
-- supabase/tests/migration_0065_client_errors.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises. Who may call the functions is in
-- access_matrix.test.sql.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0065';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

-- As a visitor, like most who report.
create function pg_temp.report(p_page text, p_message text, p_stack text default '', p_agent text default '')
returns void language plpgsql as $$
begin
    set local role anon;
    perform public.report_client_error(p_page, p_message, p_stack, p_agent);
    reset role;
end;
$$;

delete from public.client_errors;

do $$
declare
    v_row public.client_errors;
begin
    perform pg_temp.report('/a', 'Broken', 'at x', 'Browser');
    select * into v_row from public.client_errors;
    perform pg_temp.ok('an error is kept', (v_row.page, v_row.message, v_row.stack, v_row.user_agent, v_row.times, v_row.signed_in)
        = ('/a', 'Broken', 'at x', 'Browser', 1, false), v_row::text);

    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-000000006501", "role": "authenticated"}', true);
    set local role authenticated;
    perform public.report_client_error('/a', 'Broken');
    reset role;
    perform set_config('request.jwt.claims', '', true);
    select * into v_row from public.client_errors;
    perform pg_temp.ok('the same one again is counted', v_row.times = 2 and v_row.stack = 'at x');
    perform pg_temp.ok('with the note that somebody signed in was among them, and not who',
        v_row.signed_in and to_jsonb(v_row)::text not like '%6501%', v_row::text);

    perform pg_temp.report('/b', 'Broken');
    perform pg_temp.ok('on another page it is another one', (select count(*) = 2 from public.client_errors));

    perform pg_temp.report('/a', null);
    perform pg_temp.report(null, '');
    perform pg_temp.ok('one without a message is dropped', (select count(*) = 2 from public.client_errors));

    perform pg_temp.report(repeat('ä', 5000), repeat('😀', 5000), E'at x\n' || repeat('😀', 5000), repeat('x', 5000));
    perform pg_temp.report(repeat('ä', 5000), repeat('😀', 5000));
    select * into v_row from public.client_errors where page like '??%';
    perform pg_temp.ok('a long one is cut, to that many bytes, and found again', v_row.times = 2 and v_row.stack like E'at x\n??%'
        and (octet_length(v_row.page), octet_length(v_row.message), octet_length(v_row.stack), octet_length(v_row.user_agent)) = (200, 300, 2000, 300));

    update public.client_errors set first_seen = now() - interval '31 days' where page = '/a';
    update public.client_errors set first_seen = now() - interval '29 days' where page = '/b';
    perform pg_temp.report('/b', 'Broken');
    perform pg_temp.ok('after 30 days an error is deleted, with any other report',
        (select array_agg(page order by page) from public.client_errors where length(page) = 2) = '{/b}');
    update public.client_errors set first_seen = now() - interval '31 days' where page = '/b';
    perform pg_temp.report('/b', 'Broken');
    perform pg_temp.ok('also one that still happens: it starts again', (select times = 1 and first_seen = now() from public.client_errors where page = '/b'));
    update public.client_errors set first_seen = now() - interval '2 days' where page = '/b';

    perform pg_temp.report('/d', 'Error ' || n) from generate_series(1, 300) n;
    perform pg_temp.ok('no more than 200 new ones in a day',
        (select count(*) = 200 from public.client_errors where first_seen > now() - interval '1 day'));
    perform pg_temp.report('/b', 'Broken');
    perform pg_temp.ok('and a known one is still counted', (select times = 2 from public.client_errors where page = '/b'));
end;
$$;

rollback;
