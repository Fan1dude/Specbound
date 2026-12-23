-- Migration: 0053_capture_full_avatar_namespace
-- Milestone: none — Launch Readiness self-service account deletion,
-- fifth security-review fix (the second REAL BUG found by real browser/
-- HTTP end-to-end testing, not static review or SQL-only tests). Status:
-- PROPOSED — not yet applied. Depends on 0000-0052 being applied first.
--
-- Purpose: fixes a real, observed data-leak bug in
-- `self_delete_account(uuid)`'s Storage-path capture. Real local
-- browser/HTTP E2E testing of a full account deletion found that only
-- 1 of 4 real avatar objects was ever removed:
--
--   Before deletion, avatar upload created four real project-images
--   objects: avatars/<uid>/32.jpg, 64.jpg, 200.jpg, 500.jpg.
--   After a "successful" deletion (account_deletion_jobs reached
--   storage_cleaned, storage_paths = {}, storage_cleanup_attempts = 1):
--   avatars/<uid>/32.jpg, 64.jpg, and 200.jpg remained in Storage.
--   Only 500.jpg was removed.
--
-- Root cause, confirmed directly against the actual upload code
-- (js/services/imageService.js): `uploadAvatar()` resizes and uploads
-- FOUR real objects per avatar — `avatarStoragePath(userId, size)` for
-- `size` in `[500, 200, 64, 32]` — but returns, and
-- `js/repositories/profileRepository.js` persists onto
-- `profiles.avatar_path`, ONLY the path of the single CANONICAL 500px
-- variant. The other three are real, live Storage objects that no
-- database column anywhere ever references. `self_delete_account()`'s
-- own Storage-path capture query (0049, unchanged through 0052) read
-- `profiles.avatar_path` — one column, one path — as its ENTIRE source
-- of avatar paths. It correctly captured and removed the one path it
-- knew about, and correctly reported the job complete once THAT one
-- path was gone (0050's own `record_account_deletion_storage_result()`
-- completion logic is not at fault here and is unchanged by this
-- migration — see below) — but "every path it knew about" was never
-- "every path that actually exists." This is a genuine gap in what gets
-- captured, not a bug in how captured paths are processed or how
-- completion is decided.
--
-- THE FIX: capture the avatar branch of the Storage-path union by
-- querying `storage.objects` directly for every real object under the
-- user's own avatar namespace (`avatars/<user id>/`), instead of
-- reading a single denormalized column. This is authoritative by
-- construction — it finds whatever ACTUALLY exists in Storage at
-- capture time, not whatever a database column happens to remember —
-- and requires no knowledge of which sizes exist today: a future size
-- variant, or any other object ever placed under that same per-user
-- prefix, is covered automatically, with no code change needed if the
-- set of sizes ever changes again.
--
--   `starts_with(so.name, 'avatars/' || v_user_id::text || '/')` is
--   used instead of a `LIKE` pattern — no escaping concerns (a
--   canonical UUID's text form contains no `%`/`_` wildcard
--   characters, but `starts_with()` states the intent directly rather
--   than relying on that fact), and it is the exact reason this cannot
--   touch another user's objects: the prefix is always this specific
--   caller's own `auth.uid()`-derived id, not a caller-supplied value,
--   and a UUID's fixed 36-character form means no other real user id
--   can ever be a proper prefix-extension of this one. `bucket_id =
--   'project-images'` is also required, so nothing outside that one
--   bucket is ever considered.
--
--   `profiles.avatar_path`/`avatar_url` are no longer read for
--   Storage-path-capture purposes AT ALL — the profile row is still
--   deleted exactly as before, immediately after capture, unchanged;
--   only what determines the Storage cleanup work list changes. This is
--   also strictly more robust than the column it replaces: it will
--   correctly capture every real avatar object even for an account
--   whose `avatar_path` was somehow never written, is stale, or points
--   at a since-overwritten path — none of which this migration's own
--   fix depends on being correct or even present.
--
--   `record_account_deletion_storage_result()` (0050) — NOT modified,
--   and does not need to be: it already refuses to report
--   `storage_cleaned` while any path remains (its own `coalesce(array_length(...),
--   1), 0) = 0` completion gate, unchanged since 0050). The observed bug
--   was never "completion is reported too eagerly given what was
--   captured" — it was "capture found the wrong, smaller set of paths
--   in the first place." Fixing capture is the correct, minimal,
--   correctly-scoped fix; 0050's own file is untouched.
--
--   Retry/idempotency — unchanged, and correctly so: the retry branch
--   (fixed in 0052 for the unrelated column-ambiguity bug) still simply
--   re-reads `adj.storage_paths` from the existing job row on a second
--   call, never re-running capture. This migration only changes what
--   gets written into that column on the FIRST call for a given
--   account; once captured (correctly, now including all four
--   variants), the already-correct retry behavior carries it forward
--   unchanged.
--
--   `revision_media`/`project_media` (build/draft gallery media) were
--   reviewed for the SAME class of bug, as required by this review, and
--   found NOT affected — see this migration's own report for the full
--   reasoning (in short: `uploadGalleryImage()`,
--   js/services/imageService.js, uploads exactly ONE Storage object per
--   `(draftId, mediaId)` pair, and `addMedia()` inserts exactly one
--   `revision_media`/`project_media` row per uploaded object — there is
--   no "one primary field, several real physical variants" pattern
--   there the way `uploadAvatar()`'s four-size pipeline has; the
--   existing JOIN-based capture query already enumerates every such row
--   correctly). Not modified by this migration.
--
-- Touches: `public.self_delete_account(uuid)` only — same signature,
-- same `RETURNS TABLE(job_id uuid, storage_paths text[])` shape, same
-- grants; only the avatar branch of the Storage-path capture UNION ALL
-- changes. Does not modify `0049`-`0052`'s own files, does not touch
-- `account_deletion_jobs`'s schema, and does not touch any `0050`
-- function.
--
-- Rollback: see 0053_capture_full_avatar_namespace_rollback.sql in
-- supabase/rollbacks/. Restores `0052`'s function body verbatim —
-- explicitly disclosed in that file's own header as reintroducing this
-- exact "only the canonical avatar variant is captured/removed" gap,
-- leaving the other size variants permanently orphaned in Storage for
-- every future self-deletion. No data-loss guard is needed (this
-- migration never drops or alters any column, row, or table — only a
-- function body).

