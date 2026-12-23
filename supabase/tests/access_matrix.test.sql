-- Who can read (r), add (a), change (w) and delete (d) what: every table and
-- every kind of file, for every kind of person. docs/SECURITY_AUDIT.md §4 says
-- the same in words.
--
-- Every row in this test belongs to one person, the owner. The others try the
-- same with it, and to add one in the owner's name. A new table fails until it
-- has a line here. So does a rule that opens more, or less, than this.
--
-- What people do through functions, such as publishing or commenting, is not
-- here. Each function's own test covers who may call it.
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises.

begin;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-00000000ac' || lpad(n::text, 2, '0'))::uuid;
$$;

create temp table expected (what text, prepare text, visitor text, stranger text, owner text, moderator text, staff text, curator text);
insert into expected values
--   table (and which kind of row),       how the row becomes that kind,                visitor strang. owner   moder.  staff   catalog moderator
    ('account_deletion_challenges',      null,                                         '',     '',     '',     '',     '',     ''),
    ('account_deletion_jobs',            null,                                         '',     '',     '',     '',     '',     ''),
    ('beta_invites',                     null,                                         '',     '',     '',     '',     '',     ''),
    ('build_view_cooldowns',             null,                                         '',     '',     '',     '',     '',     ''),
    ('catalog_moderators',               null,                                         '',     '',     '',     '',     '',     ''),
    ('legal_holds',                      null,                                         '',     '',     '',     '',     '',     ''),
    ('write_counts',                     null,                                         '',     '',     '',     '',     '',     ''),

    ('profiles',                         null,                                         'r',    'r',    'rw',   'r',    'r',    'r'),
    ('follows',                          null,                                         'r',    'r',    'r',    'r',    'r',    'r'),
    ('social_connections: hidden',       null,                                         '',     '',     'rwd',  '',     '',     ''),
    ('social_connections: shown',        'update public.social_connections set is_public = true', 'r', 'r', 'rwd', 'r',    'r',    'r'),

    ('project_drafts',                   null,                                         '',     '',     'rawd', '',     '',     ''),
    ('project_media',                    null,                                         '',     '',     'rawd', '',     '',     ''),
    ('saved_setup_categories',           null,                                         '',     '',     'rawd', '',     '',     ''),
    ('builds: private',                  null,                                         '',     '',     'r',    '',     '',     ''),
    ('builds: public',                   'update public.builds set visibility = ''public''', 'r', 'r', 'r',    'r',    'r',    'r'),
    ('build_revisions: private',         null,                                         '',     '',     'r',    '',     '',     ''),
    ('build_revisions: public',          'update public.builds set visibility = ''public''', 'r', 'r', 'r',    'r',    'r',    'r'),
    ('revision_media: private',          null,                                         '',     '',     'r',    '',     '',     ''),
    ('revision_media: public',           'update public.builds set visibility = ''public''', 'r', 'r', 'r',    'r',    'r',    'r'),
    ('comments: private build',          null,                                         '',     '',     'r',    '',     '',     ''),
    ('comments: public build',           'update public.builds set visibility = ''public''', 'r', 'r', 'r',    'r',    'r',    'r'),
    ('comments: deleted',                'update public.builds set visibility = ''public''; update public.comments set deleted_at = now()', '', '', '', '', '', ''),
    ('likes',                            null,                                         '',     '',     'r',    '',     '',     ''),
    ('saved_builds',                     null,                                         '',     '',     'r',    '',     '',     ''),
    ('notifications',                    null,                                         '',     '',     'r',    '',     '',     ''),

    ('content_reports',                  null,                                         '',     '',     'r',    'r',    'r',    ''),
    ('feedback_submissions',             null,                                         '',     '',     'r',    'r',    'r',    ''),
    ('moderation_actions',               null,                                         '',     '',     '',     'r',    'r',    ''),
    ('profile_roles',                    null,                                         '',     '',     'r',    'r',    'r',    ''),

    ('components',                       null,                                         'r',    'r',    'r',    'r',    'r',    'ra'),
    ('component_aliases',                null,                                         'r',    'r',    'r',    'r',    'r',    'r'),
    ('component_retail_variants',        null,                                         'r',    'r',    'r',    'r',    'r',    'r'),
    ('component_retailer_links',         null,                                         'r',    'r',    'r',    'r',    'r',    'r'),
    ('retailers',                        null,                                         'r',    'r',    'r',    'r',    'r',    'r'),
    ('component_submissions: pending',   null,                                         '',     '',     'rad',  '',     '',     'r'),
    ('component_submissions: decided',   'update public.component_submissions set status = ''rejected'', moderator_id = pg_temp.uid(5), reviewed_at = now()', '', '', 'r', '', '', 'r'),

    ('storage.objects: profile picture', 'delete from storage.objects where name not like ''avatars/%''', 'r',    'r',    'raw',  'r',    'r',    'r'),
    ('storage.objects: draft picture',   'delete from storage.objects where name not like ''%/draft.jpg''', '',  '',     'rawd', '',     '',     ''),
    ('storage.objects: private build',   'delete from storage.objects where name not like ''%/version.jpg''', '', '',    'raw',  '',     '',     ''),
    ('storage.objects: public build',    'delete from storage.objects where name not like ''%/version.jpg''; update public.builds set visibility = ''public''', 'r', 'r', 'raw', 'r', 'r', 'r');

