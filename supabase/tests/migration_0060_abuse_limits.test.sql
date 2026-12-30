-- Migration 0060 test — supabase/tests/migration_0060_abuse_limits.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0060';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000060' || lpad(n::text, 2, '0'))::uuid;
$$;

-- What happens when somebody sends a statement through the API (person 0 is
-- not signed in): the error code (its text is then in m0060.said), or 'done N'
-- with the number of rows.
create function pg_temp.api(p_user integer, p_sql text) returns text language plpgsql as $$
declare
    v_role text := case p_user when 0 then 'anon' else 'authenticated' end;
    v_result text;
    v_rows bigint;
begin
    perform set_config('request.jwt.claims', (jsonb_build_object('role', v_role)
        || case p_user when 0 then '{}' else jsonb_build_object('sub', pg_temp.uid(p_user)) end)::text, true);
    perform set_config('role', v_role, true);
    begin
        execute p_sql;
        get diagnostics v_rows = row_count;
        v_result := 'done ' || v_rows;
    exception when others then
        v_result := sqlstate;
        perform set_config('m0060.said', sqlerrm, true);
    end;
    perform set_config('role', 'none', true);
    perform set_config('request.jwt.claims', '', true);
    return v_result;
end;
$$;
-- How often it works in a row, up to 1000 times, and how it ends.
create function pg_temp.until_refused(p_user integer, p_sql text) returns text language plpgsql as $$
declare
    v_result text;
begin
    for i in 0..1000 loop
        v_result := pg_temp.api(p_user, replace(p_sql, '#', i::text));
        if v_result not like 'done%' then
            return i || ' ' || v_result;
        end if;
    end loop;
    return 'never';
end;
$$;
create function pg_temp.later(p_time interval) returns void language sql as $$
    update public.write_counts set since = since - p_time;
    update public.notifications set created_at = created_at - p_time;
    update public.build_view_cooldowns set last_viewed_at = last_viewed_at - p_time;
$$;

insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.uid(n), 'm0060-' || n || '@example.test', jsonb_build_object('username', 'm0060_' || n) from generate_series(1, 6) as n;
insert into public.project_drafts (id, user_id, title, category) select pg_temp.uid(n), pg_temp.uid(1), 'Mine', 'workstation' from generate_series(20, 21) as n;
insert into public.builds (id, user_id, title, slug, description, category, visibility)
select pg_temp.uid(n), pg_temp.uid(1), 'Build', 'm0060-' || n, '', 'workstation', case n when 32 then 'private' else 'public' end from generate_series(30, 33) as n;

-- ---------------------------------------------------------------------
-- 1. New rows and their size
-- ---------------------------------------------------------------------
select pg_temp.ok('a person can write 60 comments in an hour',
    r = '60 PT429', r) from pg_temp.until_refused(2, format('select public.create_comment(%L, ''Comment #'')', pg_temp.uid(30))) as r;
select pg_temp.ok('and is told so in plain words',
    current_setting('m0060.said') = 'That was a lot in a short time. Please try again later.', current_setting('m0060.said'));
select pg_temp.ok('all of the 60 are there', count(*) = 60, count(*)::text) from public.comments where user_id = pg_temp.uid(2);
select pg_temp.ok('somebody else is not affected',
    pg_temp.api(3, format('select public.create_comment(%L, ''Hello'')', pg_temp.uid(30))) = 'done 1');
select pg_temp.ok('nor is anything else that the first person does',
    pg_temp.api(2, format('select public.set_build_like(%L, true)', pg_temp.uid(30))) = 'done 1');
select pg_temp.later('59 minutes');
select pg_temp.ok('after 59 minutes it is still too early',
    pg_temp.api(2, format('select public.create_comment(%L, ''Later'')', pg_temp.uid(30))) = 'PT429');
select pg_temp.api(3, format('select public.create_comment(%L, ''Second'')', pg_temp.uid(30)));
select pg_temp.later('2 minutes');
select pg_temp.ok('after an hour there are 60 more',
    r = '60 PT429', r) from pg_temp.until_refused(2, format('select public.create_comment(%L, ''Again #'')', pg_temp.uid(30))) as r;
