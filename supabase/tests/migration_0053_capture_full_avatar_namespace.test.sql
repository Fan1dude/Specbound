-- Migration 0053 test —
-- supabase/tests/migration_0053_capture_full_avatar_namespace.test.sql
--
-- Dedicated regression coverage for the exact data-leak bug real local
-- browser/HTTP end-to-end testing found: self_delete_account(uuid)'s
-- avatar-path capture read only profiles.avatar_path (one path) even
-- though a real avatar upload creates four real Storage objects
-- (500/200/64/32px) — three of them were silently orphaned in Storage
-- on every self-deletion, while account_deletion_jobs still reported
-- storage_cleaned. See 0053's own migration header for the full root
-- cause.
--
-- Self-contained (seeds its own fixture, does not depend on any other
-- test file's data or ordering) — belongs in the main
-- `supabase/tests/*.test.sql` loop like every other non-legacy-upgrade
-- test.
--
-- STATUS: intended to run against the local disposable Supabase/Docker
-- stack only — NOT executed in the authoring session (no `supabase`
-- CLI, no reachable Docker daemon, no `psql` were available; see this
-- PR's own report for the exact environmental limitation). Depends on
-- migrations 0000-0053 already being applied.
--
-- Fail-closed: every assertion raises via `raise exception ... using
-- errcode = 'M0053'`.

begin;

create or replace function pg_temp.set_test_jwt(p_user_id uuid, p_amr jsonb)
returns void
language plpgsql
as $$
begin
    perform set_config('request.jwt.claim.sub', p_user_id::text, true);
    perform set_config(
        'request.jwt.claims',
        jsonb_build_object('sub', p_user_id, 'amr', p_amr)::text,
        true
    );
    set local role authenticated;
end;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
    ('00000000-0000-0000-0000-000000001901', 'm0053-user@example.invalid', '{"username": "m0053_user"}'::jsonb),
    ('00000000-0000-0000-0000-000000001902', 'm0053-other@example.invalid', '{"username": "m0053_other"}'::jsonb)
on conflict (id) do nothing;

-- The exact real-world scenario: four real avatar variants for the
-- account under test (u1), only the canonical 500px one ever recorded
-- on profiles.avatar_path (matching what a real uploadAvatar() call
-- does, js/services/imageService.js).
update public.profiles
    set avatar_path = 'avatars/00000000-0000-0000-0000-000000001901/500.jpg'
    where id = '00000000-0000-0000-0000-000000001901';

insert into storage.objects (bucket_id, name) values
    ('project-images', 'avatars/00000000-0000-0000-0000-000000001901/500.jpg'),
    ('project-images', 'avatars/00000000-0000-0000-0000-000000001901/200.jpg'),
    ('project-images', 'avatars/00000000-0000-0000-0000-000000001901/64.jpg'),
    ('project-images', 'avatars/00000000-0000-0000-0000-000000001901/32.jpg');

-- A second bucket, purely for test 4b's bucket-scoping decoy below --
-- created inside this same transaction, gone again once this file's
-- own closing `rollback;` runs, same as every other row this file
-- inserts.
insert into storage.buckets (id, name, public)
    values ('avatars-decoy-bucket', 'avatars-decoy-bucket', false)
    on conflict (id) do nothing;

-- Decoys — must survive every step below, proving capture never
-- crosses outside u1's own exact avatar namespace (requirement 6):
-- another user's avatar object, and an object in a different bucket
-- that happens to share u1's own uid in its path.
insert into storage.objects (bucket_id, name) values
    ('project-images', 'avatars/00000000-0000-0000-0000-000000001902/500.jpg'),
    ('avatars-decoy-bucket', 'avatars/00000000-0000-0000-0000-000000001901/500.jpg')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Test 1: the first call captures ALL FOUR real avatar objects — not
-- just the one profiles.avatar_path names — and none of the decoys.
-- ---------------------------------------------------------------------
do $$
declare
    v_token uuid;
    v_job_id uuid;
    v_paths text[];
    v_expected text[] := array[
        'avatars/00000000-0000-0000-0000-000000001901/32.jpg',
        'avatars/00000000-0000-0000-0000-000000001901/64.jpg',
        'avatars/00000000-0000-0000-0000-000000001901/200.jpg',
        'avatars/00000000-0000-0000-0000-000000001901/500.jpg'
    ];
begin
    perform pg_temp.set_test_jwt(
        '00000000-0000-0000-0000-000000001901',
        jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint))
    );
    select public.request_account_deletion_challenge() into v_token;

    select job_id, storage_paths into v_job_id, v_paths from public.self_delete_account(v_token);

    if v_job_id is null then
        raise exception 'FAIL (test 1a): no job_id returned from the first call' using errcode = 'M0053';
    end if;

    -- Order-independent comparison — the capture query has no
    -- guaranteed ordering, only a guaranteed SET of paths.
    if (select array_agg(x order by x) from unnest(v_paths) as x) is distinct from (select array_agg(x order by x) from unnest(v_expected) as x) then
        raise exception 'FAIL (test 1b): expected all 4 real avatar variants, got % -- this is exactly the bug 0053 fixes (only the canonical path was captured before)', v_paths using errcode = 'M0053';
    end if;
    raise notice 'PASS (test 1): the first call captures all 4 real avatar variants, not just profiles.avatar_path''s one canonical path (%)', v_paths;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- Test 2: account_deletion_jobs.storage_paths in the database matches
