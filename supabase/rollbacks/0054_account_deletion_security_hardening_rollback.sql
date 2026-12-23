-- Rollback for: 0054_account_deletion_security_hardening
--
-- Turns self-service deletion OFF. It does not restore 0053's behaviour:
-- that version let a user have another user's files deleted.
--
-- First: unschedule the recovery job
-- (supabase/schedules/account-deletion-recovery/3_rollback.sql), then
-- delete both Edge Functions. After this runs, no role can start a deletion
-- and there is no recovery RPC, so anything still deployed fails safely.
--
-- Refuses while any deletion is unfinished (the account would be stranded
-- half-deleted, and able to write again) or any legal hold is on record
-- (this removes the triggers that enforce it, and restores the foreign key
-- that would delete it). Resolve those first, as their own reviewed step.

begin;

-- If a table is busy, give up and change nothing, rather than hold up
-- every request queued behind this.
set local lock_timeout = '5s';

lock table public.account_deletion_jobs, public.legal_holds in share row exclusive mode;

do $$
begin
    if exists (select 1 from public.account_deletion_jobs where state <> 'storage_cleaned') then
        raise exception 'Cannot roll back 0054: at least one account deletion is unfinished.';
    end if;
    if exists (select 1 from public.legal_holds) then
        raise exception 'Cannot roll back 0054: legal_holds is not empty, and this rollback removes its enforcement.';
    end if;
end $$;

do $$
declare
    v_table regclass;
begin
    for v_table in
        select t.tgrelid::regclass
        from pg_trigger t
        where t.tgname = 'account_deletion_guard' and not t.tgisinternal
    loop
        execute format('drop trigger account_deletion_guard on %s', v_table);
    end loop;
end $$;

drop function public.requeue_account_deletion_job(uuid);
drop function public.account_deletion_health();
drop function public.account_deletion_work_due();
drop function public.release_account_deletion_job(uuid, text, text, integer);
drop function public.next_account_deletion_storage_batch(uuid, text, integer);
drop function public.begin_account_deletion_auth(uuid, text);
drop function public.finish_account_deletion_auth(uuid, text, text, integer);
drop function public.pause_held_account_deletion_job(uuid);
drop function public.lock_claimed_account_deletion_job(uuid, text);
drop function public.claim_account_deletion_job(text, uuid, integer, integer);
drop function public.capture_account_files(uuid);
drop function public.clear_account_engagement(uuid, integer);
drop function public.delete_account_content(uuid);
drop function public.guard_writes_during_account_deletion();
drop function public.guard_account_deletion_storage();
drop function public.guard_auth_user_deletion();

create or replace function public.self_delete_account(
    p_challenge_token uuid
)
returns table(job_id uuid, storage_paths text[])
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    raise exception 'Your request could not be completed. Contact support@specboundapp.com.';
end;
$$;

revoke all on function public.self_delete_account(uuid) from public, anon, authenticated, service_role;

-- 0046's version.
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

drop function public.has_active_legal_hold(uuid);
drop function public.account_deletion_lock_key(uuid);

alter table public.legal_holds
    add constraint legal_holds_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade;

drop index public.builds_image_path_idx;
drop index public.revision_media_storage_path_idx;
drop index public.project_media_storage_path_idx;
drop trigger enforce_draft_cover on public.project_drafts;
drop function public.enforce_draft_cover();
drop index public.notifications_comment_id_idx;
drop index public.comments_parent_comment_id_idx;
drop index public.comments_user_id_idx;
drop index public.project_drafts_cover_media_id_idx;
drop index public.project_drafts_published_build_id_idx;
drop index public.profiles_featured_build_id_idx;

drop index public.account_deletion_jobs_due_idx;

alter table public.account_deletion_jobs
    drop column foreign_path_count,
    drop column review_paths,
    drop column next_attempt_at;

commit;