select pg_temp.api(3, format('select public.create_comment(%L, ''Third'')', pg_temp.uid(30)));
select pg_temp.ok('the hour begins with the first one, not with the last', writes = 1, writes::text)
    from public.write_counts where user_id = pg_temp.uid(3) and kind = 'comments';

select pg_temp.ok('drafts: 50 in a day', r = '50 PT429', r)
    from pg_temp.until_refused(4, 'insert into public.project_drafts (user_id, title, category) values (auth.uid(), ''Draft #'', ''workstation'')') as r;
select pg_temp.ok('feedback: 10 in an hour', r = '10 PT429', r)
    from pg_temp.until_refused(4, 'select public.submit_feedback(''bug'', ''Text #'', null)') as r;
select pg_temp.ok('and doing and undoing does not get around it', r = '300 PT429', r)
    from pg_temp.until_refused(4, format('select public.set_build_like(%L, false), public.set_build_like(%1$L, true)', pg_temp.uid(30))) as r;
-- A new table fails this on purpose. Give it a limit, or add it to the list if
-- people cannot fill it: because only moderators or the server add rows, or
-- because there is one row for an account, a version or another limited action.
select pg_temp.ok('every table that people could fill has a limit', count(*) = 0, string_agg(c.relname, ', '))
    from pg_class as c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
        and not exists (select 1 from pg_trigger as t where t.tgrelid = c.oid and t.tgfoid = 'public.limit_writes()'::regprocedure)
        and c.relname <> all ('{account_deletion_challenges,account_deletion_jobs,agreements,beta_invites,build_view_cooldowns,builds,catalog_moderators,client_errors,component_aliases,component_retail_variants,component_retailer_links,components,legal_holds,moderation_actions,notifications,profile_roles,profiles,required_agreements,retailers,social_connections,write_counts}');

insert into public.project_drafts (user_id, title, category) select pg_temp.uid(4), 'Server', 'workstation' from generate_series(1, 60);
select pg_temp.ok('the server itself is not limited', true);

create function pg_temp.describe(p_length integer) returns text language sql as $$
    select pg_temp.api(1, format('update public.project_drafts set description = repeat(''é'', %s) where id = %L', p_length, pg_temp.uid(20)));
$$;
select pg_temp.ok('a long project can be saved', pg_temp.describe(90000) = 'done 1');
select pg_temp.ok('one over 200 kB cannot', pg_temp.describe(100000) = 'PT413', current_setting('m0060.said'));
select pg_temp.ok('and the person is told so', current_setting('m0060.said') = 'This is too long to save. Please shorten it.');
select pg_temp.ok('nor can a new one',
    pg_temp.api(1, 'insert into public.project_drafts (user_id, title, category, specifications) values (auth.uid(), ''Long'', ''workstation'', jsonb_build_object(''a'', repeat(''x'', 200000)))') = 'PT413');
update public.project_drafts set description = repeat('x', 300000) where id = pg_temp.uid(20);
select pg_temp.ok('one that is too long already can still be saved',
    pg_temp.api(1, format('update public.project_drafts set title = ''Mean'' where id = %L', pg_temp.uid(20))) = 'done 1');
select pg_temp.ok('and be shortened', pg_temp.describe(110000) = 'done 1');
select pg_temp.ok('but not made longer', pg_temp.describe(110010) = 'PT413');

create function pg_temp.number(p_number text) returns text language sql as $$
    select pg_temp.api(1, format('update public.project_drafts set specifications = ''{"a": [{"b": %s}]}'' where id = %L', p_number, pg_temp.uid(21)));
$$;
select pg_temp.ok('a draft can hold ordinary numbers: ' || n, pg_temp.number(n) = 'done 1', current_setting('m0060.said'))
    from unnest(array['0', '-1.5', '0.30000000000000004', '5.551115123125783e-17', '1e100']) as n;
select pg_temp.ok('but not one with more than 100 digits: ' || n, pg_temp.number(n) = 'PT413')
    from unnest(array['1e101', '-1e1000', '1e-101', '0e-1000']) as n;

-- What counts is the larger of two sizes: stored, or written out.
create function pg_temp.odd(p_value text) returns text language sql as $$
    select pg_temp.api(1, format('update public.project_drafts set specifications = %s where id = %L', p_value, pg_temp.uid(21)));
