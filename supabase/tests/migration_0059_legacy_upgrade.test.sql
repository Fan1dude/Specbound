-- Migration 0059 upgrade test: a profile without an account that has the same
-- name as somebody's. NOT part of the main test loop:
--   1. npx supabase db reset --local --no-seed --version 0058
--   2. load fixtures/pre_0059_ownerless_profile_fixture.sql
--   3. npx supabase migration up --local
--   4. run this file
do $$
declare
    v_names text[];
begin
    select array_agg(username order by id) into v_names from public.profiles;
    if v_names is distinct from array['Taken_Name', 'somebody', 'builder_000000005903', 'x'] then
        raise exception 'FAIL: names after the upgrade: %', v_names using errcode = 'M0059';
    end if;
    raise notice 'PASS: only the duplicate without an account got another name';
end $$;