-- One row of the owner (1) in every table, and nothing else. 2 is a stranger, 3 a
-- moderator, 4 staff, 5 a catalog moderator.
insert into auth.users (id, email) select pg_temp.uid(n), 'access-' || n || '@example.test' from generate_series(1, 5) as n;
set local session_replication_role = replica;
do $$
declare
    v_table text;
begin
    for v_table in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public' or (schemaname, tablename) = ('storage', 'objects') loop
        execute 'delete from ' || v_table;
    end loop;
end;
$$;
insert into public.profile_roles (user_id, role) values (pg_temp.uid(1), 'community_builder'), (pg_temp.uid(3), 'moderator'), (pg_temp.uid(4), 'staff');
insert into public.catalog_moderators (user_id) values (pg_temp.uid(5));
insert into public.account_deletion_challenges (user_id, expires_at) values (pg_temp.uid(1), now() + interval '1 hour');
insert into public.account_deletion_jobs (former_user_id) values (pg_temp.uid(1));
insert into public.beta_invites (code, created_by) values ('access', pg_temp.uid(1));
insert into public.legal_holds (user_id) values (pg_temp.uid(1));
insert into public.write_counts (user_id, kind, since, writes) values (pg_temp.uid(1), 'comments', now(), 1);
insert into public.profiles (id, username) values (pg_temp.uid(1), 'access_owner');
insert into public.follows (follower_id, following_id) values (pg_temp.uid(1), pg_temp.uid(2));
insert into public.social_connections (user_id, provider, provider_user_id, provider_username, is_public) values (pg_temp.uid(1), 'discord', '1', 'x', false);
insert into public.builds (id, user_id, title, slug, category, visibility) values (pg_temp.uid(10), pg_temp.uid(1), 'x', 'access', 'workstation', 'private');
insert into public.build_revisions (id, build_id, user_id, title, update_type) values (pg_temp.uid(11), pg_temp.uid(10), pg_temp.uid(1), 'x', 'update');
insert into public.revision_media (revision_id, storage_path) values (pg_temp.uid(11), 'projects/' || pg_temp.uid(12) || '/version.jpg');
insert into public.project_drafts (id, user_id, title, category) values (pg_temp.uid(12), pg_temp.uid(1), 'x', 'workstation');
insert into public.project_media (draft_id, storage_path) values (pg_temp.uid(12), 'projects/' || pg_temp.uid(12) || '/draft.jpg');
insert into public.saved_setup_categories (user_id, name, normalized_name) values (pg_temp.uid(1), 'x', 'x');
insert into public.build_view_cooldowns (build_id, viewer_key) values (pg_temp.uid(10), 'user:' || pg_temp.uid(1));
insert into public.comments (id, build_id, user_id, body) values (pg_temp.uid(13), pg_temp.uid(10), pg_temp.uid(1), 'x');
insert into public.likes (build_id, user_id) values (pg_temp.uid(10), pg_temp.uid(1));
insert into public.saved_builds (build_id, user_id) values (pg_temp.uid(10), pg_temp.uid(1));
insert into public.notifications (recipient_id, actor_id, type) values (pg_temp.uid(1), pg_temp.uid(2), 'follow');
insert into public.content_reports (reporter_id, target_type, target_id, reason) values (pg_temp.uid(1), 'profile', pg_temp.uid(2), 'spam');
insert into public.feedback_submissions (user_id, category, message) values (pg_temp.uid(1), 'bug', 'x');
insert into public.moderation_actions (actor_id, action_type, target_type, target_id) values (pg_temp.uid(1), 'content_removed', 'profile', pg_temp.uid(2));
insert into public.components (id, technology_id, field_key, canonical_name, created_by) values (pg_temp.uid(14), 'x', 'x', 'x', pg_temp.uid(1));
insert into public.component_aliases (component_id, alias, technology_id, field_key) values (pg_temp.uid(14), 'x', 'x', 'x');
insert into public.component_retail_variants (id, component_id, variant_name) values (pg_temp.uid(15), pg_temp.uid(14), 'x');
insert into public.retailers (id, name, slug, homepage_url) values (pg_temp.uid(16), 'x', 'x', 'https://example.test');
insert into public.component_retailer_links (variant_id, retailer_id, url) values (pg_temp.uid(15), pg_temp.uid(16), 'https://example.test');
insert into public.component_submissions (technology_id, field_key, submitted_name, submitted_by) values ('x', 'x', 'x', pg_temp.uid(1));
insert into storage.buckets (id, name) values ('project-images', 'project-images') on conflict do nothing;
insert into storage.objects (bucket_id, name, owner_id, metadata)
    select 'project-images', name, pg_temp.uid(1)::text, '{"size": 1}'
    from unnest(array['avatars/' || pg_temp.uid(1) || '/500.jpg', 'projects/' || pg_temp.uid(12) || '/draft.jpg', 'projects/' || pg_temp.uid(12) || '/version.jpg']) as name;

