-- Migration 0054 test —
-- supabase/tests/migration_0054_account_deletion_security_hardening.test.sql
--
-- Database rules behind each finding of the pre-rollout review. What needs
-- real Auth and Storage calls, or two sessions at once, is in
-- supabase/tests/integration/account_deletion.integration.mjs.
--
-- Local disposable stack only. Fail-closed: every failed assertion raises.
-- Everything is rolled back.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0054';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000054' || lpad(n::text, 2, '0'))::uuid;
$$;

-- Acts as the given user, the way PostgREST does.
create function pg_temp.act_as(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', case when p_user is null then '' else json_build_object(
        'sub', p_user, 'role', 'authenticated',
        'amr', json_build_array(json_build_object('method', 'password',
            'timestamp', extract(epoch from now())::bigint)))::text end, true);
$$;

create function pg_temp.add_file(p_name text, p_owner uuid) returns void language sql as $$
    insert into storage.objects (bucket_id, name, owner_id) values ('project-images', p_name, p_owner::text);
$$;

create function pg_temp.remove_files(p_names text[]) returns void language plpgsql as $$
begin
    perform set_config('storage.allow_delete_query', 'true', true);
    delete from storage.objects where bucket_id = 'project-images' and name = any (p_names);
    perform set_config('storage.allow_delete_query', 'false', true);
end;
$$;

create function pg_temp.raises(p_sql text, p_like text) returns boolean language plpgsql as $$
begin
    execute p_sql;
    return false;
exception when others then
    return sqlerrm like p_like;
end;
$$;

create function pg_temp.job(p_user uuid) returns public.account_deletion_jobs language sql as $$
    select * from public.account_deletion_jobs where former_user_id = p_user;
$$;

-- Leaves only this test's jobs in the queue.
update public.account_deletion_jobs set state = 'storage_cleaned';

insert into auth.users (id, email)
select pg_temp.uid(n), 'm0054-' || n || '@example.test' from generate_series(1, 12) n;
insert into public.profile_roles (user_id, role) values (pg_temp.uid(9), 'staff');

-- --- Structure and privileges --------------------------------------------

select pg_temp.ok('every public table outside the feature has the write guard', not exists (
    select 1 from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      and c.relname not in ('account_deletion_jobs', 'account_deletion_challenges', 'legal_holds')
      and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid
                      and t.tgname = 'account_deletion_guard' and t.tgenabled = 'O')
));
select pg_temp.ok('auth.users and storage.objects have their guards', (
    select count(*) from pg_trigger
    where tgname = 'account_deletion_guard' and tgenabled = 'O'
      and tgrelid in ('auth.users'::regclass, 'storage.objects'::regclass)
) = 2);
select pg_temp.ok('a legal hold no longer cascades from auth.users', not exists (
    select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.conrelid = 'public.legal_holds'::regclass and c.contype = 'f' and a.attname = 'user_id'
));
select pg_temp.ok('the 0050 functions are gone', not exists (
    select 1 from pg_proc where proname in ('claim_account_deletion_jobs',
        'record_account_deletion_auth_result', 'record_account_deletion_storage_result')
));

do $$
declare
    v_wrong text;
begin
    select string_agg(p.oid::regprocedure::text || ' ' || r.role, ', ') into v_wrong
    from pg_proc p
    cross join unnest(array['anon', 'authenticated', 'service_role']) as r(role)
    where p.pronamespace = 'public'::regnamespace
      and (p.proname like '%account\_deletion%' or p.proname in
           ('self_delete_account', 'has_active_legal_hold', 'guard_auth_user_deletion', 'place_legal_hold'))
      and p.proname not in ('request_account_deletion_challenge', 'set_account_deletion_jobs_updated_at')
      and has_function_privilege(r.role, p.oid, 'execute') is distinct from (case
          when p.proname in ('self_delete_account', 'place_legal_hold') then r.role = 'authenticated'
          when p.proname in ('claim_account_deletion_job', 'begin_account_deletion_auth',
              'finish_account_deletion_auth', 'next_account_deletion_storage_batch',
              'release_account_deletion_job', 'account_deletion_health',
              'requeue_account_deletion_job') then r.role = 'service_role'
          else false
      end);
    perform pg_temp.ok('only the intended role can execute each function', v_wrong is null, v_wrong);

    select string_agg(p.oid::regprocedure::text, ', ') into v_wrong
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and (p.proname like '%account\_deletion%' or p.proname like '%legal_hold%' or p.proname = 'self_delete_account')
      and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) s where s like 'search_path=%'));
    perform pg_temp.ok('every SECURITY DEFINER function pins search_path', v_wrong is null, v_wrong);
