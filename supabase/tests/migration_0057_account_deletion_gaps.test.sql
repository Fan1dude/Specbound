-- Migration 0057 test —
-- supabase/tests/migration_0057_account_deletion_gaps.test.sql
--
-- Deletes an account that has left something everywhere, then looks for its
-- id in every column of every public table. A place added later that keeps
-- the id fails here until it is cleared, or listed as meant to stay.
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0057';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000057' || lpad(n::text, 2, '0'))::uuid;
$$;

-- Acts as the given user, the way PostgREST does.
create function pg_temp.act_as(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', case when p_user is null then '' else json_build_object(
        'sub', p_user, 'role', 'authenticated',
        'amr', json_build_array(json_build_object('method', 'password',
            'timestamp', extract(epoch from now())::bigint)))::text end, true);
$$;

-- Every "table.column" in public that contains this id, as a value or inside one.
create function pg_temp.places(p_user uuid) returns text[] language plpgsql as $$
declare
    v_column record;
    v_found boolean;
    v_places text[] := '{}';
begin
    for v_column in
        select c.relname, a.attname
        from pg_class c
        join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
        order by c.relname, a.attname
    loop
        execute format('select exists (select 1 from public.%I where %I::text like %L)',
            v_column.relname, v_column.attname, '%' || p_user || '%') into v_found;
        if v_found then
            v_places := v_places || (v_column.relname || '.' || v_column.attname);
        end if;
    end loop;
    return v_places;
end;
$$;

-- 1 is deleted. 2 is somebody else. 3 has viewed more than one slice holds.
insert into auth.users (id, email)
select pg_temp.uid(n), 'm0057-' || n || '@example.test' from generate_series(1, 3) n;

set local session_replication_role = replica;
insert into public.profiles (id, username, avatar_path) values
    (pg_temp.uid(1), 'm0057-one', 'avatars/' || pg_temp.uid(1) || '/a.jpg'), (pg_temp.uid(2), 'm0057-two', null)
    on conflict (id) do update set avatar_path = excluded.avatar_path;
insert into public.builds (id, user_id, title, slug, description, category, visibility)
    select pg_temp.uid(10 + n), pg_temp.uid(case n when 1 then 1 else 2 end), 'x', 'm0057-' || n, 'd', 'workstation', 'public'
    from generate_series(1, 5) n;
insert into public.build_revisions (build_id, user_id, title, update_type) values (pg_temp.uid(11), pg_temp.uid(1), 'x', 'update');
insert into public.project_drafts (user_id, title, category) values (pg_temp.uid(1), 'x', 'workstation');
insert into public.comments (id, build_id, user_id, body) values (pg_temp.uid(20), pg_temp.uid(12), pg_temp.uid(1), 'x');
insert into public.likes (build_id, user_id) values (pg_temp.uid(12), pg_temp.uid(1));
insert into public.saved_builds (build_id, user_id) values (pg_temp.uid(12), pg_temp.uid(1));
insert into public.follows (follower_id, following_id) values (pg_temp.uid(1), pg_temp.uid(2)), (pg_temp.uid(2), pg_temp.uid(1));
insert into public.notifications (recipient_id, actor_id, type, build_id) values
    (pg_temp.uid(1), pg_temp.uid(2), 'like', pg_temp.uid(11)), (pg_temp.uid(2), pg_temp.uid(1), 'like', pg_temp.uid(12));
insert into public.social_connections (user_id, provider, provider_user_id, provider_username) values (pg_temp.uid(1), 'discord', 'm0057', 'x');
insert into public.saved_setup_categories (user_id, name, normalized_name) values (pg_temp.uid(1), 'x', 'x');
insert into public.profile_roles (user_id, role, granted_by) values
    (pg_temp.uid(1), 'moderator', pg_temp.uid(2)), (pg_temp.uid(2), 'moderator', pg_temp.uid(1));
insert into public.catalog_moderators (user_id, granted_by) values
    (pg_temp.uid(1), pg_temp.uid(2)), (pg_temp.uid(2), pg_temp.uid(1));
