-- Migration: 0060_abuse_limits
-- Status: see migrations.md.
--
-- Limits far above what anybody does by hand:
--
-- 1. How many new rows one person can add in a time, and how long one may be.
-- 2. How many files one person can keep, how much they may hold in all, and how
--    long the details of a file and of an account may be.
-- 3. Whoever does and undoes a like, save or follow tells the other person
--    once a day.
-- 4. A visit is remembered for the 30 minutes in which it does not count
--    again, not for ever, and a build remembers 1000 at a time.
--
-- What is already stored stays, except visits older than 30 minutes: those go
-- when somebody next opens that build. Nothing shows them anywhere.
--
-- Rollback: 0060_abuse_limits_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- How many bytes a value has, for the limits below: as it is stored, or written
-- out as in an answer, whichever is more. Numbers can have up to 100 digits;
-- nothing on the site has more.
create function public.json_size(p_value jsonb)
returns integer
language sql
stable
set search_path = ''
as $$
    select case
        -- Over every limit already, so no closer look.
        when pg_column_size(p_value) > 300000 then pg_column_size(p_value)
        when exists (
            -- All at once: jsonb_path_query() gets slower with every number.
            select 1 from jsonb_array_elements(jsonb_path_query_array(p_value, 'strict $.** ? (@.type() == "number")')) as n
            where abs(n::numeric) > 1e100 or scale(n::numeric) > 100
        ) then 2147483647
        else greatest(pg_column_size(p_value), octet_length(p_value::text))
    end;
$$;

-- 1.
create table public.write_counts (
    user_id uuid not null references auth.users (id) on delete cascade,
    kind text not null,
    since timestamptz not null,
    writes integer not null,
    primary key (user_id, kind)
);

-- For the function below only: no policy, and no rights.
alter table public.write_counts enable row level security;
revoke all on public.write_counts from public, anon, authenticated;

-- As on every table, see 0054.
create trigger account_deletion_guard
    before insert or update on public.write_counts
    for each row execute function public.guard_writes_during_account_deletion();

-- Arguments: how many new rows, in which time, and the bytes that one may have.
create function public.limit_writes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user uuid := auth.uid();
    v_most integer := tg_argv[0];
    v_span interval := tg_argv[1];
    v_longest integer := tg_argv[2];
    v_size integer;
    v_writes integer;
begin
    -- The server's own work, or a visitor, whom the access rules refuse.
    if v_user is null then
        return new;
    end if;

    v_size := public.json_size(to_jsonb(new));

    -- The site shows both texts. The API answers with 413 and 429, "too large"
    -- and "too many requests".

    -- What is too long already can still be saved if, written out, it is not
    -- larger than what is stored now.
    if v_size > v_longest and (tg_op = 'INSERT' or v_size > pg_column_size(to_jsonb(old))) then
        raise exception 'This is too long to save. Please shorten it.' using errcode = 'PT413';
    end if;

    if tg_op = 'INSERT' then
        insert into public.write_counts as w (user_id, kind, since, writes)
        values (v_user, tg_table_name, now(), 1)
        on conflict (user_id, kind) do update set
            writes = case when w.since > now() - v_span then w.writes + 1 else 1 end,
            since = case when w.since > now() - v_span then w.since else now() end
        returning w.writes into v_writes;

        if v_writes > v_most then
            raise exception 'That was a lot in a short time. Please try again later.' using errcode = 'PT429';
        end if;
    end if;

    return new;
end;
$$;

do $$
declare
    v record;
begin
    for v in
        select * from (values
            ('comments', 'insert', 60, '1 hour', 20000),
            ('likes', 'insert', 300, '1 hour', 1000),
            ('saved_builds', 'insert', 300, '1 hour', 1000),
            ('follows', 'insert', 200, '1 hour', 1000),
            -- Moderators add something to these later, which must always fit.
            ('content_reports', 'insert', 20, '1 hour', 5000),
            ('feedback_submissions', 'insert', 10, '1 hour', 20000),
            ('component_submissions', 'insert', 60, '1 day', 5000),
            -- Whoever made these can also change them.
            ('saved_setup_categories', 'insert or update', 100, '1 day', 2000),
            ('project_drafts', 'insert or update', 50, '1 day', 200000),
            ('project_media', 'insert or update', 2000, '1 day', 5000),
            -- One for each picture of a published version.
            ('build_revisions', 'insert', 100, '1 day', 300000),
            ('revision_media', 'insert', 5000, '1 day', 5000)
        ) as t (name, events, most, span, longest)
    loop
        execute format(
            'create trigger limit_writes before %s on public.%I
                for each row execute function public.limit_writes(%L, %L, %L)',
            v.events, v.name, v.most, v.span, v.longest);
    end loop;
end;
$$;