end $$;

-- --- Finding 1: whose files --------------------------------------------------

-- User 1 deletes; user 2 is the victim.
insert into public.project_drafts (id, user_id, title, category) values
    (pg_temp.uid(41), pg_temp.uid(1), 'Mine', 'workstation'),
    (pg_temp.uid(42), pg_temp.uid(2), 'Theirs', 'workstation');
select pg_temp.add_file('projects/' || pg_temp.uid(41) || '/a.jpg', pg_temp.uid(1)),
       pg_temp.add_file('projects/' || pg_temp.uid(41) || '/shared.jpg', pg_temp.uid(1)),
       pg_temp.add_file('projects/' || pg_temp.uid(41) || '/url.jpg', pg_temp.uid(1)),
       pg_temp.add_file('avatars/' || pg_temp.uid(1) || '/500.jpg', pg_temp.uid(1)),
       pg_temp.add_file('avatars/' || pg_temp.uid(1) || '/legacy.jpg', null),
       pg_temp.add_file('avatars/' || pg_temp.uid(2) || '/500.jpg', pg_temp.uid(2)),
       pg_temp.add_file('projects/' || pg_temp.uid(42) || '/x.jpg', pg_temp.uid(2));
insert into public.project_media (draft_id, storage_path) values
    (pg_temp.uid(41), 'projects/' || pg_temp.uid(41) || '/a.jpg');
-- Forged by users 1 and 2; planted without the API in case a later migration
-- refuses such rows.
set local session_replication_role = replica;
insert into public.project_media (draft_id, storage_path) values
    (pg_temp.uid(41), 'avatars/' || pg_temp.uid(2) || '/500.jpg'),
    (pg_temp.uid(41), 'projects/' || pg_temp.uid(42) || '/x.jpg'),
    (pg_temp.uid(42), 'projects/' || pg_temp.uid(41) || '/shared.jpg'),
    (pg_temp.uid(42), 'avatars/' || pg_temp.uid(1) || '/500.jpg'),
    (pg_temp.uid(41), 'projects/never-existed.jpg');
-- Free text that grants nothing, so it must not hold up user 1's deletion.
update public.profiles set avatar_path = 'projects/' || pg_temp.uid(41) || '/a.jpg' where id = pg_temp.uid(2);
select pg_temp.ok('the forged avatar path is in place', (select avatar_path from public.profiles where id = pg_temp.uid(2)) like '%/a.jpg');
set local session_replication_role = origin;
insert into public.builds (user_id, title, slug, description, category, image_url) values
    (pg_temp.uid(2), 'Theirs', 'm0054-theirs', 'd', 'workstation',
     'https://old.example/storage/v1/object/public/project-images/projects/' || pg_temp.uid(41) || '/url.jpg?t=1');

select pg_temp.act_as(pg_temp.uid(1));
select public.self_delete_account(public.request_account_deletion_challenge());
select pg_temp.act_as(null);

select pg_temp.ok('a new job is left alone for two minutes',
    not exists (select 1 from public.claim_account_deletion_job('w1')) and not public.account_deletion_work_due());
select pg_temp.ok('its creator can claim it at once', (
    select state = 'db_prepared' and former_user_id = pg_temp.uid(1)
    from public.claim_account_deletion_job('w1', (pg_temp.job(pg_temp.uid(1))).id)));
select pg_temp.ok('a live claim excludes everyone else',
    not exists (select 1 from public.claim_account_deletion_job('w2', (pg_temp.job(pg_temp.uid(1))).id)));
