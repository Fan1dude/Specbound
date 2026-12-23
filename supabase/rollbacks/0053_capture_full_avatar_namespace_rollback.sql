-- Rollback for: 0053_capture_full_avatar_namespace
--
-- WARNING — this restores `self_delete_account(uuid)`'s `0052` function
-- body VERBATIM, which is KNOWN, CONFIRMED to under-capture avatar
-- Storage paths: real local browser/HTTP end-to-end testing found that
-- of four real avatar objects a single upload creates
-- (avatars/<uid>/32.jpg, 64.jpg, 200.jpg, 500.jpg), only the one
-- recorded in `profiles.avatar_path` (the 500px canonical variant) is
-- ever captured, removed, and reflected in `account_deletion_jobs`.
-- The other three are silently left behind in Storage, permanently,
-- for every account deletion this restored version processes, even
-- though `account_deletion_jobs` reports `storage_cleaned`. Running
-- this rollback reintroduces that leak on purpose, only because that is
-- what "restore the prior state" honestly means here — there is no
-- safe partial rollback available for a single function body. Do not
-- run this rollback and leave the delete-account Edge Function pointed
-- at the restored function without either re-applying 0053 or fixing
-- this some other way first.
--
-- No data-loss guard is needed (unlike 0046/0047/0050's own rollbacks):
-- this migration never dropped or altered any column, row, or table —
-- only a function body — so there is nothing to lose by reverting it,
-- only a known Storage-leak bug to reintroduce, disclosed above.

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

    delete from public.account_deletion_challenges as adc
        where adc.user_id = v_user_id
          and adc.token = p_challenge_token
          and adc.expires_at > now()
        returning adc.user_id into v_consumed_user_id;

    if v_consumed_user_id is null then
        raise exception 'Deletion authorization is invalid or has expired. Request a new one and try again.';
    end if;

    if exists (
        select 1 from public.legal_holds as lh
        where lh.user_id = v_user_id and lh.released_at is null
    ) then
        raise exception 'Your request could not be completed. Contact support@specboundapp.com.';
    end if;

    select adj.id into v_existing_job_id
    from public.account_deletion_jobs as adj
    where adj.former_user_id = v_user_id;

    if v_existing_job_id is null then
        -- KNOWN-INCOMPLETE, restored verbatim for an honest rollback --
        -- see this file's own WARNING above. Reads only
        -- profiles.avatar_path (one path) even though a real avatar
        -- upload creates four real Storage objects.
        select coalesce(array_agg(distinct all_paths.p) filter (where all_paths.p is not null), '{}')
        into v_paths
        from (
            select pr.avatar_path as p from public.profiles as pr where pr.id = v_user_id and pr.avatar_path is not null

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

        delete from public.builds as b
            where b.user_id = v_user_id;

        update public.build_revisions as br
            set user_id = null
            where br.user_id = v_user_id;

        delete from public.profiles as pr
            where pr.id = v_user_id;

        insert into public.account_deletion_jobs as adj (former_user_id, state, storage_paths)
            values (v_user_id, 'db_prepared', v_paths)
            returning adj.id into v_job_id;

        insert into public.moderation_actions (actor_id, action_type, target_type, target_id, note)
            values (v_user_id, 'account_deleted', 'profile', v_user_id, 'Self-service account deletion.');
    else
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

-- Fails closed: 0054's review found every version of this function before
-- 0054 unsafe (a user could have another user's files deleted), so the
-- restored one is kept for reference but nobody may call it.
revoke all on function public.self_delete_account(uuid) from public, anon, authenticated, service_role;

commit;