insert into public.components (id, technology_id, field_key, canonical_name, created_by) values (pg_temp.uid(21), 'm0057', 'm0057', 'x', pg_temp.uid(1));
insert into public.component_submissions
    (technology_id, field_key, submitted_name, submitted_by, status, moderator_id, reviewed_at, resolved_component_id) values
    ('m0057', 'm0057', 'own', pg_temp.uid(1), 'pending', null, null, null),
    ('m0057', 'm0057', 'approved', pg_temp.uid(2), 'approved', pg_temp.uid(1), now(), pg_temp.uid(21)),
    ('m0057', 'm0057', 'rejected', pg_temp.uid(2), 'rejected', pg_temp.uid(1), now(), null);
insert into public.beta_invites (code, created_by, used_by) values
    ('m0057-a', pg_temp.uid(1), pg_temp.uid(2)), ('m0057-b', pg_temp.uid(2), pg_temp.uid(1));
insert into public.feedback_submissions (user_id, category, message) values (pg_temp.uid(1), 'bug', 'x');
insert into public.write_counts (user_id, kind, since, writes) values (pg_temp.uid(1), 'comments', now(), 1);
insert into public.agreements (user_id, document, version) values (pg_temp.uid(1), 'terms', '2026-01-01');
insert into public.content_reports (reporter_id, target_type, target_id, reason, reviewed_by) values
    (pg_temp.uid(1), 'profile', pg_temp.uid(2), 'spam', pg_temp.uid(2)),
    (pg_temp.uid(2), 'profile', pg_temp.uid(1), 'spam', pg_temp.uid(1));
insert into public.moderation_actions (actor_id, action_type, target_type, target_id) values
    (pg_temp.uid(1), 'content_removed', 'profile', pg_temp.uid(2)), (pg_temp.uid(2), 'content_removed', 'profile', pg_temp.uid(1));
insert into public.legal_holds (user_id, placed_by, released_at, released_by, reason) values
    (pg_temp.uid(1), pg_temp.uid(2), now(), pg_temp.uid(2), 'x'), (pg_temp.uid(2), pg_temp.uid(1), now(), pg_temp.uid(1), 'x');
set local session_replication_role = origin;

-- Views, recorded the way the site does it: by 1, by 2 and by someone signed out.
select pg_temp.act_as(pg_temp.uid(1));
select public.record_build_view(pg_temp.uid(12)), public.record_build_view(pg_temp.uid(13));
select pg_temp.act_as(pg_temp.uid(2));
select public.record_build_view(pg_temp.uid(11));
select pg_temp.act_as(null);
select public.record_build_view(pg_temp.uid(12), pg_temp.uid(30));
select pg_temp.act_as(pg_temp.uid(3));
select public.record_build_view(pg_temp.uid(n)) from generate_series(12, 15) n;
select pg_temp.act_as(pg_temp.uid(1));
select public.request_account_deletion_challenge() as token \gset

-- The test is only worth something if the account really is everywhere.
select pg_temp.ok('the account is in every column that points at an account', not exists (
    select 1 from pg_constraint k
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.contype = 'f' and k.confrelid = 'auth.users'::regclass
      and k.connamespace = 'public'::regnamespace
      and not (k.conrelid::regclass::text || '.' || a.attname) = any (pg_temp.places(pg_temp.uid(1)))
), array_to_string(pg_temp.places(pg_temp.uid(1)), ', '));
select pg_temp.ok('and has a view history', 'build_view_cooldowns.viewer_key' = any (pg_temp.places(pg_temp.uid(1))));

-- The whole deletion, with the Auth user removed the way Auth does it.
select public.self_delete_account(:'token');
select pg_temp.act_as(null);
select id as job from public.account_deletion_jobs where former_user_id = pg_temp.uid(1) \gset
select public.claim_account_deletion_job('w', :'job');
select pg_temp.ok('the content is cleared', public.begin_account_deletion_auth(:'job', 'w') = 'proceed');
delete from auth.users where id = pg_temp.uid(1);
select pg_temp.ok('the account is gone', public.finish_account_deletion_auth(:'job', 'w') = 'auth_deleted');