select pg_temp.ok('no files are offered before the Auth user is gone', (
    select outcome = 'lost' from public.next_account_deletion_storage_batch((pg_temp.job(pg_temp.uid(1))).id, 'w1')));

-- Finding 5: only the row's absence counts.
select pg_temp.ok('Auth step may proceed',
    public.begin_account_deletion_auth((pg_temp.job(pg_temp.uid(1))).id, 'w1') = 'proceed');
select pg_temp.ok('another worker cannot report on this job',
    public.finish_account_deletion_auth((pg_temp.job(pg_temp.uid(1))).id, 'w2') = 'lost');
select pg_temp.ok('"not found" while the user exists is a retry, not a success',
    public.finish_account_deletion_auth((pg_temp.job(pg_temp.uid(1))).id, 'w1', 'user_not_found') = 'retry'
    and (pg_temp.job(pg_temp.uid(1))).state = 'db_prepared');
delete from auth.users where id = pg_temp.uid(1);
select public.claim_account_deletion_job('w1', (pg_temp.job(pg_temp.uid(1))).id);
select pg_temp.ok('an absent user is a success whatever the call returned',
    public.finish_account_deletion_auth((pg_temp.job(pg_temp.uid(1))).id, 'w1', 'auth_admin_failed') = 'auth_deleted');

create temp table batch as
    select * from public.next_account_deletion_storage_batch((pg_temp.job(pg_temp.uid(1))).id, 'w1');
select pg_temp.ok('only files provably and solely this account''s are offered', (
    select outcome = 'batch' and (select array_agg(p order by p) from unnest(paths) p) = array[
        'avatars/' || pg_temp.uid(1) || '/500.jpg', 'projects/' || pg_temp.uid(41) || '/a.jpg']
    from batch), (select paths::text from batch));
select pg_temp.ok('ownerless and shared files go to review', (pg_temp.job(pg_temp.uid(1))).review_paths = array[
    'avatars/' || pg_temp.uid(1) || '/legacy.jpg',
    'projects/' || pg_temp.uid(41) || '/shared.jpg',
    'projects/' || pg_temp.uid(41) || '/url.jpg'], (pg_temp.job(pg_temp.uid(1))).review_paths::text);
select pg_temp.ok('another account''s files are dropped and counted',
    (pg_temp.job(pg_temp.uid(1))).foreign_path_count = 2
    and not exists (select 1 from unnest((pg_temp.job(pg_temp.uid(1))).storage_paths) p
                    where p like '%' || pg_temp.uid(2) || '%' or p like '%' || pg_temp.uid(42) || '%'));
select pg_temp.ok('the job is not complete while its files exist',
    (select outcome from public.next_account_deletion_storage_batch((pg_temp.job(pg_temp.uid(1))).id, 'w1')) = 'batch');
select pg_temp.remove_files((select paths from batch));
select pg_temp.ok('with only review files left, the job stops for a person', (
    select outcome = 'review' and paths = '{}'
    from public.next_account_deletion_storage_batch((pg_temp.job(pg_temp.uid(1))).id, 'w1'))
    and (pg_temp.job(pg_temp.uid(1))).state = 'failed'
    and (pg_temp.job(pg_temp.uid(1))).last_error_code = 'storage_review_required');
select pg_temp.ok('health asks for attention',
    (select needs_attention and failed = 1 and review_required = 1 from public.account_deletion_health()));
select pg_temp.ok('requeue starts again from the content check',
    public.requeue_account_deletion_job((pg_temp.job(pg_temp.uid(1))).id) = 'db_prepared');
select pg_temp.ok('and is due straight away', public.account_deletion_work_due());
select pg_temp.remove_files((pg_temp.job(pg_temp.uid(1))).review_paths);
select public.claim_account_deletion_job('w1');
select public.begin_account_deletion_auth((pg_temp.job(pg_temp.uid(1))).id, 'w1');
select pg_temp.ok('and completes once they are dealt with',
    (select outcome from public.next_account_deletion_storage_batch((pg_temp.job(pg_temp.uid(1))).id, 'w1')) = 'done'
    and (pg_temp.job(pg_temp.uid(1))).state = 'storage_cleaned'
    and (pg_temp.job(pg_temp.uid(1))).completed_at is not null);
