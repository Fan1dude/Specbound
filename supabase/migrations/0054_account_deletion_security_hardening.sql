-- Migration: 0054_account_deletion_security_hardening
-- Milestone: none — Launch Readiness self-service account deletion,
-- fixes for the pre-rollout adversarial review. Status: PROPOSED — not
-- yet applied. Depends on 0000-0053 being applied first.
--
-- HARD BLOCKER: never deploy delete-account or account-deletion-recovery,
-- or schedule the latter, on a database without this migration.
--
-- What the review found in 0044-0053, and what this changes:
--
--   1. Any user could delete another user's files. project_media.
--      storage_path is free text; self_delete_account() copied it into the
--      job, and the service-role cleanup removed it without an owner check.
--      Now the database decides what may be removed, immediately before each
--      batch, from storage.objects.owner_id (set by Storage from the
--      uploader's verified JWT, never by the client). A stored path is only
--      a hint. Another account's file is never returned. A file with no
--      owner, or one another account also references, is kept and listed in
--      review_paths, and the job stops at 'failed' for a person to look at.
--      Completion is also read from storage.objects, not from what the
--      worker says it removed.
--
--   2. A legal hold placed after preparation was ignored, then destroyed by
--      a cascade. The hold no longer references auth.users, so it outlives
--      the account. Placing one takes the same per-user lock as every
--      deletion step, and triggers on auth.users and storage.objects
--      re-check it inside the transaction that does the deleting. Once
--      place_legal_hold() returns, neither can go ahead, whoever asks
--      (including the dashboard and the service role).
--
--   3. One large job could starve the queue. Attempts are counted when a
--      job is claimed, so a worker that dies still uses one up; failures
--      back off; the job due longest goes first; and a large job is removed
--      in batches and goes to the back of the queue between slices.
--
--   4. A user could keep publishing after preparation, which then blocked
--      the Auth deletion permanently. Every public table now rejects writes
--      from an account with a deletion job, Storage rejects its uploads
--      (which also covers an access token outliving the account), and
--      preparation is repeated before every Auth attempt.
--
--   5. Recovery could record a deletion that never happened, because it
--      trusted any "not found" error. Now only the absence of the
--      auth.users row counts.
--
--   6. Anyone could stall a stranger's deletion past the API's 8-second
--      limit by adding rows to it: comments and views on their builds, or
--      drafts and images anywhere on the site. The missing foreign-key
--      indexes are added, other people's rows are cleared in bounded slices
--      by the worker, and the per-file check is a plain index lookup.
--
--   Also: a new job is left alone for two minutes, so recovery does not race
--   the request that created it, and account_deletion_health() /
--   requeue_account_deletion_job() give an operator something to watch and a
--   safe way to resume.
--
-- Locking: every step takes account_deletion_lock_key(user) before locking
-- the job row. Ordinary writes take it shared, so they never block each
-- other; self_delete_account() waits for those in flight, and later ones see
-- the job and are refused.
--
-- Touches: account_deletion_jobs (three columns), legal_holds (one FK
-- dropped), build_revisions.user_id (nullable, as production already is), self_delete_account(uuid) and place_legal_hold() (replaced, same
-- signatures), the three 0050 functions (dropped, replaced by the functions
-- below), indexes on nine columns, and new triggers on auth.users, storage.objects and every public
-- table outside this feature. A draft cover that is another draft's image is
-- cleared; no other user data is changed.
--
-- Rollback: see 0054_account_deletion_security_hardening_rollback.sql. It
-- turns self-service deletion off rather than restoring the unsafe version.

begin;

-- Locks tables the live site uses. If one is busy, give up and change
-- nothing, rather than hold up every request queued behind this.
set local lock_timeout = '5s';

alter table public.account_deletion_jobs
    add column next_attempt_at timestamptz not null default now() + interval '2 minutes',
    add column review_paths text[] not null default '{}',
    add column foreign_path_count integer not null default 0
        check (foreign_path_count >= 0);

create index account_deletion_jobs_due_idx
    on public.account_deletion_jobs (next_attempt_at, created_at)
    where state in ('db_prepared', 'auth_deleted');

-- Production already allows null here, and preparation relies on it; the
-- reconstructed baseline (0000) does not. A no-op on production.
alter table public.build_revisions alter column user_id drop not null;

create function public.account_deletion_lock_key(p_user_id uuid)
returns bigint
language sql
immutable
set search_path = ''
as $$
    select pg_catalog.hashtextextended('account_deletion:' || p_user_id::text, 0);
$$;

-- next_account_deletion_storage_batch() asks "does anyone else use this
-- file?" once per file. Without these, that cost grows with every image on
-- the site. Hash, because a path has no length limit and an oversized one
-- would otherwise make building the index fail.
create index project_media_storage_path_idx on public.project_media using hash (storage_path);
create index revision_media_storage_path_idx on public.revision_media using hash (storage_path);
-- image_url holds a bare Storage path or, in old rows, a full Storage URL.
-- Only a whole URL is taken apart: a bare path that merely contains
-- "/project-images/" or "?" must not be read as naming someone else's file.
create index builds_image_path_idx on public.builds using hash
    ((case when image_url ~ '^https?://[^/]+/storage/v1/object/(public|sign|authenticated)/project-images/'
        then split_part(regexp_replace(image_url, '^https?://[^/]+/storage/v1/object/(public|sign|authenticated)/project-images/', ''), '?', 1)
        else image_url end));

-- Foreign keys followed when an account's content is deleted. Unindexed,
-- each deleted row reads the whole referencing table.
create index notifications_comment_id_idx on public.notifications (comment_id);
create index comments_parent_comment_id_idx on public.comments (parent_comment_id);
create index comments_user_id_idx on public.comments (user_id);
create index project_drafts_cover_media_id_idx on public.project_drafts (cover_media_id);
create index project_drafts_published_build_id_idx on public.project_drafts (published_build_id);
create index profiles_featured_build_id_idx on public.profiles (featured_build_id);

-- A cover must be one of the draft's own images. Any image id used to be
-- accepted, so a stranger could point any number of drafts at someone's
-- image, and deleting that image then had to update every one of them.
create function public.enforce_draft_cover()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.cover_media_id is not null and not exists (
        select 1 from public.project_media as pm
        where pm.id = new.cover_media_id and pm.draft_id = new.id
    ) then
        raise exception 'The cover must be one of this project''s images.';
    end if;
    return new;
end;
$$;

create trigger enforce_draft_cover
    before insert or update of cover_media_id, id on public.project_drafts
    for each row execute function public.enforce_draft_cover();

-- Publishing already refuses such a cover, so clearing one loses nothing.
update public.project_drafts as d set cover_media_id = null
where d.cover_media_id is not null and not exists (
    select 1 from public.project_media as pm
    where pm.id = d.cover_media_id and pm.draft_id = d.id
);

-- ---------------------------------------------------------------------
-- Legal holds
-- ---------------------------------------------------------------------

do $$
declare
    v_conname text;
begin
    select c.conname into v_conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.conrelid = 'public.legal_holds'::regclass
      and c.confrelid = 'auth.users'::regclass
      and c.contype = 'f'
      and a.attname = 'user_id';

    if v_conname is not null then
        execute format('alter table public.legal_holds drop constraint %I', v_conname);
    end if;
end $$;

create function public.has_active_legal_hold(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.legal_holds as lh
        where lh.user_id = p_user_id and lh.released_at is null
    );
$$;

create or replace function public.place_legal_hold(
    p_user_id uuid,
    p_reason text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if auth.uid() is null then
        raise exception 'You must be signed in.';
    end if;

    if not public.is_platform_staff(auth.uid()) then
        raise exception 'Only staff can place a legal hold.';
    end if;

    if p_reason is null or char_length(trim(p_reason)) = 0 then
        raise exception 'A reason is required to place a legal hold.';
    end if;

    -- Waits for any deletion step already running for this account.
    perform pg_advisory_xact_lock(public.account_deletion_lock_key(p_user_id));

    -- Replaces the check the dropped foreign key used to make. An account
    -- whose Auth user is already gone can still be held, which stops its
    -- remaining files from being removed.
    if not exists (select 1 from auth.users as u where u.id = p_user_id)
       and not exists (
           select 1 from public.account_deletion_jobs as adj
           where adj.former_user_id = p_user_id
       ) then
        raise exception 'No such account.';
    end if;

    insert into public.legal_holds (user_id, placed_by, placed_at, reason, released_at, released_by)
    values (p_user_id, auth.uid(), now(), p_reason, null, null)
    on conflict (user_id) do update
        set placed_by = excluded.placed_by,
            placed_at = excluded.placed_at,
            reason = excluded.reason,
            released_at = null,
            released_by = null;
end;
$$;

-- ---------------------------------------------------------------------
-- Guards that run inside the deleting (or writing) transaction
-- ---------------------------------------------------------------------

create function public.guard_auth_user_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    -- Under a stricter level the check below would read a snapshot that can be
    -- older than the hold. Auth uses the default; this is for direct access.
    if pg_catalog.current_setting('transaction_isolation') in ('repeatable read', 'serializable') then
        raise exception 'Delete users in a READ COMMITTED transaction.';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(public.account_deletion_lock_key(old.id));

    -- Never says why: this text can reach Auth's logs.
    if public.has_active_legal_hold(old.id) then
        raise exception 'This account cannot be deleted.';
    end if;

    return old;
end;
$$;

create trigger account_deletion_guard
    before delete on auth.users
    for each row
    execute function public.guard_auth_user_deletion();

-- Only acts for accounts that have a deletion job, so a held user who has
-- not asked for deletion notices nothing.
create function public.guard_account_deletion_storage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_owner text := case when tg_op = 'DELETE' then old.owner_id else new.owner_id end;
    v_user_id uuid;
begin
    if v_owner ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        v_user_id := v_owner::uuid;
        perform pg_catalog.pg_advisory_xact_lock_shared(public.account_deletion_lock_key(v_user_id));

        if exists (
            select 1 from public.account_deletion_jobs as adj
            where adj.former_user_id = v_user_id
        ) then
            if tg_op <> 'DELETE' then
                raise exception 'This account is being deleted.';
            elsif public.has_active_legal_hold(v_user_id) then
                raise exception 'This file cannot be deleted.';
            end if;
        end if;
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

create trigger account_deletion_guard
    before insert or update or delete on storage.objects
    for each row
    execute function public.guard_account_deletion_storage();

create function public.guard_writes_during_account_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
begin
    if v_user_id is null then
        return new;
    end if;

    perform pg_catalog.pg_advisory_xact_lock_shared(public.account_deletion_lock_key(v_user_id));

    if exists (
        select 1 from public.account_deletion_jobs as adj
        where adj.former_user_id = v_user_id
    ) then
        raise exception 'This account is being deleted.';
    end if;

    return new;
end;
$$;

-- Every public table outside this feature. A table added later needs the
-- same trigger; migration_0054's test fails until it has one.
do $$
declare
    v_table text;
begin
    for v_table in
        select c.relname
        from pg_class c
        where c.relnamespace = 'public'::regnamespace
          and c.relkind in ('r', 'p')
          and c.relname not in (
              'account_deletion_jobs', 'account_deletion_challenges', 'legal_holds'
          )
        order by c.relname
    loop
        if v_table = 'build_revisions' then
            -- Preparation clears user_id here on a retry, when the job
            -- already exists.
            create trigger account_deletion_guard
                before insert or update on public.build_revisions
                for each row
                when (new.user_id is not null)
                execute function public.guard_writes_during_account_deletion();
        else
            execute format(
                'create trigger account_deletion_guard before insert or update on public.%I '
                'for each row execute function public.guard_writes_during_account_deletion()',
                v_table
            );
        end if;
    end loop;
end $$;

-- ---------------------------------------------------------------------
-- Preparation
-- ---------------------------------------------------------------------

-- Internal; callers hold the account lock. Safe to repeat. Returns every
-- existing file with any link to the account. Being listed is NOT
-- permission to delete: next_account_deletion_storage_batch() decides that.
create function public.capture_account_files(p_user_id uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
    v_paths text[];
begin
    select coalesce(array_agg(f.name order by f.name), '{}')
    into v_paths
    from (
        select so.name
        from storage.objects as so
        where so.bucket_id = 'project-images'
          and (so.owner_id = p_user_id::text
               or starts_with(so.name, 'avatars/' || p_user_id::text || '/'))
        union
        select so.name
        from public.project_drafts as pd
        join storage.objects as so
          on so.bucket_id = 'project-images'
         and split_part(so.name, '/', 1) = 'projects'
         and split_part(so.name, '/', 2) = pd.id::text
        where pd.user_id = p_user_id
        union
        select so.name
        from public.builds as b
        join public.build_revisions as br on br.build_id = b.id
        join public.revision_media as rm on rm.revision_id = br.id
        join storage.objects as so on so.bucket_id = 'project-images' and so.name = rm.storage_path
        where b.user_id = p_user_id
        union
        select so.name
        from public.project_drafts as pd
        join public.project_media as pm on pm.draft_id = pd.id
        join storage.objects as so on so.bucket_id = 'project-images' and so.name = pm.storage_path
        where pd.user_id = p_user_id
    ) as f;

    return v_paths;
end;
$$;

-- The two functions below set the planner because Postgres keeps a plan per
-- connection, also for its own foreign-key checks. One made while a table
-- was small would read the whole table for every row deleted.

-- Rows other people can add to an account without limit: views (even signed
-- out), comments, and the notifications they cause. Also the account's own
-- comments, so that deleting the Auth user, on a connection we do not
-- control, has nothing left to cascade through. Each call removes at most
-- p_limit of each kind, so it always finishes in time. True once none are
-- left.
create function public.clear_account_engagement(p_user_id uuid, p_limit integer default 5000)
returns boolean
language plpgsql
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
set enable_seqscan = off
as $$
declare
    v_builds uuid[] := array(select b.id from public.builds as b where b.user_id = p_user_id);
    v_count integer;
    v_done boolean := true;
begin
    delete from public.build_view_cooldowns as x where x.ctid = any (array(
        select y.ctid from public.build_view_cooldowns as y where y.build_id = any (v_builds) limit p_limit));
    get diagnostics v_count = row_count;
    v_done := v_done and v_count < p_limit;

    delete from public.notifications as x where x.ctid = any (array(
        select y.ctid from public.notifications as y where y.build_id = any (v_builds) limit p_limit));
    get diagnostics v_count = row_count;
    v_done := v_done and v_count < p_limit;

    delete from public.notifications as x where x.ctid = any (array(
        select y.ctid from public.notifications as y where y.recipient_id = p_user_id limit p_limit));
    get diagnostics v_count = row_count;
    v_done := v_done and v_count < p_limit;

    delete from public.comments as x where x.ctid = any (array(
        select y.ctid from public.comments as y where y.build_id = any (v_builds) limit p_limit));
    get diagnostics v_count = row_count;
    v_done := v_done and v_count < p_limit;

    delete from public.comments as x where x.ctid = any (array(
        select y.ctid from public.comments as y where y.user_id = p_user_id limit p_limit));
    get diagnostics v_count = row_count;

    return v_done and v_count < p_limit;
end;
$$;

-- Call only once clear_account_engagement() has returned true.
create function public.delete_account_content(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
set enable_seqscan = off
as $$
begin
    delete from public.project_drafts as pd where pd.user_id = p_user_id;
    delete from public.builds as b where b.user_id = p_user_id;
    update public.build_revisions as br set user_id = null where br.user_id = p_user_id;
    delete from public.profiles as pr where pr.id = p_user_id;
end;
$$;

create or replace function public.self_delete_account(
    p_challenge_token uuid
)
returns table(job_id uuid, storage_paths text[])
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_user_id uuid := auth.uid();
    v_consumed_user_id uuid;
    v_paths text[];
    v_job public.account_deletion_jobs;
begin
    if v_user_id is null then
        raise exception 'You must be signed in.';
    end if;

    -- Atomic single use (0049): the missing row is the guarantee.
    delete from public.account_deletion_challenges as adc
        where adc.user_id = v_user_id
          and adc.token = p_challenge_token
          and adc.expires_at > now()
        returning adc.user_id into v_consumed_user_id;

    if v_consumed_user_id is null then
        raise exception 'Deletion authorization is invalid or has expired. Request a new one and try again.';
    end if;

    -- Waits for this account's in-flight writes and for any hold being
    -- placed. Everything below then sees their committed result.
    perform pg_advisory_xact_lock(public.account_deletion_lock_key(v_user_id));

    if public.has_active_legal_hold(v_user_id) then
        raise exception 'Your request could not be completed. Contact support@specboundapp.com.';
    end if;

    v_paths := public.capture_account_files(v_user_id);

    select adj.* into v_job
    from public.account_deletion_jobs as adj
    where adj.former_user_id = v_user_id
    for update;

    if v_job.id is null then
        -- Too much to clear in one request: hide the builds now and leave
        -- the rest to the worker, which delete-account starts straight away.
        if public.clear_account_engagement(v_user_id) then
            perform public.delete_account_content(v_user_id);
        else
            update public.builds as b set visibility = 'private' where b.user_id = v_user_id;
        end if;

        -- Audit row first: once the job exists, this account cannot write.
        insert into public.moderation_actions (actor_id, action_type, target_type, target_id, note)
            values (v_user_id, 'account_deleted', 'profile', v_user_id, 'Self-service account deletion.');

        insert into public.account_deletion_jobs as adj (former_user_id, state, storage_paths)
            values (v_user_id, 'db_prepared', v_paths)
            returning adj.* into v_job;
    else
        -- A retry keeps the paths captured before their rows were deleted,
        -- adds anything new, and gets a full set of attempts again. The
        -- worker clears any content that is left. A live claim is left alone.
        update public.account_deletion_jobs as adj
            set state = 'db_prepared',
                storage_paths = (
                    select coalesce(array_agg(distinct p order by p), '{}')
                    from unnest(v_job.storage_paths || v_job.review_paths || v_paths) as p
                ),
                review_paths = '{}',
                recovery_attempts = 0,
                storage_cleanup_attempts = 0,
                next_attempt_at = now() + interval '2 minutes',
                last_error_code = null,
                completed_at = null
            where adj.id = v_job.id
            returning adj.* into v_job;
    end if;

    return query select v_job.id, v_job.storage_paths;
end;
$$;

-- ---------------------------------------------------------------------
-- Queue
-- ---------------------------------------------------------------------

drop function if exists public.claim_account_deletion_jobs(text, integer, integer, integer);
drop function if exists public.record_account_deletion_auth_result(uuid, boolean, text, integer);
drop function if exists public.record_account_deletion_storage_result(uuid, text[], text, integer);

-- Claims the job due longest, or p_job_id if given (delete-account claims
-- the job it just created without waiting for it to fall due).
create function public.claim_account_deletion_job(
    p_worker_id text,
    p_job_id uuid default null,
    p_lease_seconds integer default 120,
    p_max_attempts integer default 20
)
returns table(job_id uuid, former_user_id uuid, state text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
    v_now timestamptz := clock_timestamp();
    v_lease_start timestamptz := v_now - make_interval(secs => p_lease_seconds);
    v_id uuid;
begin
    if coalesce(p_worker_id, '') = '' then
        raise exception 'A worker id is required.';
    end if;

    -- A worker that dies never reports back, so running out is noticed here.
    update public.account_deletion_jobs
        set state = 'failed',
            last_error_code = 'attempts_exhausted',
            claimed_at = null,
            claimed_by = null
        where id in (
            select adj.id from public.account_deletion_jobs as adj
            where ((adj.state = 'db_prepared' and adj.recovery_attempts >= p_max_attempts)
                   or (adj.state = 'auth_deleted' and adj.storage_cleanup_attempts >= p_max_attempts))
              and (adj.claimed_at is null or adj.claimed_at < v_lease_start)
            for update skip locked
        );

    select adj.id into v_id
    from public.account_deletion_jobs as adj
    where adj.state in ('db_prepared', 'auth_deleted')
      and (adj.claimed_at is null or adj.claimed_at < v_lease_start)
      and (adj.id = p_job_id or (p_job_id is null and adj.next_attempt_at <= v_now))
      and not public.has_active_legal_hold(adj.former_user_id)
    order by adj.next_attempt_at, adj.created_at
    limit 1
    for update skip locked;

    if v_id is null then
        return;
    end if;

    -- Counted and backed off now, so a crash costs an attempt as well.
    return query
    update public.account_deletion_jobs as adj
        set claimed_at = v_now,
            claimed_by = p_worker_id,
            recovery_attempts = adj.recovery_attempts + (adj.state = 'db_prepared')::integer,
            storage_cleanup_attempts = adj.storage_cleanup_attempts + (adj.state = 'auth_deleted')::integer,
            next_attempt_at = v_now + make_interval(mins => least(
                360,
                (2 ^ least(9, 1 + case adj.state
                    when 'db_prepared' then adj.recovery_attempts
                    else adj.storage_cleanup_attempts
                end))::integer
            ))
        where adj.id = v_id
        returning adj.id, adj.former_user_id, adj.state;
end;
$$;

-- Internal. Takes the account lock, then the job row, and returns the job
-- only while p_worker_id still holds it.
create function public.lock_claimed_account_deletion_job(p_job_id uuid, p_worker_id text)
returns public.account_deletion_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid;
    v_job public.account_deletion_jobs;
begin
    select adj.former_user_id into v_user_id
    from public.account_deletion_jobs as adj
    where adj.id = p_job_id;

    if v_user_id is null then
        return null;
    end if;

    perform pg_catalog.pg_advisory_xact_lock(public.account_deletion_lock_key(v_user_id));

    select adj.* into v_job
    from public.account_deletion_jobs as adj
    where adj.id = p_job_id
      and adj.claimed_by = p_worker_id
      and adj.claimed_at is not null
    for update;

    return v_job;
end;
$$;

-- Internal. A hold pauses a job; it is not a failed attempt.
create function public.pause_held_account_deletion_job(p_job_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
    update public.account_deletion_jobs as adj
        set recovery_attempts = adj.recovery_attempts
                - (adj.state = 'db_prepared' and adj.recovery_attempts > 0)::integer,
            storage_cleanup_attempts = adj.storage_cleanup_attempts
                - (adj.state = 'auth_deleted' and adj.storage_cleanup_attempts > 0)::integer,
            next_attempt_at = clock_timestamp(),
            claimed_at = null,
            claimed_by = null
        where adj.id = p_job_id;
$$;

-- Immediately before the Auth Admin call. 'proceed', 'more' (content is
-- still being cleared; call again), 'auth_deleted' (the user is already
-- gone; continue with files), 'held' or 'lost'.
create function public.begin_account_deletion_auth(p_job_id uuid, p_worker_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_job public.account_deletion_jobs;
    v_paths text[];
begin
    v_job := public.lock_claimed_account_deletion_job(p_job_id, p_worker_id);

    if v_job.id is null or v_job.state <> 'db_prepared' then
        return 'lost';
    end if;

    if public.has_active_legal_hold(v_job.former_user_id) then
        perform public.pause_held_account_deletion_job(v_job.id);
        return 'held';
    end if;

    if not public.clear_account_engagement(v_job.former_user_id) then
        -- Progress earns back attempts. It ends: the builds are private, so
        -- nobody else can add to them.
        update public.account_deletion_jobs as adj
            set claimed_at = clock_timestamp(),
                recovery_attempts = 1
            where adj.id = v_job.id;
        return 'more';
    end if;

    v_paths := public.capture_account_files(v_job.former_user_id);
    perform public.delete_account_content(v_job.former_user_id);

    update public.account_deletion_jobs as adj
        set storage_paths = (
                select coalesce(array_agg(distinct p order by p), '{}')
                from unnest(v_job.storage_paths || v_paths) as p
            ),
            claimed_at = clock_timestamp()
        where adj.id = v_job.id;

    if not exists (select 1 from auth.users as u where u.id = v_job.former_user_id) then
        return public.finish_account_deletion_auth(p_job_id, p_worker_id);
    end if;

    return 'proceed';
end;
$$;

-- After the Auth Admin call, whatever it returned. The auth.users row
-- decides the outcome; p_error_code is only recorded. 'auth_deleted' keeps
-- the claim so the worker can go on to files. Otherwise the claim ends:
-- 'retry', 'failed', 'held' or 'lost'.
create function public.finish_account_deletion_auth(
    p_job_id uuid,
    p_worker_id text,
    p_error_code text default null,
    p_max_attempts integer default 20
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_job public.account_deletion_jobs;
begin
    v_job := public.lock_claimed_account_deletion_job(p_job_id, p_worker_id);

    if v_job.id is null or v_job.state <> 'db_prepared' then
        return 'lost';
    end if;

    if not exists (select 1 from auth.users as u where u.id = v_job.former_user_id) then
        update public.account_deletion_jobs as adj
            set state = 'auth_deleted',
                last_error_code = null,
                claimed_at = clock_timestamp()
            where adj.id = v_job.id;
        return 'auth_deleted';
    end if;

    if public.has_active_legal_hold(v_job.former_user_id) then
        perform public.pause_held_account_deletion_job(v_job.id);
        return 'held';
    end if;

    update public.account_deletion_jobs as adj
        set state = case when adj.recovery_attempts >= p_max_attempts then 'failed' else adj.state end,
            last_error_code = coalesce(p_error_code, 'auth_user_still_present'),
            claimed_at = null,
            claimed_by = null
        where adj.id = v_job.id
        returning adj.* into v_job;

    return case when v_job.state = 'failed' then 'failed' else 'retry' end;
end;
$$;

-- The one place that decides what the service role may remove. Outcomes:
--   'batch'  remove exactly these paths, then ask again
--   'done'   nothing of this account's is left; the job is complete
--   'review' only files needing a person are left; the job is 'failed'
--   'held' / 'lost'  stop
-- Must stay fast however many rows someone else has added, or they could
-- stall another account's cleanup at the API's 8-second limit. A plan cached
-- while the tables were small would read them whole for every file, so each
-- call is planned afresh, and whole-table reads are ruled out where an index
-- will do.
create function public.next_account_deletion_storage_batch(
    p_job_id uuid,
    p_worker_id text,
    p_limit integer default 100
)
returns table(outcome text, paths text[])
language plpgsql
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
set enable_seqscan = off
as $$
declare
    v_job public.account_deletion_jobs;
    v_ok text[];
    v_review text[];
    v_foreign integer;
    v_foreign_total integer := 0;
    v_listed text[];
    v_user_id uuid;
    v_limit integer := greatest(1, least(coalesce(p_limit, 100), 1000));
begin
    v_job := public.lock_claimed_account_deletion_job(p_job_id, p_worker_id);

    if v_job.id is null or v_job.state <> 'auth_deleted' then
        return query select 'lost'::text, '{}'::text[];
        return;
    end if;

    if public.has_active_legal_hold(v_job.former_user_id) then
        perform public.pause_held_account_deletion_job(v_job.id);
        return query select 'held'::text, '{}'::text[];
        return;
    end if;

    v_user_id := v_job.former_user_id;
    v_listed := v_job.storage_paths || v_job.review_paths;

    for v_pass in 1..2 loop
        -- Only objects that still exist are considered, so a removed one
        -- drops out by itself.
        --
        -- By now this account's drafts and builds are gone and it cannot add
        -- more, so any reference left is someone else's. That counts drafts,
        -- builds and revisions, which make an account show the file. It leaves out profiles.
        -- avatar_path, which is free text and grants nothing, and it never
        -- applies to the account's own avatar folder, which only it can
        -- write. Either would let anyone block a stranger's deletion.
        select
            coalesce(array_agg(c.name order by c.position) filter (where c.verdict = 'ok'), '{}'),
            coalesce(array_agg(c.name order by c.name) filter (where c.verdict = 'review'), '{}'),
            count(*) filter (where c.verdict = 'foreign')
        into v_ok, v_review, v_foreign
        from (
            select so.name, listed.position,
                case
                    when so.owner_id is null then 'review'
                    when so.owner_id <> v_user_id::text then 'foreign'
                    when starts_with(so.name, 'avatars/' || v_user_id::text || '/') then 'ok'
                    when exists (
                        select 1 from public.project_media as pm where pm.storage_path = so.name
                    ) or exists (
                        select 1 from public.revision_media as rm where rm.storage_path = so.name
                    ) or exists (
                        select 1 from public.builds as b
                        where (case when b.image_url ~ '^https?://[^/]+/storage/v1/object/(public|sign|authenticated)/project-images/'
                            then split_part(regexp_replace(b.image_url, '^https?://[^/]+/storage/v1/object/(public|sign|authenticated)/project-images/', ''), '?', 1)
                            else b.image_url end) = so.name
                    ) then 'review'
                    else 'ok'
                end as verdict
            from (
                select p.path, min(p.position) as position
                from unnest(v_listed) with ordinality as p(path, position)
                group by p.path
            ) as listed
            join storage.objects as so
              on so.bucket_id = 'project-images' and so.name = listed.path
        ) as c;

        v_foreign_total := v_foreign_total + v_foreign;
        exit when cardinality(v_ok) > 0 or v_pass = 2;

        -- Before calling a job finished, look once for anything the account
        -- owns that was never listed. This reads the whole table, so it is
        -- not done for every batch.
        select v_review || coalesce(array_agg(so.name order by so.name), '{}')
        into v_listed
        from storage.objects as so
        where so.bucket_id = 'project-images'
          and so.owner_id = v_user_id::text
          and so.name <> all (v_review);
    end loop;

    update public.account_deletion_jobs as adj
        set -- Rotated, so a file that cannot be removed does not hold up the rest.
            storage_paths = v_ok[v_limit + 1:] || v_ok[1:v_limit],
            review_paths = v_review,
            foreign_path_count = adj.foreign_path_count + v_foreign_total,
            -- Real progress earns back attempts; it can only ever shrink.
            storage_cleanup_attempts = case
                when cardinality(v_ok) > 0
                     and cardinality(v_ok) < cardinality(v_job.storage_paths) then 1
                else adj.storage_cleanup_attempts
            end,
            state = case
                when cardinality(v_ok) > 0 then adj.state
                when cardinality(v_review) > 0 then 'failed'
                else 'storage_cleaned'
            end,
            last_error_code = case
                when cardinality(v_ok) = 0 and cardinality(v_review) > 0 then 'storage_review_required'
                else null
            end,
            completed_at = case
                when cardinality(v_ok) = 0 and cardinality(v_review) = 0 then clock_timestamp()
            end,
            claimed_at = case when cardinality(v_ok) > 0 then clock_timestamp() end,
            claimed_by = case when cardinality(v_ok) > 0 then adj.claimed_by end
        where adj.id = v_job.id;

    return query select
        case
            when cardinality(v_ok) > 0 then 'batch'
            when cardinality(v_review) > 0 then 'review'
            else 'done'
        end,
        v_ok[1:v_limit];
end;
$$;

-- Ends a slice that did not finish. Without an error the job
-- goes to the back of the queue; with one it keeps the claim's back-off.
create function public.release_account_deletion_job(
    p_job_id uuid,
    p_worker_id text,
    p_error_code text default null,
    p_max_attempts integer default 20
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_job public.account_deletion_jobs;
begin
    v_job := public.lock_claimed_account_deletion_job(p_job_id, p_worker_id);

    if v_job.id is null or v_job.state not in ('db_prepared', 'auth_deleted') then
        return 'lost';
    end if;

    update public.account_deletion_jobs as adj
        set state = case
                when p_error_code is not null and adj.storage_cleanup_attempts >= p_max_attempts then 'failed'
                else adj.state
            end,
            next_attempt_at = case when p_error_code is null then clock_timestamp() else adj.next_attempt_at end,
            last_error_code = p_error_code,
            claimed_at = null,
            claimed_by = null
        where adj.id = v_job.id
        returning adj.* into v_job;

    return v_job.state;
end;
$$;

-- ---------------------------------------------------------------------
-- Operations
-- ---------------------------------------------------------------------

-- Whether a recovery run has anything to do; the schedule asks before
-- sending the secret.
create function public.account_deletion_work_due()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.account_deletion_jobs as adj
        where adj.state in ('db_prepared', 'auth_deleted')
          and adj.next_attempt_at <= now()
          and (adj.claimed_at is null or adj.claimed_at < now() - interval '2 minutes')
          and not public.has_active_legal_hold(adj.former_user_id)
    );
$$;

-- Counts only, no account ids. needs_attention is the alert condition.
create function public.account_deletion_health()
returns table(
    active integer,
    held integer,
    failed integer,
    review_required integer,
    overdue integer,
    needs_attention boolean
)
language sql
stable
security definer
set search_path = ''
as $$
    with jobs as (
        select adj.*,
            adj.state in ('db_prepared', 'auth_deleted') as is_active,
            public.has_active_legal_hold(adj.former_user_id) as is_held
        from public.account_deletion_jobs as adj
        where adj.state <> 'storage_cleaned'
    ),
    counts as (
        select
            (count(*) filter (where is_active and not is_held))::integer as active,
            (count(*) filter (where is_active and is_held))::integer as held,
            (count(*) filter (where state = 'failed'))::integer as failed,
            (count(*) filter (where cardinality(review_paths) > 0))::integer as review_required,
            (count(*) filter (where is_active and not is_held
                              and created_at < now() - interval '24 hours'))::integer as overdue
        from jobs
    )
    select c.active, c.held, c.failed, c.review_required, c.overdue,
           c.failed > 0 or c.overdue > 0
    from counts as c;
$$;

-- Puts a 'failed' job back in the queue once an operator has dealt with the
-- cause (docs/OPERATIONS.md §10.16). Every ownership and hold check still
-- applies, so this cannot force anything through.
create function public.requeue_account_deletion_job(p_job_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_state text;
begin
    update public.account_deletion_jobs as adj
        set -- Never straight to files: content may be left even if the Auth
            -- user is gone, and begin_account_deletion_auth() handles both.
            state = 'db_prepared',
            recovery_attempts = 0,
            storage_cleanup_attempts = 0,
            next_attempt_at = now(),
            last_error_code = null,
            claimed_at = null,
            claimed_by = null
        where adj.id = p_job_id and adj.state = 'failed'
        returning adj.state into v_state;

    if v_state is null then
        raise exception 'No failed deletion job with that id.';
    end if;

    return v_state;
end;
$$;

-- ---------------------------------------------------------------------
-- Privileges. Roles are named because this project's default privileges
-- have granted EXECUTE to them directly in the past (0033, 0038).
-- ---------------------------------------------------------------------

revoke all on function
    public.account_deletion_lock_key(uuid),
    public.has_active_legal_hold(uuid),
    public.guard_auth_user_deletion(),
    public.guard_account_deletion_storage(),
    public.guard_writes_during_account_deletion(),
    public.enforce_draft_cover(),
    public.capture_account_files(uuid),
    public.clear_account_engagement(uuid, integer),
    public.delete_account_content(uuid),
    public.lock_claimed_account_deletion_job(uuid, text),
    public.pause_held_account_deletion_job(uuid),
    public.claim_account_deletion_job(text, uuid, integer, integer),
    public.begin_account_deletion_auth(uuid, text),
    public.finish_account_deletion_auth(uuid, text, text, integer),
    public.next_account_deletion_storage_batch(uuid, text, integer),
    public.release_account_deletion_job(uuid, text, text, integer),
    public.account_deletion_work_due(),
    public.account_deletion_health(),
    public.requeue_account_deletion_job(uuid)
from public, anon, authenticated, service_role;

grant execute on function
    public.claim_account_deletion_job(text, uuid, integer, integer),
    public.begin_account_deletion_auth(uuid, text),
    public.finish_account_deletion_auth(uuid, text, text, integer),
    public.next_account_deletion_storage_batch(uuid, text, integer),
    public.release_account_deletion_job(uuid, text, text, integer),
    public.account_deletion_health(),
    public.requeue_account_deletion_job(uuid)
to service_role;

revoke all on function public.self_delete_account(uuid) from public, anon, service_role;
grant execute on function public.self_delete_account(uuid) to authenticated;

revoke all on function public.place_legal_hold(uuid, text) from public, anon, service_role;
grant execute on function public.place_legal_hold(uuid, text) to authenticated;

commit;