$$;
select pg_temp.ok('1900 numbers of 100 digits fit in a draft', pg_temp.odd('(select jsonb_agg(''1e100''::jsonb) from generate_series(1, 1900))') = 'done 1', current_setting('m0060.said'));
select pg_temp.ok('2000 do not', pg_temp.odd('(select jsonb_agg(''1e100''::jsonb) from generate_series(1, 2000))') = 'PT413');
select pg_temp.ok('nor do 35,000 characters that take six each when they are written out', pg_temp.odd('jsonb_build_object(''a'', repeat(E''\x01'', 35000))') = 'PT413');
select pg_temp.ok('nor 17,000 numbers of one digit, which take twelve each in the database', pg_temp.odd('(select jsonb_agg(0) from generate_series(1, 17000))') = 'PT413');
set local statement_timeout = '10s';
select pg_temp.ok('a million are refused without keeping the database busy', pg_temp.odd('(select jsonb_agg(0) from generate_series(1, 1000000))') = 'PT413');
set local statement_timeout = 0;
update public.project_drafts set specifications = '[1e1000]' where id = pg_temp.uid(21);
select pg_temp.ok('a draft that has such a number already cannot grow', pg_temp.odd('jsonb_build_array(repeat(''x'', 200000))') = 'PT413');
select pg_temp.ok('nor stay as it is', pg_temp.odd('specifications') = 'PT413');
select pg_temp.ok('but it can be corrected', pg_temp.odd('''[1]''') = 'done 1', current_setting('m0060.said'));

-- Moderators add to these, and must be able to when hardly anything more fits.
insert into public.profile_roles (user_id, role) values (pg_temp.uid(6), 'moderator');
insert into public.catalog_moderators (user_id) values (pg_temp.uid(6));
select pg_temp.api(3, format('select public.report_content(''build'', %L, repeat(''x'', 4670))', pg_temp.uid(30)));
select pg_temp.api(3, 'select public.submit_feedback(''bug'', ''Text'', repeat(''x'', 19725))');
select pg_temp.api(3, 'insert into public.component_submissions (technology_id, field_key, submitted_name, submitted_by) values (''pc'', ''cpu'', repeat(''-'', 4600), auth.uid())');
select pg_temp.ok('a report, some feedback and a component just fit', count(*) = 3 and bool_and(room between 0 and 30), string_agg(room::text, ', '))
    from (select 5000 - public.json_size(to_jsonb(r)) as room from public.content_reports as r where reporter_id = pg_temp.uid(3)
        union all select 20000 - public.json_size(to_jsonb(f)) from public.feedback_submissions as f where user_id = pg_temp.uid(3)
        union all select 5000 - public.json_size(to_jsonb(c) || '{"normalized_name": null}') from public.component_submissions as c where submitted_by = pg_temp.uid(3)) as fits;
select pg_temp.ok('a moderator can close the report',
    pg_temp.api(6, format('select public.resolve_report(id, ''reviewed'') from public.content_reports where reporter_id = %L', pg_temp.uid(3))) = 'done 1', current_setting('m0060.said'));
select pg_temp.ok('and the feedback',
    pg_temp.api(6, format('select public.update_feedback_status(id, ''open'', ''closed'') from public.feedback_submissions where user_id = %L', pg_temp.uid(3))) = 'done 1', current_setting('m0060.said'));
select pg_temp.ok('and the component, with a note',
    pg_temp.api(6, format('select public.reject_component_submission(%L, repeat(''x'', 1000))', id)) = 'done 1', current_setting('m0060.said'))
    from public.component_submissions where submitted_by = pg_temp.uid(3);

select pg_temp.ok('nobody can read or change the counts', pg_temp.api(2, s) = '42501', s)
    from unnest(array['select 1 from public.write_counts', 'delete from public.write_counts', 'update public.write_counts set writes = 0',
        'insert into public.write_counts values (auth.uid(), ''x'', now(), -1000)']) as s;
select pg_temp.ok('and nobody can call the functions',
    not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f)
    from unnest(array['public.json_size(jsonb)', 'public.limit_writes()', 'public.limit_uploads()', 'public.limit_account_details()']) as f;