select pg_temp.ok('the victim still has both files', (
    select count(*) from storage.objects where owner_id = pg_temp.uid(2)::text) = 2);
select pg_temp.ok('only a failed job can be requeued', pg_temp.raises(
    format('select public.requeue_account_deletion_job(%L)', (pg_temp.job(pg_temp.uid(1))).id), 'No failed%'));

-- --- Finding 2: legal holds ----------------------------------------------------

insert into public.account_deletion_jobs (former_user_id, next_attempt_at) values (pg_temp.uid(3), now());
select pg_temp.act_as(pg_temp.uid(9));
select public.place_legal_hold(pg_temp.uid(3), 'Test');
select pg_temp.act_as(null);
select pg_temp.ok('a held job is not claimable, even by id',
    not exists (select 1 from public.claim_account_deletion_job('w1'))
    and not exists (select 1 from public.claim_account_deletion_job('w1', (pg_temp.job(pg_temp.uid(3))).id))
    and not public.account_deletion_work_due());
select pg_temp.ok('a held user cannot be deleted by anyone', pg_temp.raises(
    format('delete from auth.users where id = %L', pg_temp.uid(3)), 'This account cannot be deleted.'));
select pg_temp.ok('health counts it as held, not as a problem',
    (select held = 1 and not needs_attention from public.account_deletion_health()));

-- Placed while a worker already has the job.
update public.legal_holds set released_at = now() where user_id = pg_temp.uid(3);
select public.claim_account_deletion_job('w1');
update public.legal_holds set released_at = null where user_id = pg_temp.uid(3);
select pg_temp.ok('a hold stops a worker that already has the job, without costing an attempt',
    public.begin_account_deletion_auth((pg_temp.job(pg_temp.uid(3))).id, 'w1') = 'held'
    and (pg_temp.job(pg_temp.uid(3))).recovery_attempts = 0
    and (pg_temp.job(pg_temp.uid(3))).claimed_by is null);
update public.legal_holds set released_at = now() where user_id = pg_temp.uid(3);
delete from auth.users where id = pg_temp.uid(3);
select pg_temp.ok('the hold record survives the account',
    exists (select 1 from public.legal_holds where user_id = pg_temp.uid(3)));
update public.account_deletion_jobs set state = 'storage_cleaned' where former_user_id = pg_temp.uid(3);

-- --- Finding 3: fairness and bounded attempts ----------------------------------

insert into public.account_deletion_jobs (former_user_id, state, next_attempt_at, created_at) values
    (pg_temp.uid(4), 'auth_deleted', now() - interval '1 minute', now() - interval '9 days'),
    (pg_temp.uid(5), 'auth_deleted', now() - interval '5 minutes', now());
select pg_temp.ok('the job due longest goes first, not the oldest',
    (select former_user_id from public.claim_account_deletion_job('w1')) = pg_temp.uid(5));
select pg_temp.ok('a claim costs an attempt and backs off before any result',
    (pg_temp.job(pg_temp.uid(5))).storage_cleanup_attempts = 1
    and (pg_temp.job(pg_temp.uid(5))).next_attempt_at > now() + interval '1 minute');
select pg_temp.ok('the next claim gets the other job',
    (select former_user_id from public.claim_account_deletion_job('w2')) = pg_temp.uid(4));
update public.account_deletion_jobs
    set claimed_at = now() - interval '10 minutes', next_attempt_at = now(), storage_cleanup_attempts = 20
    where former_user_id = pg_temp.uid(5);
select pg_temp.ok('a worker that keeps dying runs the job out of attempts',
    not exists (select 1 from public.claim_account_deletion_job('w3'))
    and (pg_temp.job(pg_temp.uid(5))).state = 'failed'
    and (pg_temp.job(pg_temp.uid(5))).last_error_code = 'attempts_exhausted');