begin;

create or replace function public.self_delete_account(
    p_challenge_token uuid
)
returns table(job_id uuid, storage_paths text[])
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_user_id uuid;
    v_job_id uuid;
    v_paths text[];
    v_existing_job_id uuid;
    v_consumed_user_id uuid;
begin
    v_user_id := auth.uid();

    if v_user_id is null then
        raise exception 'You must be signed in.';
    end if;

    -- Atomic single-use consumption — the row's absence afterward IS
    -- the guarantee; no separate flag, no check-then-update window. A
    -- missing/expired/foreign/already-consumed token all fail
    -- identically, checked before the legal-hold query below so this
    -- rejection never implies anything about hold status either way.
    delete from public.account_deletion_challenges as adc
        where adc.user_id = v_user_id
          and adc.token = p_challenge_token
          and adc.expires_at > now()
        returning adc.user_id into v_consumed_user_id;

    if v_consumed_user_id is null then
        raise exception 'Deletion authorization is invalid or has expired. Request a new one and try again.';
    end if;

    -- Legal hold — checked first among the account-state checks, before
    -- any other read or write. Never distinguishes this failure from
    -- any other in the message text.
    if exists (
        select 1 from public.legal_holds as lh
        where lh.user_id = v_user_id and lh.released_at is null
    ) then
        raise exception 'Your request could not be completed. Contact support@specboundapp.com.';
    end if;

    -- Security-review fix over 0048's original ordering: which branch
    -- runs is decided BEFORE any capture/delete happens, and on a
    -- retry, the storage-path capture query is never re-run at all —
    -- see the retry branch's own comment below for why re-running it
    -- would silently lose the originally-captured paths.
    select adj.id into v_existing_job_id
    from public.account_deletion_jobs as adj
    where adj.former_user_id = v_user_id;

    if v_existing_job_id is null then
        -- First call for this account: capture Storage paths BEFORE
        -- any delete below, in the same transaction, so the answer can
        -- never observe a state the deletes have already changed —
        -- same ordering rule 0043_delete_build.sql's own header already
        -- establishes for the identical reason.
        --
        -- Avatar branch (fixed by 0053 — see that migration's own
        -- header): enumerates every REAL object under this user's own
        -- avatar namespace directly from storage.objects, rather than
        -- reading the single canonical path profiles.avatar_path
        -- stores. uploadAvatar() (js/services/imageService.js) writes
        -- FOUR real objects per upload (500/200/64/32px) — only the
        -- 500px path was ever recorded in profiles.avatar_path, so the
        -- pre-0053 version of this query missed the other three.
        select coalesce(array_agg(distinct all_paths.p) filter (where all_paths.p is not null), '{}')
        into v_paths
        from (
            select so.name as p
            from storage.objects as so
            where so.bucket_id = 'project-images'
              and starts_with(so.name, 'avatars/' || v_user_id::text || '/')

            union all

            select rm.storage_path as p
            from public.revision_media as rm
            join public.build_revisions as br on br.id = rm.revision_id
            join public.builds as b on b.id = br.build_id
            where b.user_id = v_user_id

            union all

            select pm.storage_path as p
            from public.project_media as pm
            join public.project_drafts as pd on pd.id = pm.draft_id
            where pd.user_id = v_user_id
        ) as all_paths;

        -- builds -> cascades to build_revisions/revision_media/
        -- comments/likes/saved_builds/build_view_cooldowns/
        -- notifications for those builds specifically (pre-existing
        -- FKs, unrelated to 0044).
        delete from public.builds as b
            where b.user_id = v_user_id;

        -- Any build_revisions row this account authored on a build it
        -- does NOT own — clear, never delete (see 0049's own header).
        -- SET's own target column list is always bare per Postgres
        -- grammar (`set user_id = null`, not `set br.user_id = null`)
        -- — not an inconsistency with the qualification elsewhere.
        update public.build_revisions as br
            set user_id = null
            where br.user_id = v_user_id;

        -- No automatic FK does this on production (0044) — explicit,
        -- prevents recreating the known orphan-profile condition
        -- (docs/OPERATIONS.md §10.12).
        delete from public.profiles as pr
            where pr.id = v_user_id;

        insert into public.account_deletion_jobs as adj (former_user_id, state, storage_paths)
            values (v_user_id, 'db_prepared', v_paths)
            returning adj.id into v_job_id;

        insert into public.moderation_actions (actor_id, action_type, target_type, target_id, note)
            values (v_user_id, 'account_deleted', 'profile', v_user_id, 'Self-service account deletion.');
    else
        -- Retry (an earlier successful call already committed builds/
        -- profiles being gone, per the job row's existence): reuse the
        -- job's already-captured paths — unchanged by this migration,
        -- see this migration's own header for why that remains
        -- correct.
        select adj.storage_paths into v_paths
        from public.account_deletion_jobs as adj
        where adj.id = v_existing_job_id;

        update public.account_deletion_jobs as adj
            set state = 'db_prepared'
            where adj.id = v_existing_job_id;

        v_job_id := v_existing_job_id;
    end if;

    return query select v_job_id, v_paths;
end;
$$;

-- Nobody may call this version; 0054 replaces it and is the first to grant
-- access. So a push that stops before 0054 leaves nothing unsafe callable.
revoke all on function public.self_delete_account(uuid) from public, anon, authenticated, service_role;

commit;
