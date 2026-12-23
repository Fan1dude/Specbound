-- Rollback for: 0057_account_deletion_gaps
--
-- Restores 0054's clear_account_engagement() and 0022's check, and with them
-- both gaps: a deleted account leaves its view history behind, and one that
-- reviewed a component submission cannot be deleted. Deleted rows are not
-- restored.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

create or replace function public.clear_account_engagement(p_user_id uuid, p_limit integer default 5000)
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

drop index public.build_view_cooldowns_viewer_key_idx;

-- "not valid": rows whose moderator has been deleted since are left alone.
alter table public.component_submissions
    drop constraint component_submissions_status_consistency,
    add constraint component_submissions_status_consistency check (
        (status = 'pending' and resolved_component_id is null and moderator_id is null and reviewed_at is null)
        or (status = 'approved' and resolved_component_id is not null and moderator_id is not null and reviewed_at is not null)
        or (status = 'rejected' and resolved_component_id is null and moderator_id is not null and reviewed_at is not null)
    ) not valid;

commit;