update public.account_deletion_jobs
    set claimed_at = now() - interval '10 minutes', next_attempt_at = now() where former_user_id = pg_temp.uid(4);
select pg_temp.ok('an abandoned claim can be taken over',
    (select former_user_id from public.claim_account_deletion_job('w3')) = pg_temp.uid(4)
    and public.release_account_deletion_job((pg_temp.job(pg_temp.uid(4))).id, 'w2') = 'lost');

update public.account_deletion_jobs set state = 'storage_cleaned' where former_user_id = pg_temp.uid(4);
select pg_temp.add_file('projects/bulk/' || lpad(g::text, 4, '0') || '.jpg', pg_temp.uid(6)) from generate_series(1, 250) g;
insert into public.account_deletion_jobs (former_user_id, state, next_attempt_at) values (pg_temp.uid(6), 'auth_deleted', now());
select public.claim_account_deletion_job('w1');
create temp table first_batch as select * from public.next_account_deletion_storage_batch((pg_temp.job(pg_temp.uid(6))).id, 'w1', 100);
create temp table second_batch as select * from public.next_account_deletion_storage_batch((pg_temp.job(pg_temp.uid(6))).id, 'w1', 100);
select pg_temp.ok('batches are bounded, and files that survive go to the back', (
    select cardinality(f.paths) = 100 and cardinality(s.paths) = 100 and not f.paths && s.paths
    from first_batch f, second_batch s));
update public.account_deletion_jobs set storage_cleanup_attempts = 7 where former_user_id = pg_temp.uid(6);
select pg_temp.remove_files((select paths from first_batch));
select public.next_account_deletion_storage_batch((pg_temp.job(pg_temp.uid(6))).id, 'w1', 100);
select pg_temp.ok('real progress earns back attempts',
    (pg_temp.job(pg_temp.uid(6))).storage_cleanup_attempts = 1 and cardinality((pg_temp.job(pg_temp.uid(6))).storage_paths) = 150);
select pg_temp.ok('an unfinished slice goes to the back of the queue',
    public.release_account_deletion_job((pg_temp.job(pg_temp.uid(6))).id, 'w1') = 'auth_deleted'
    and (pg_temp.job(pg_temp.uid(6))).next_attempt_at >= now()
    and (pg_temp.job(pg_temp.uid(6))).claimed_by is null);
update public.account_deletion_jobs set claimed_by = 'w1', claimed_at = now(), storage_cleanup_attempts = 20 where former_user_id = pg_temp.uid(6);
select pg_temp.ok('a slice that keeps failing ends in failed',
    public.release_account_deletion_job((pg_temp.job(pg_temp.uid(6))).id, 'w1', 'storage_cleanup_partial') = 'failed');

-- --- Finding 4: no writes while pending, and retries that work -----------------

insert into public.project_drafts (id, user_id, title, category) values (pg_temp.uid(47), pg_temp.uid(7), 'Draft', 'workstation');
select pg_temp.act_as(pg_temp.uid(7));
select public.self_delete_account(public.request_account_deletion_challenge());
select pg_temp.ok('a user with a deletion job cannot write', pg_temp.raises(
    format('insert into public.project_drafts (user_id, title, category) values (%L, ''x'', ''workstation'')', pg_temp.uid(7)),
    'This account is being deleted.'));
select pg_temp.ok('nor store files', pg_temp.raises(
    format('select pg_temp.add_file(%L, %L)', 'avatars/' || pg_temp.uid(7) || '/500.jpg', pg_temp.uid(7)),
    'This account is being deleted.'));
select pg_temp.act_as(pg_temp.uid(8));
insert into public.project_drafts (user_id, title, category) values (pg_temp.uid(8), 'x', 'workstation');
select pg_temp.ok('another user still can', found_draft) from (
    select exists (select 1 from public.project_drafts where user_id = pg_temp.uid(8)) as found_draft) f;

-- A job left over from before 0054 can have content behind it.
select pg_temp.act_as(null);
insert into public.builds (id, user_id, title, slug, description, category)
    values (pg_temp.uid(57), pg_temp.uid(7), 'Late', 'm0054-late', 'd', 'workstation');