-- what was returned -- the durable record, not just the RPC's own
-- return value, carries the complete work list (requirement 3).
-- ---------------------------------------------------------------------
do $$
declare
    v_paths text[];
    v_count integer;
begin
    select storage_paths into v_paths
    from public.account_deletion_jobs
    where former_user_id = '00000000-0000-0000-0000-000000001901';

    select count(*) into v_count from unnest(v_paths);
    if v_count <> 4 then
        raise exception 'FAIL (test 2): expected 4 paths stored on the job row, got %: %', v_count, v_paths using errcode = 'M0053';
    end if;
    raise notice 'PASS (test 2): all 4 paths are durably stored on account_deletion_jobs.storage_paths';
end $$;

-- ---------------------------------------------------------------------
-- Test 3: retry preserves all 4 paths unchanged (requirement 5) -- the
-- existing-job branch is unmodified by 0053 and must still behave
-- exactly as 0052 already fixed it to.
-- ---------------------------------------------------------------------
do $$
declare
    v_token uuid;
    v_job_id uuid;
    v_job_id_first uuid;
    v_paths text[];
    v_expected text[] := array[
        'avatars/00000000-0000-0000-0000-000000001901/32.jpg',
        'avatars/00000000-0000-0000-0000-000000001901/64.jpg',
        'avatars/00000000-0000-0000-0000-000000001901/200.jpg',
        'avatars/00000000-0000-0000-0000-000000001901/500.jpg'
    ];
begin
    select id into v_job_id_first from public.account_deletion_jobs where former_user_id = '00000000-0000-0000-0000-000000001901';

    perform pg_temp.set_test_jwt(
        '00000000-0000-0000-0000-000000001901',
        jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint))
    );
    select public.request_account_deletion_challenge() into v_token;

    select job_id, storage_paths into v_job_id, v_paths from public.self_delete_account(v_token);

    if v_job_id <> v_job_id_first then
        raise exception 'FAIL (test 3a): retry created a new job (%) instead of resuming %', v_job_id, v_job_id_first using errcode = 'M0053';
    end if;

    if (select array_agg(x order by x) from unnest(v_paths) as x) is distinct from (select array_agg(x order by x) from unnest(v_expected) as x) then
        raise exception 'FAIL (test 3b): retry returned % instead of all 4 originally-captured paths, unchanged', v_paths using errcode = 'M0053';
    end if;
    raise notice 'PASS (test 3): retry preserves all 4 originally-captured paths, unchanged';
end $$;
reset role;

-- ---------------------------------------------------------------------
-- Test 4: decoys are completely untouched -- proves capture never
-- crossed outside u1's own exact avatar namespace (requirement 6).
-- ---------------------------------------------------------------------
do $$
begin
    if not exists (select 1 from storage.objects where bucket_id = 'project-images' and name = 'avatars/00000000-0000-0000-0000-000000001902/500.jpg') then
        raise exception 'FAIL (test 4a): another user''s avatar object was removed or never existed -- capture must be scoped to the exact caller only' using errcode = 'M0053';
    end if;
    if not exists (select 1 from storage.objects where bucket_id = 'avatars-decoy-bucket' and name = 'avatars/00000000-0000-0000-0000-000000001901/500.jpg') then
        raise exception 'FAIL (test 4b): an object in a different bucket, sharing u1''s own uid in its path, was removed or never existed -- capture must be scoped to bucket_id = project-images only' using errcode = 'M0053';
    end if;
    raise notice 'PASS (test 4): both decoys (another user''s object, and a same-uid object in a different bucket) are untouched';
