-- Migration 0054 upgrade test: a database that ran 0053 first.
--
-- Not part of the main loop. Run it as docs/DEPLOYMENT.md §8.1 describes:
--   supabase db reset --local --no-seed --version 0053
--   load fixtures/pre_0054_account_deletion_fixture.sql
--   supabase migration up --local
--   run this file

begin;

do $$
declare
    v_attacker constant uuid := '00000000-0000-0000-0000-000000005601';
    v_held constant uuid := '00000000-0000-0000-0000-000000005603';
    v_job uuid;
    v_outcome text;
    v_paths text[];
begin
    if (select count(*) from public.builds where slug = 'pre0054-bystander') <> 1
       or (select reason from public.legal_holds where user_id = v_held and released_at is null)
          is distinct from 'Placed before 0054'
       or (select count(*) from public.account_deletion_jobs where former_user_id in (v_attacker, v_held)) <> 2 then
        raise exception 'FAIL: existing rows changed during the upgrade' using errcode = 'M0054';
    end if;
    raise notice 'PASS: existing builds, holds and jobs are preserved';

    -- A job poisoned before the fix must be harmless after it.
    delete from auth.users where id = v_attacker;
    select id into v_job from public.account_deletion_jobs where former_user_id = v_attacker;
    perform public.claim_account_deletion_job('w1', v_job);
    select outcome, paths into v_outcome, v_paths from public.next_account_deletion_storage_batch(v_job, 'w1');
    if v_outcome <> 'batch' or v_paths <> array['avatars/' || v_attacker || '/500.jpg'] then
        raise exception 'FAIL: a job from before 0054 offered % %', v_outcome, v_paths using errcode = 'M0054';
    end if;
    raise notice 'PASS: a job poisoned before 0054 only offers its own files';

    select id into v_job from public.account_deletion_jobs where former_user_id = v_held;
    if exists (select 1 from public.claim_account_deletion_job('w1', v_job)) then
        raise exception 'FAIL: a hold from before 0054 is not enforced' using errcode = 'M0054';
    end if;
    begin
        delete from auth.users where id = v_held;
        raise exception 'FAIL: a held user was deleted' using errcode = 'M0054';
    exception when raise_exception then
        raise notice 'PASS: a hold from before 0054 is enforced';
    end;
end $$;

rollback;