insert into public.build_revisions (build_id, user_id, title, version, update_type) values (pg_temp.uid(57), pg_temp.uid(7), 'r', 'v1.0', 'documentation');
insert into public.project_drafts (user_id, title, category, published_build_id) values (pg_temp.uid(7), 'Late', 'workstation', pg_temp.uid(57));
update public.account_deletion_jobs
    set state = 'failed', recovery_attempts = 20, storage_paths = array['kept/from-first-call.jpg'] where former_user_id = pg_temp.uid(7);
select pg_temp.act_as(pg_temp.uid(7));
select public.self_delete_account(public.request_account_deletion_challenge());
select pg_temp.act_as(null);
select pg_temp.ok('a retry keeps captured paths and gets fresh attempts',
    (pg_temp.job(pg_temp.uid(7))).state = 'db_prepared'
    and (pg_temp.job(pg_temp.uid(7))).recovery_attempts = 0
    and (pg_temp.job(pg_temp.uid(7))).storage_paths @> array['kept/from-first-call.jpg']);
select pg_temp.ok('only one job and one audit row exist after a retry', (
    select count(*) from public.moderation_actions where target_id = pg_temp.uid(7) and action_type = 'account_deleted') = 1);

insert into public.builds (id, user_id, title, slug, description, category)
    values (pg_temp.uid(58), pg_temp.uid(7), 'Later', 'm0054-later', 'd', 'workstation');
insert into public.build_revisions (build_id, user_id, title, version, update_type) values (pg_temp.uid(58), pg_temp.uid(7), 'r', 'v1.0', 'documentation');
select public.claim_account_deletion_job('w1', (pg_temp.job(pg_temp.uid(7))).id);
select public.begin_account_deletion_auth((pg_temp.job(pg_temp.uid(7))).id, 'w1');
delete from auth.users where id = pg_temp.uid(7);
select pg_temp.ok('recovery clears whatever would block the Auth deletion',
    public.finish_account_deletion_auth((pg_temp.job(pg_temp.uid(7))).id, 'w1') = 'auth_deleted');

update public.account_deletion_jobs set created_at = now() - interval '25 hours' where former_user_id = pg_temp.uid(7);
select pg_temp.ok('a job unfinished after a day is overdue',
    (select overdue = 1 and needs_attention from public.account_deletion_health()));

-- Every foreign key followed while deleting an account's content is indexed;
-- otherwise rows added by strangers slow it down.
select pg_temp.ok('every foreign key in the deletion path is indexed', not exists (
    select 1 from pg_constraint c
    where c.contype = 'f'
      and c.confrelid = any (array['public.builds', 'public.build_revisions', 'public.comments',
                                   'public.project_drafts', 'public.project_media']::regclass[])
      and not exists (select 1 from pg_index i
                      where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1] and i.indpred is null)));

-- A cover must be the draft's own image.
set local session_replication_role = replica;
insert into auth.users (id, email) values
    (pg_temp.uid(63), 'm0054-cover-a@example.test'), (pg_temp.uid(64), 'm0054-cover-b@example.test');
insert into public.project_drafts (id, user_id, title, category) values
    (pg_temp.uid(61), pg_temp.uid(63), 'Victim', 'workstation'), (pg_temp.uid(62), pg_temp.uid(64), 'Stranger', 'workstation');
insert into public.project_media (id, draft_id, storage_path) values (pg_temp.uid(65), pg_temp.uid(61), 'cover.jpg');
set local session_replication_role = origin;
do $$
begin
    update public.project_drafts set cover_media_id = pg_temp.uid(65) where id = pg_temp.uid(61);
    perform pg_temp.ok('a draft can use its own image as cover', true);
    begin
        update public.project_drafts set cover_media_id = pg_temp.uid(65) where id = pg_temp.uid(62);
        perform pg_temp.ok('a draft cannot use another draft''s image as cover', false);
    exception when raise_exception then
        perform pg_temp.ok('a draft cannot use another draft''s image as cover', sqlerrm like 'The cover must be%');
    end;