-- 2. Storage saves the record with the size after the upload, in the name of
-- whoever uploaded, and removes the file again if the record is refused. To
-- replace a file, it inserts a second record, which then turns into an update.
create function public.limit_uploads()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_size bigint := coalesce((new.metadata ->> 'size')::bigint, 0);
    v_replaced bigint;
    v_files bigint;
    v_bytes bigint;
begin
    if new.owner_id is null then
        return new;
    end if;

    -- Storage passes on the text of an error with this code, and the site shows it.

    -- These details come from whoever uploads. The site's own have about 400 bytes.
    if public.json_size(jsonb_build_array(new.name, new.metadata, new.user_metadata)) > 3000 then
        raise exception 'The details of this file are too long.' using errcode = 'insufficient_privilege';
    end if;

    -- One upload of a person after the other, so that each sees the one before.
    perform pg_advisory_xact_lock(hashtextextended('limit_uploads:' || new.owner_id, 0));

    select max(f.size) filter (where f.replaced), count(*), coalesce(sum(f.size) filter (where not f.replaced), 0)
    into v_replaced, v_files, v_bytes
    from (
        select coalesce((o.metadata ->> 'size')::bigint, 0) as size,
            o.id = new.id or (o.bucket_id = new.bucket_id and o.name = new.name) as replaced
        from storage.objects as o
        where o.owner_id = new.owner_id
    ) as f;

    -- A file can always be replaced by one that is not larger.
    if v_replaced >= v_size then
        return new;
    end if;

    if v_bytes + v_size > 200000000 or (v_replaced is null and v_files >= 2000) then
        raise exception 'You have no room for more pictures. Remove some from your drafts. A picture in a published version goes only when you delete that build too.'
            using errcode = 'insufficient_privilege';
    end if;

    return new;
end;
$$;

create trigger limit_uploads
    before insert or update of name, metadata, user_metadata on storage.objects
    for each row execute function public.limit_uploads();

-- Whoever has an account can save details with it. The site's own have about 100 bytes.
create function public.limit_account_details()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_size integer := public.json_size(new.raw_user_meta_data);
begin
    if v_size > 10000 and (tg_op = 'INSERT' or v_size > pg_column_size(to_jsonb(old.raw_user_meta_data))) then
        raise exception 'These account details are too long.' using errcode = 'check_violation';
    end if;

    return new;
end;
$$;

create trigger limit_account_details
    before insert or update of raw_user_meta_data on auth.users
    for each row execute function public.limit_account_details();

revoke all on function public.json_size(jsonb), public.limit_writes(), public.limit_uploads(), public.limit_account_details()
    from public, anon, authenticated;

-- 3. As in 0031, plus the check for one from the same day.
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

    if p_type in ('like', 'save', 'follow') and exists (
        select 1 from public.notifications as n
        where n.recipient_id = p_recipient_id and n.created_at > now() - interval '1 day'
          and n.actor_id = p_actor_id and n.type = p_type and n.build_id is not distinct from p_build_id
    ) then
        return;
    end if;

    insert into public.notifications (recipient_id, actor_id, type, build_id, comment_id)
    values (p_recipient_id, p_actor_id, p_type, p_build_id, p_comment_id);
end;
$$;

-- 4. Replaces the one from 0019. The answer is the same: the number of views,
-- or null for a private build of somebody else.
create or replace function public.record_build_view(p_build_id uuid, p_anon_id uuid default null)
returns table(views integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_build public.builds;
    v_viewer_key text := coalesce('user:' || auth.uid()::text, 'anon:' || p_anon_id::text);
    v_is_owner boolean;
begin
    select * into v_build from public.builds where id = p_build_id;

    if not found then
        raise exception 'Project not found.';
    end if;

    v_is_owner := coalesce(v_build.user_id = auth.uid(), false);

    if v_build.visibility <> 'public' and not v_is_owner then
        return query select null::integer;
        return;
    end if;

    -- The owner's own visits do not count, and neither do those of somebody
    -- who sends no id at all.
    if v_build.visibility = 'public' and not v_is_owner and v_viewer_key is not null then
        -- A legal hold keeps what is known about that person.
        delete from public.build_view_cooldowns as c
        where c.build_id = p_build_id
          and c.last_viewed_at <= now() - interval '30 minutes'
          and not exists (
              select 1 from public.legal_holds as h
              where h.released_at is null and c.viewer_key = 'user:' || h.user_id::text
          );

        insert into public.build_view_cooldowns as c (build_id, viewer_key, last_viewed_at)
        select p_build_id, v_viewer_key, now()
        where (select count(*) from public.build_view_cooldowns as x where x.build_id = p_build_id) < 1000
        on conflict (build_id, viewer_key) do update set last_viewed_at = excluded.last_viewed_at
            where c.last_viewed_at <= now() - interval '30 minutes';

        if found then
            update public.builds as b set views = coalesce(b.views, 0) + 1 where b.id = p_build_id;
        end if;
    end if;

    return query select coalesce(b.views, 0) from public.builds as b where b.id = p_build_id;
end;
$$;

commit;