-- ---------------------------------------------------------------------
-- 2. Files, the way Storage records them. integration/abuse_limits.integration.mjs
-- uploads some.
-- ---------------------------------------------------------------------
create function pg_temp.file(p_owner text, p_name text, p_size bigint) returns text language plpgsql as $$
begin
    insert into storage.objects (bucket_id, name, owner_id, metadata)
        values ('project-images', 'm0060/' || p_name, p_owner, jsonb_build_object('size', p_size))
        on conflict do nothing;
    if not found then
        update storage.objects set metadata = jsonb_build_object('size', p_size) where bucket_id = 'project-images' and name = 'm0060/' || p_name;
    end if;
    return 'done';
exception when others then
    perform set_config('m0060.said', sqlerrm, true);
    return sqlstate;
end;
$$;
insert into storage.buckets (id, name) values ('project-images', 'project-images') on conflict do nothing;
select pg_temp.ok('a person can keep up to 200 MB', pg_temp.file(pg_temp.uid(1)::text, 'a', 150000000) = 'done');
select pg_temp.ok('and to the last byte', pg_temp.file(pg_temp.uid(1)::text, 'b', 50000000) = 'done');
select pg_temp.ok('but no more', pg_temp.file(pg_temp.uid(1)::text, 'c', 1) = '42501', current_setting('m0060.said'));
select pg_temp.ok('and is told so', current_setting('m0060.said') = 'You have no room for more pictures. Remove some from your drafts. A picture in a published version goes only when you delete that build too.', current_setting('m0060.said'));
select pg_temp.ok('nor by replacing a file with a larger one', pg_temp.file(pg_temp.uid(1)::text, 'b', 50000001) = '42501');
select pg_temp.ok('one of the same size is fine', pg_temp.file(pg_temp.uid(1)::text, 'b', 50000000) = 'done');
select pg_temp.ok('and so is a smaller one', pg_temp.file(pg_temp.uid(1)::text, 'a', 1000) = 'done');
select pg_temp.ok('and then there is room again', pg_temp.file(pg_temp.uid(1)::text, 'c', 1) = 'done');
select pg_temp.ok('other people have their own room', pg_temp.file(pg_temp.uid(2)::text, 'd', 200000000) = 'done');
select pg_temp.ok('and the server has no limit', pg_temp.file(null, 'e', 900000000) = 'done');
insert into storage.objects (bucket_id, name, owner_id) select 'project-images', 'm0060/many/' || n, pg_temp.uid(3)::text from generate_series(1, 1999) as n;
select pg_temp.ok('2000 files are fine', pg_temp.file(pg_temp.uid(3)::text, 'many/2000', 1) = 'done');
select pg_temp.ok('one more is not', pg_temp.file(pg_temp.uid(3)::text, 'many/2001', 1) = '42501');
select pg_temp.ok('but all of them can be replaced, by larger ones too', pg_temp.file(pg_temp.uid(3)::text, 'many/7', 5) = 'done');
set local session_replication_role = replica;
insert into storage.objects (bucket_id, name, owner_id, metadata) select 'project-images', 'm0060/before/' || n, pg_temp.uid(4)::text, '{"size": 100000}' from generate_series(1, 2500) as n;
set local session_replication_role = origin;
select pg_temp.ok('who has more already can still replace one', pg_temp.file(pg_temp.uid(4)::text, 'before/7', 100000) = 'done');
select pg_temp.ok('but not by a larger one', pg_temp.file(pg_temp.uid(4)::text, 'before/7', 100001) = '42501');

-- What whoever uploads can add to a file: its name, its labels, and details of their own.
create function pg_temp.details(p_sql text) returns text language plpgsql as $$
begin
    execute p_sql;
    return 'done';
exception when others then
    return sqlstate || ' ' || sqlerrm;
end;
$$;
select pg_temp.ok('a file can have ordinary details',
    pg_temp.details(format('insert into storage.objects (bucket_id, name, owner_id, metadata, user_metadata) values (''project-images'', ''m0060/details'', %L, ''{"size": 1, "cacheControl": "max-age=3600"}'', ''{"a": "b"}'')', pg_temp.uid(6))) = 'done');