select pg_temp.ok('its id is left only in the records meant to outlive it',
    pg_temp.places(pg_temp.uid(1)) = array[
        'account_deletion_jobs.former_user_id', 'content_reports.target_id',
        'legal_holds.user_id', 'moderation_actions.target_id'],
    array_to_string(pg_temp.places(pg_temp.uid(1)), ', '));
select pg_temp.ok('what it reviewed stays, without its id',
    (select array_agg(submitted_name || ' ' || status || ' ' || (moderator_id is null) order by submitted_name)
        from public.component_submissions where technology_id = 'm0057') = array['approved approved true', 'rejected rejected true']);
select pg_temp.ok('other people''s and signed-out views stay',
    (select array_agg(viewer_key order by viewer_key) from public.build_view_cooldowns where build_id = pg_temp.uid(12))
        = array['anon:' || pg_temp.uid(30), 'user:' || pg_temp.uid(3)]);
select pg_temp.ok('and the public count does not drop',
    (select views from public.builds where id = pg_temp.uid(12)) = 3);

-- Only the moderator may be missing from a review.
create function pg_temp.accepts(p_status text, p_component uuid, p_moderator uuid, p_reviewed_at timestamptz)
returns boolean language plpgsql as $$
begin
    insert into public.component_submissions
        (technology_id, field_key, submitted_name, submitted_by, status, resolved_component_id, moderator_id, reviewed_at)
        values ('m0057', 'm0057', 'x', pg_temp.uid(2), p_status, p_component, p_moderator, p_reviewed_at);
    return true;
exception when check_violation then
    return false;
end;
$$;
select pg_temp.ok('a review without a moderator is accepted',
    pg_temp.accepts('approved', pg_temp.uid(21), null, now()) and pg_temp.accepts('rejected', null, null, now()));
select pg_temp.ok('an approval names its component', not pg_temp.accepts('approved', null, pg_temp.uid(2), now()));
select pg_temp.ok('a rejection does not', not pg_temp.accepts('rejected', pg_temp.uid(21), pg_temp.uid(2), now()));
select pg_temp.ok('both have a date',
    not pg_temp.accepts('approved', pg_temp.uid(21), pg_temp.uid(2), null) and not pg_temp.accepts('rejected', null, pg_temp.uid(2), null));
select pg_temp.ok('an open submission has no review', not pg_temp.accepts('pending', null, pg_temp.uid(2), null));

-- Slices
select pg_temp.ok('a long history is not cleared in one go', not public.clear_account_engagement(pg_temp.uid(3), 3));
select pg_temp.ok('but in slices', (select count(*) from public.build_view_cooldowns where viewer_key = 'user:' || pg_temp.uid(3)) = 1);
select pg_temp.ok('until it says so', public.clear_account_engagement(pg_temp.uid(3), 3));
select pg_temp.ok('and nothing is left', not exists (select 1 from public.build_view_cooldowns where viewer_key = 'user:' || pg_temp.uid(3)));

-- A flood of signed-out views must not slow it down.
insert into public.build_view_cooldowns (build_id, viewer_key) select pg_temp.uid(12), 'anon:' || g from generate_series(1, 50000) g;
analyze public.build_view_cooldowns;
do $$
declare
    v_plan json;
begin
    execute format('explain (format json) select ctid from public.build_view_cooldowns where viewer_key = %L limit 5000',
        'user:' || pg_temp.uid(3)) into v_plan;
    perform pg_temp.ok('finding one account''s views does not read the whole table',
        v_plan::text like '%build_view_cooldowns_viewer_key_idx%', v_plan::text);
end $$;

select pg_temp.ok('nobody can call it through the API', not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role']) as r
    where has_function_privilege(r, 'public.clear_account_engagement(uuid, integer)', 'execute')));

rollback;