end $$;

-- ---------------------------------------------------------------------
-- Test 5: cleanup cannot report completion while any captured path
-- remains -- exercises record_account_deletion_storage_result() (0050,
-- unmodified) against the now-correctly-captured 4-path work list,
-- proving the full pipeline together, not just capture in isolation.
-- ---------------------------------------------------------------------
do $$
declare
    v_job_id uuid;
    v_state text;
begin
    select id into v_job_id from public.account_deletion_jobs where former_user_id = '00000000-0000-0000-0000-000000001901';

    -- Simulate Auth deletion having already succeeded, so the job is in
    -- the correct starting state for the Storage-completion checks
    -- below.
    perform public.record_account_deletion_auth_result(v_job_id, true, null, 20);

    -- 3 of 4 paths still remaining.
    perform public.record_account_deletion_storage_result(
        v_job_id,
        array[
            'avatars/00000000-0000-0000-0000-000000001901/32.jpg',
            'avatars/00000000-0000-0000-0000-000000001901/64.jpg',
            'avatars/00000000-0000-0000-0000-000000001901/200.jpg'
        ],
        'storage_cleanup_partial',
        20
    );
    select state into v_state from public.account_deletion_jobs where id = v_job_id;
    if v_state = 'storage_cleaned' then
        raise exception 'FAIL (test 5a): job reported storage_cleaned with 3 paths still remaining' using errcode = 'M0053';
    end if;
    raise notice 'PASS (test 5a): 3 remaining paths -> not marked complete (state=%)', v_state;

    -- 1 of 4 paths still remaining -- still must not be complete.
    perform public.record_account_deletion_storage_result(
        v_job_id,
        array['avatars/00000000-0000-0000-0000-000000001901/32.jpg'],
        'storage_cleanup_partial',
        20
    );
    select state into v_state from public.account_deletion_jobs where id = v_job_id;
    if v_state = 'storage_cleaned' then
        raise exception 'FAIL (test 5b): job reported storage_cleaned with 1 path still remaining' using errcode = 'M0053';
    end if;
    raise notice 'PASS (test 5b): even a single remaining path -> not marked complete (state=%)', v_state;

    -- Zero remaining -- NOW it may report complete.
    perform public.record_account_deletion_storage_result(v_job_id, '{}', null, 20);
    select state into v_state from public.account_deletion_jobs where id = v_job_id;
    if v_state <> 'storage_cleaned' then
        raise exception 'FAIL (test 5c): job did not reach storage_cleaned once genuinely zero paths remained (state=%)', v_state using errcode = 'M0053';
    end if;
    raise notice 'PASS (test 5c): zero remaining paths -> correctly marked complete';
end $$;

-- ---------------------------------------------------------------------
-- Cleanup.
--
-- Deliberately NO explicit `delete from storage.objects` here (real
-- local execution found one, and it failed this whole file --
-- `storage.protect_delete()` refuses any direct DELETE against
-- storage.objects/storage.buckets: "Direct deletion from storage
-- tables is not allowed. Use the Storage API instead." -- a real
-- Supabase Storage safety trigger, not something this repository
-- configures or could safely work around from inside a SQL test). This
-- file's own fixture rows in storage.objects/storage.buckets need no
-- explicit teardown at all: they were inserted inside this same
-- top-level transaction (this whole file is one `begin ... rollback`,
-- like every other test file in this suite), so the closing `rollback;`
-- below already undoes them along with everything else this file did --
-- the same mechanism 0047/0049/0050/0051/0052's own test files already
-- rely on for every OTHER table's fixture rows; storage.objects/
-- storage.buckets are ordinary Postgres tables with respect to
-- transactional DDL/DML and roll back exactly the same way, this
-- trigger only blocks an explicit DELETE statement, not a transaction
-- rollback. `auth.users`/`pg_temp.set_test_jwt()` below are unaffected
-- by this trigger (it is scoped to storage.objects/storage.buckets
-- only) and remain real, standalone teardown statements as before --
-- kept for parity with every sibling test file's own explicit-cleanup
-- convention, and because leaving fixture auth.users rows around
-- between repeated manual runs of just this one file (outside the full
-- suite's own single enclosing reset) would be a real annoyance, not
-- because either statement is required for this file's own
-- transaction to roll back cleanly.
-- ---------------------------------------------------------------------
delete from auth.users where email like 'm0053-%@example.invalid';
drop function if exists pg_temp.set_test_jwt(uuid, jsonb);

rollback;