select pg_temp.ok('but not long ones: ' || part, pg_temp.details(format(p_sql, repeat('x', 3000))) = '42501 The details of this file are too long.', pg_temp.details(format(p_sql, repeat('x', 3000))))
    from (values
        ('its name', format('insert into storage.objects (bucket_id, name, owner_id) values (''project-images'', %%L, %L)', pg_temp.uid(6))),
        ('its labels', format('insert into storage.objects (bucket_id, name, owner_id, metadata) values (''project-images'', ''m0060/x'', %L, jsonb_build_object(''cacheControl'', %%L))', pg_temp.uid(6))),
        ('those of its owner', format('insert into storage.objects (bucket_id, name, owner_id, user_metadata) values (''project-images'', ''m0060/x'', %L, jsonb_build_object(''a'', %%L))', pg_temp.uid(6))),
        ('those of its owner, later', 'update storage.objects set user_metadata = jsonb_build_object(''a'', %L) where name = ''m0060/details'''),
        ('its name, later', 'update storage.objects set name = %L where name = ''m0060/details''')
    ) as t (part, p_sql);

create function pg_temp.account(p_length integer) returns text language sql as $$
    select pg_temp.details(format('update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object(''a'', repeat(''x'', %s)) where id = %L', p_length, pg_temp.uid(4)));
$$;
select pg_temp.ok('an account can have details', pg_temp.account(9900) = 'done');
select pg_temp.ok('but not long ones', pg_temp.account(10000) = '23514 These account details are too long.', pg_temp.account(10000));
select pg_temp.ok('a new one neither',
    pg_temp.details(format('insert into auth.users (id, email, raw_user_meta_data) values (%L, ''m0060-long@example.test'', jsonb_build_object(''a'', repeat(''x'', 10000)))', pg_temp.uid(9))) like '23514 %');
set local session_replication_role = replica;
select pg_temp.account(20000);
set local session_replication_role = origin;
select pg_temp.ok('who has longer ones already can change them', pg_temp.account(19000) = 'done');
select pg_temp.ok('but not make them longer', pg_temp.account(19010) like '23514 %');
set local session_replication_role = replica;
update auth.users set raw_user_meta_data = '{"a": 1e1000}' where id = pg_temp.uid(4);
set local session_replication_role = origin;
select pg_temp.ok('not even if there is a number of 1000 digits already', pg_temp.account(10000) like '23514 %');

-- ---------------------------------------------------------------------
-- 3. Notifications
-- ---------------------------------------------------------------------
create function pg_temp.told(p_type text) returns bigint language sql as $$
    select count(*) from public.notifications where actor_id = pg_temp.uid(5) and type = p_type;
$$;
create function pg_temp.toggle(p_call text, p_times integer) returns void language plpgsql as $$
begin
    for i in 1..p_times loop
        if pg_temp.api(5, format(p_call, true)) <> 'done 1' or pg_temp.api(5, format(p_call, false)) <> 'done 1' then
            raise exception 'FAIL: % did not work: %', p_call, current_setting('m0060.said') using errcode = 'M0060';
        end if;
    end loop;
end;
$$;
select pg_temp.toggle(format('select public.set_build_like(%L, %%L)', pg_temp.uid(30)), 3),
    pg_temp.toggle(format('select public.set_build_saved(%L, %%L)', pg_temp.uid(30)), 3),
    pg_temp.toggle(format('select public.set_follow(%L, %%L)', pg_temp.uid(1)), 3);
select pg_temp.ok('doing and undoing it three times tells the person once: ' || t, pg_temp.told(t) = 1, pg_temp.told(t)::text)
    from unnest(array['like', 'save', 'follow']) as t;
select pg_temp.toggle(format('select public.set_build_like(%L, %%L)', pg_temp.uid(31)), 1);
select pg_temp.ok('a like of another build is told too', pg_temp.told('like') = 2);
select pg_temp.api(5, format('select public.create_comment(%L, ''Same'')', pg_temp.uid(30))) from generate_series(1, 2);
select pg_temp.ok('and so is every comment', pg_temp.told('comment') = 2);
select pg_temp.later('25 hours');
select pg_temp.toggle(format('select public.set_follow(%L, %%L)', pg_temp.uid(1)), 2);
select pg_temp.ok('a day later, a follow is told again, once', pg_temp.told('follow') = 2);

