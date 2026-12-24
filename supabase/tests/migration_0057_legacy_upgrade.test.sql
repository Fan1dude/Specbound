-- Migration 0057 upgrade test: the view history that accounts deleted before
-- it had left behind. NOT part of the main test loop:
--   1. npx supabase db reset --local --no-seed --version 0056
--   2. load fixtures/pre_0057_view_history_fixture.sql
--   3. npx supabase migration up --local
--   4. run this file
do $$
declare
    v_left text[];
begin
    select array_agg(viewer_key order by viewer_key) into v_left from public.build_view_cooldowns;
    if v_left is distinct from array[
        'anon:00000000-0000-0000-0000-000000005703',
        'user:00000000-0000-0000-0000-000000005701',
        'user:00000000-0000-0000-0000-000000005702',
        'user:00000000-0000-0000-0000-000000005704'
    ] then
        raise exception 'FAIL: left after the upgrade: %', v_left using errcode = 'M0057';
    end if;
    raise notice 'PASS: only the history of deleted accounts without a hold is gone';
end $$;