end $$;

-- Requeueing after the Auth user was removed by hand still clears content.
set local session_replication_role = replica;
insert into public.builds (id, user_id, title, slug, description, category)
    values (pg_temp.uid(72), pg_temp.uid(71), 'Left', 'm0054-left', 'd', 'workstation');
insert into public.account_deletion_jobs (id, former_user_id, state) values (pg_temp.uid(73), pg_temp.uid(71), 'failed');
set local session_replication_role = origin;
select public.requeue_account_deletion_job(pg_temp.uid(73));
select public.claim_account_deletion_job('w', pg_temp.uid(73));
select public.begin_account_deletion_auth(pg_temp.uid(73), 'w');
select pg_temp.ok('requeue never skips clearing content, even with the Auth user gone',
    (pg_temp.job(pg_temp.uid(71))).state = 'auth_deleted'
    and not exists (select 1 from public.builds where id = pg_temp.uid(72)));

-- A flood of comments and views from strangers cannot block a deletion.
set local session_replication_role = replica;
insert into auth.users (id, email) values (pg_temp.uid(81), 'm0054-flooded@example.test');
insert into public.builds (id, user_id, title, slug, description, category)
    values (pg_temp.uid(82), pg_temp.uid(81), 'Flooded', 'm0054-flooded', 'd', 'workstation');
insert into public.comments (build_id, user_id, body) select pg_temp.uid(82), pg_temp.uid(83), 'x' from generate_series(1, 12000);
insert into public.build_view_cooldowns (build_id, viewer_key) select pg_temp.uid(82), 'anon:' || g from generate_series(1, 12000) as g;
set local session_replication_role = origin;
select pg_temp.act_as(pg_temp.uid(81));
select public.self_delete_account(public.request_account_deletion_challenge());
select pg_temp.act_as(null);
select pg_temp.ok('flooded account: the request succeeds, the job exists, the build is hidden at once',
    (pg_temp.job(pg_temp.uid(81))).state = 'db_prepared'
    and (select visibility from public.builds where id = pg_temp.uid(82)) = 'private');
select public.claim_account_deletion_job('w', (pg_temp.job(pg_temp.uid(81))).id);
create temporary table flood_steps as
    select g, public.begin_account_deletion_auth((pg_temp.job(pg_temp.uid(81))).id, 'w') as outcome from generate_series(1, 3) as g;
select pg_temp.ok('flooded account: the worker clears it in slices, then goes on',
    (select array_agg(outcome order by g) from flood_steps) = array['more', 'proceed', 'proceed']
    and not exists (select 1 from public.builds where user_id = pg_temp.uid(81))
    and not exists (select 1 from public.comments where build_id = pg_temp.uid(82)),
    (select string_agg(outcome, ',' order by g) from flood_steps));
select pg_temp.ok('a slice that ran out of time goes back to the queue',
    public.release_account_deletion_job((pg_temp.job(pg_temp.uid(81))).id, 'w') = 'db_prepared'
    and (pg_temp.job(pg_temp.uid(81))).claimed_by is null);

-- A stranger's own file may be named so that it contains a victim's path.
set local session_replication_role = replica;
insert into storage.objects (bucket_id, name, owner_id) values
    ('project-images', 'projects/m0054v/lookalike.jpg', pg_temp.uid(84)::text),
    ('project-images', 'projects/m0054v/query.jpg', pg_temp.uid(84)::text),
    ('project-images', 'projects/m0054v/legacy.jpg', pg_temp.uid(84)::text);
insert into public.builds (user_id, title, slug, description, category, image_url) values
    (pg_temp.uid(85), 'x', 'm0054-lookalike', 'd', 'workstation', 'projects/m0054a/project-images/projects/m0054v/lookalike.jpg'),
    (pg_temp.uid(85), 'x', 'm0054-query', 'd', 'workstation', 'projects/m0054v/query.jpg?x'),
    (pg_temp.uid(85), 'x', 'm0054-legacy', 'd', 'workstation',
     'https://example.supabase.co/storage/v1/object/public/project-images/projects/m0054v/legacy.jpg?t=1');
