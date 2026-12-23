-- Migration: 0057_account_deletion_gaps
-- Status: see migrations.md.
--
-- Two gaps in account deletion (0054):
--   * build_view_cooldowns keeps when a signed-in person last viewed each
--     build, under 'user:<account id>'. That is text, not a foreign key, so
--     those rows outlived the account. Clearing an account now removes them,
--     for self-service and manual deletions alike. Rows left by accounts
--     deleted earlier go too, except under a legal hold.
--   * An account that had approved or rejected a component submission could
--     not be deleted. The row had to name its moderator, so emptying that
--     field was refused and the deletion stopped halfway: content gone,
--     account still there. A reviewed row may now have no moderator.
--
-- Rollback: 0057_account_deletion_gaps_rollback.sql. Deleted rows are not
-- restored.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- Signed-out visitors can add rows without limit, so finding one account's
-- must not mean reading them all.
create index build_view_cooldowns_viewer_key_idx on public.build_view_cooldowns (viewer_key);

-- As in 0054, plus the second delete.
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

    -- What this account viewed: one row for each build, under its own key.
    delete from public.build_view_cooldowns as x where x.ctid = any (array(
        select y.ctid from public.build_view_cooldowns as y where y.viewer_key = 'user:' || p_user_id::text limit p_limit));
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

delete from public.build_view_cooldowns as x
where x.viewer_key like 'user:%'
  and not exists (select 1 from auth.users as u where x.viewer_key = 'user:' || u.id::text)
  and not exists (
      select 1 from public.legal_holds as lh
      where lh.released_at is null and x.viewer_key = 'user:' || lh.user_id::text
  );

-- The two review functions (0022) still always record the moderator.
alter table public.component_submissions
    drop constraint component_submissions_status_consistency,
    add constraint component_submissions_status_consistency check (
        (status = 'pending' and resolved_component_id is null and moderator_id is null and reviewed_at is null)
        or (status = 'approved' and resolved_component_id is not null and reviewed_at is not null)
        or (status = 'rejected' and resolved_component_id is null and reviewed_at is not null)
    );

commit;