-- ---------------------------------------------------------------------
-- 4. Visits
-- ---------------------------------------------------------------------
-- The number of views that this visitor is shown. Person 0 has the browser id n.
create function pg_temp.visit(p_user integer, p_build integer, n integer default 0) returns integer language plpgsql as $$
declare
    v_result text := pg_temp.api(p_user, format('select set_config(''m0060.views'', coalesce(views::text, ''-''), true) from public.record_build_view(%L, %L)',
        pg_temp.uid(p_build), case p_user when 0 then nullif(pg_temp.uid(n), pg_temp.uid(0)) end));
begin
    if v_result <> 'done 1' then
        raise exception 'FAIL: visit: % %', v_result, current_setting('m0060.said') using errcode = 'M0060';
    end if;
    return nullif(current_setting('m0060.views'), '-');
end;
$$;
create function pg_temp.kept(p_build integer) returns text language sql as $$
    select string_agg(split_part(viewer_key, ':', 1) || right(viewer_key, 2), ' ' order by viewer_key) from public.build_view_cooldowns where build_id = pg_temp.uid(p_build);
$$;
select pg_temp.ok('a first visit counts', pg_temp.visit(2, 31) = 1);
select pg_temp.ok('the same person again does not', pg_temp.visit(2, 31) = 1);
select pg_temp.ok('two visitors without an account count one each', array[pg_temp.visit(0, 31, 50), pg_temp.visit(0, 31, 51), pg_temp.visit(0, 31, 50)] = '{2,3,3}');
select pg_temp.ok('one who sends no id does not', pg_temp.visit(0, 31) = 3);
select pg_temp.ok('nor does the owner, who sees the number', pg_temp.visit(1, 31) = 3);
select pg_temp.ok('each of them is remembered', pg_temp.kept(31) = 'anon50 anon51 user02', pg_temp.kept(31));
select pg_temp.later('31 minutes');
select pg_temp.ok('after half an hour, a visit counts again', pg_temp.visit(2, 31) = 4);
select pg_temp.ok('and the old ones are forgotten', pg_temp.kept(31) = 'user02', pg_temp.kept(31));
insert into public.legal_holds (user_id, reason) values (pg_temp.uid(2), 'm0060');
select pg_temp.later('31 minutes');
select pg_temp.ok('except under a legal hold', pg_temp.visit(3, 31) = 5 and pg_temp.kept(31) = 'user02 user03', pg_temp.kept(31));
select pg_temp.ok('where visits still count', array[pg_temp.visit(2, 31), pg_temp.visit(2, 31)] = '{6,6}');
select pg_temp.ok('a private build shows its number to its owner only', pg_temp.visit(1, 32) = 0 and pg_temp.visit(2, 32) is null and pg_temp.visit(0, 32, 50) is null);
select pg_temp.ok('and remembers nobody', pg_temp.kept(32) is null);
select pg_temp.ok('an unknown build is an error', pg_temp.api(2, format('select public.record_build_view(%L)', pg_temp.uid(99))) = 'P0001' and current_setting('m0060.said') = 'Project not found.');
insert into public.build_view_cooldowns (build_id, viewer_key) select pg_temp.uid(33), 'anon:' || n from generate_series(1, 999) as n;
select pg_temp.ok('a build remembers 1000 visits', pg_temp.visit(2, 33) = 1 and pg_temp.visit(3, 33) = 1);
select pg_temp.ok('and no more', count(*) = 1000, count(*)::text) from public.build_view_cooldowns where build_id = pg_temp.uid(33);

-- ---------------------------------------------------------------------
-- An account that is deleted takes its counts with it
-- ---------------------------------------------------------------------
select pg_temp.ok('there are counts for person 5', exists (select 1 from public.write_counts where user_id = pg_temp.uid(5)));
delete from public.comments where user_id = pg_temp.uid(5);
delete from auth.users where id = pg_temp.uid(5);
select pg_temp.ok('and none after the account is gone', not exists (select 1 from public.write_counts where user_id = pg_temp.uid(5)));

rollback;