insert into public.account_deletion_jobs (id, former_user_id, state, storage_paths, claimed_at, claimed_by)
    values (pg_temp.uid(86), pg_temp.uid(84), 'auth_deleted',
            array['projects/m0054v/lookalike.jpg', 'projects/m0054v/query.jpg', 'projects/m0054v/legacy.jpg'], clock_timestamp(), 'w');
select pg_temp.ok('a lookalike path is not a reference',
    (select paths = array['projects/m0054v/lookalike.jpg', 'projects/m0054v/query.jpg'] from public.next_account_deletion_storage_batch(pg_temp.uid(86), 'w')));
select pg_temp.ok('a full Storage URL in an old row still is',
    (pg_temp.job(pg_temp.uid(84))).review_paths = array['projects/m0054v/legacy.jpg']);
set local session_replication_role = origin;

-- A connection that ran this while the tables were small must not keep a plan
-- that reads them whole for every file once someone has filled them.
set local session_replication_role = replica;
insert into public.project_drafts (id, user_id, title, category) values (pg_temp.uid(91), pg_temp.uid(92), 'x', 'workstation');
insert into storage.objects (bucket_id, name, owner_id)
    select 'project-images', 'projects/m0054/' || g, pg_temp.uid(93)::text from generate_series(1, 1500) as g;
insert into public.account_deletion_jobs (id, former_user_id, state, storage_paths, claimed_at, claimed_by)
    select pg_temp.uid(94), pg_temp.uid(93), 'auth_deleted', array_agg('projects/m0054/' || g), clock_timestamp(), 'w'
    from generate_series(1, 1500) as g;
delete from public.project_media;
insert into public.project_media (draft_id, storage_path) select pg_temp.uid(91), 'small/' || g from generate_series(1, 5) as g;
analyze public.project_media;
do $$
begin
    for i in 1..7 loop
        perform public.next_account_deletion_storage_batch(pg_temp.uid(94), 'w');
    end loop;
end $$;
insert into public.project_media (draft_id, storage_path)
    select pg_temp.uid(91), 'junk/' || g from generate_series(1, 120000) as g;
-- The same for the plans Postgres keeps for its own foreign-key checks.
-- (Changing session_replication_role discards them, so not after warming up.)
delete from public.project_drafts where id <> pg_temp.uid(91);
insert into auth.users (id, email) values
    (pg_temp.uid(95), 'm0054-many-images@example.test'), (pg_temp.uid(97), 'm0054-many-drafts@example.test');
insert into public.project_drafts (id, user_id, title, category) values (pg_temp.uid(96), pg_temp.uid(95), 'x', 'workstation');
insert into public.project_media (draft_id, storage_path) select pg_temp.uid(96), 'own/' || g from generate_series(1, 1510) as g;
analyze public.project_drafts;
set local session_replication_role = origin;
insert into public.project_drafts (user_id, title, category) select pg_temp.uid(97), 'flood', 'workstation' from generate_series(1, 200000);
-- Whether a small-table plan outlives the table's growth is down to chance,
-- so cache a whole-table plan on purpose, under the search_path the function
-- uses (another one would not be reused).
set local search_path = '';
set local enable_indexscan = off;
set local enable_bitmapscan = off;
do $$
begin
    for i in 1..10 loop
        delete from public.project_media where draft_id = pg_temp.uid(96) and storage_path = 'own/' || i;
    end loop;
end $$;
set local enable_indexscan = on;
set local enable_bitmapscan = on;
set local search_path = public, extensions;
set local statement_timeout = '8s';
select public.delete_account_content(pg_temp.uid(95));
select pg_temp.ok('nor do 200,000 drafts slow the deletion of an account with many images',
    not exists (select 1 from public.project_drafts where user_id = pg_temp.uid(95)));
select pg_temp.ok('another account''s 120,000 rows do not slow a warmed-up connection past the API limit',
    (select outcome = 'batch' and cardinality(paths) = 100
     from public.next_account_deletion_storage_batch(pg_temp.uid(94), 'w')));

rollback;