-- What this person can do with the rows of a table. Nothing that it tries stays.
create function pg_temp.may(p_user integer, p_table text, p_prepare text) returns text language plpgsql as $$
declare
    v_can text := '';
    v_row jsonb;
    v_columns text;
    v_column text;
    v_rows bigint;
begin
    if p_prepare is not null then
        execute p_prepare;
    end if;
    execute format('select to_jsonb(t) from %s as t %s limit 1', p_table, case p_table when 'public.profile_roles' then 'order by user_id' else '' end) into strict v_row;
    select string_agg(quote_ident(attname), ', ') into v_columns
        from pg_attribute where attrelid = p_table::regclass and attnum > 0 and not attisdropped and attgenerated = '';

    perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', case when p_user > 0 then pg_temp.uid(p_user) end))::text, true);
    perform set_config('role', case p_user when 0 then 'anon' else 'authenticated' end, true);

    begin
        execute 'select count(*) from ' || p_table into v_rows;
        if v_rows > 0 then v_can := v_can || 'r'; end if;
    exception when insufficient_privilege then null;
    end;

    -- The rules for access come before those for unique values.
    begin
        execute format('insert into %1$s (%2$s) select %2$s from jsonb_populate_record(null::%1$s, %3$L)', p_table, v_columns, v_row);
        raise unique_violation;
    exception
        when insufficient_privilege then null;
        when unique_violation then v_can := v_can || 'a';
    end;

    foreach v_column in array string_to_array(v_columns, ', ') loop
        begin
            execute format('update %1$s set %2$s = (jsonb_populate_record(null::%1$s, %3$L)).%2$s', p_table, v_column, v_row);
            get diagnostics v_rows = row_count;
            if v_rows > 0 then v_can := v_can || 'w'; end if;
        exception when insufficient_privilege then null;
        end;
        exit when v_can like '%w';
    end loop;

    begin
        execute 'delete from ' || p_table;
        get diagnostics v_rows = row_count;
        if v_rows > 0 then v_can := v_can || 'd'; end if;
    exception when insufficient_privilege then null;
    end;

    raise exception '%', v_can using errcode = 'AC000';
exception when sqlstate 'AC000' then
    return sqlerrm;
end;
$$;

do $$
declare
    v record;
    v_table text;
    v_found text[];
    v_bad integer := 0;
begin
    for v in select * from expected loop
        v_table := split_part(v.what, ':', 1);
        v_table := case when v_table like '%.%' then v_table else 'public.' || v_table end;
        v_found := array(select pg_temp.may(n, v_table, v.prepare) from unnest(array[0, 2, 1, 3, 4, 5]) with ordinality as u (n, i) order by i);
        if v_found = array[v.visitor, v.stranger, v.owner, v.moderator, v.staff, v.curator] then
            raise notice 'PASS: %', v.what;
        else
            v_bad := v_bad + 1;
            raise warning 'FAIL: % (visitor, stranger, owner, moderator, staff, catalog moderator): expected %, found %', v.what,
                array[v.visitor, v.stranger, v.owner, v.moderator, v.staff, v.curator], v_found;
        end if;
    end loop;

    for v_table in
        select tablename from pg_tables where schemaname = 'public' and tablename not in (select split_part(what, ':', 1) from expected)
    loop
        v_bad := v_bad + 1;
        raise warning 'FAIL: % has no line here', v_table;
    end loop;

    if v_bad > 0 then
        raise exception 'FAIL: % line(s) differ', v_bad;
    end if;
end;
$$;

rollback;
