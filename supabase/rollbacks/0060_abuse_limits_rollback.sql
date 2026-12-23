-- Rollback for: 0060_abuse_limits
--
-- Visits that were forgotten in the meantime do not come back. Nothing needs
-- them.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

drop trigger limit_account_details on auth.users;
drop trigger limit_uploads on storage.objects;
drop function public.limit_account_details(), public.limit_uploads();
drop function public.limit_writes() cascade; -- with its triggers
drop function public.json_size(jsonb);
drop table public.write_counts;

-- As 0031 left it.
create or replace function public.create_notification(
    p_recipient_id uuid,
    p_actor_id uuid,
    p_type text,
    p_build_id uuid default null,
    p_comment_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if p_recipient_id = p_actor_id then
        return; -- never notify users about their own actions
    end if;

    insert into public.notifications (recipient_id, actor_id, type, build_id, comment_id)
    values (p_recipient_id, p_actor_id, p_type, p_build_id, p_comment_id);
end;
$$;

-- As 0019 left it.
create or replace function public.record_build_view(
    p_build_id uuid,
    p_anon_id uuid default null
)
returns table(views integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_build public.builds;
    v_viewer_key text;
    v_last timestamptz;
    v_is_owner boolean;
begin
    select * into v_build from public.builds where id = p_build_id;

    if v_build is null then
        raise exception 'Project not found.';
    end if;

    v_is_owner := auth.uid() is not null and v_build.user_id = auth.uid();

    if v_build.visibility = 'public' then
        v_viewer_key := case
            when auth.uid() is not null then 'user:' || auth.uid()::text
            when p_anon_id is not null then 'anon:' || p_anon_id::text
            else null
        end;

        -- Skip entirely for the owner's own views, and for a caller we
        -- have no identity for at all (no session, no anon id supplied).
        if v_viewer_key is not null and not v_is_owner then
            select last_viewed_at into v_last
                from public.build_view_cooldowns
                where build_id = p_build_id and viewer_key = v_viewer_key
                for update;

            if v_last is null or v_last < now() - interval '30 minutes' then
                insert into public.build_view_cooldowns (build_id, viewer_key, last_viewed_at)
                values (p_build_id, v_viewer_key, now())
                on conflict (build_id, viewer_key)
                    do update set last_viewed_at = excluded.last_viewed_at;

                -- Fixed: qualified as b.views (was the bare `views`,
                -- ambiguous against the returns table(views integer) OUT
                -- parameter — see Issue 1 above).
                update public.builds b
                    set views = coalesce(b.views, 0) + 1
                    where b.id = p_build_id;
            end if;
        end if;

        return query
            select coalesce(
                (select b.views from public.builds b where b.id = p_build_id),
                0
            );
    elsif v_is_owner then
        -- Private build, owner asking: never increments, but the owner
        -- may see their own count.
        return query
            select coalesce(
                (select b.views from public.builds b where b.id = p_build_id),
                0
            );
    else
        -- Private build, not the owner: never increments, and the count
        -- is not revealed — see Issue 2 above.
        return query select null::integer;
    end if;
end;
$$;

commit;
