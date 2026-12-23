-- Migration 0059 test —
-- supabase/tests/migration_0059_profile_integrity.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0059';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000059' || lpad(n::text, 2, '0'))::uuid;
$$;

-- What happens when this person sends a statement through the API: the error
-- code (its text is then in m0059.said), or 'done N' with the number of rows.
create function pg_temp.api(p_user integer, p_sql text) returns text language plpgsql as $$
declare
    v_result text;
    v_rows bigint;
begin
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(p_user), 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
        execute p_sql;
        get diagnostics v_rows = row_count;
        v_result := 'done ' || v_rows;
    exception when others then
        v_result := sqlstate;
        perform set_config('m0059.said', sqlerrm, true);
    end;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v_result;
end;
$$;
create function pg_temp.save(p_column text, p_value text, p_user integer default 1) returns text language sql as $$
    select pg_temp.api(p_user, format('update public.profiles set %I = %L where id = auth.uid()', p_column, p_value));
$$;
create function pg_temp.sign_up(n integer, p_data jsonb) returns text language plpgsql as $$
begin
    insert into auth.users (id, email, raw_user_meta_data)
        values (pg_temp.uid(n), 'first.last' || n || '@example.test', p_data);
    return (select username || '|' || display_name from public.profiles where id = pg_temp.uid(n));
exception when others then
    return sqlstate;
end;
$$;

select pg_temp.sign_up(1, '{"username": "m0059_one"}'), pg_temp.sign_up(2, '{"username": "m0059_two"}');

-- ---------------------------------------------------------------------
-- 1. What the site saves can be saved, by the owner only
-- ---------------------------------------------------------------------
create temporary table site_saves (name text, value text);
insert into site_saves values
    ('username', 'M0059_new'), ('display_name', 'Ünal <b>'), ('headline', 'h'), ('bio', E'two\nlines'),
    ('location', 'l'), ('website', 'https://example.com'), ('github', 'https://github.com/x'),
    ('youtube', 'https://youtube.com/x'), ('building_since_year', '2020'), ('featured_build_id', null),
    ('avatar_path', 'a/b.jpg'), ('onboarding_welcomed_at', '2026-01-01'),
    ('guidelines_accepted_at', '2026-01-01'), ('guidelines_accepted_version', '2026-01-01');
do $$
declare
    v_all text := (select string_agg(format('%I = %L', name, value), ', ') from site_saves);
    v_refused text;
begin
    perform pg_temp.ok('the owner can save everything the site saves, in one go',
        pg_temp.api(1, 'update public.profiles set ' || v_all || ' where id = auth.uid()') = 'done 1');
    perform pg_temp.ok('and it is stored', (select username = 'M0059_new' and display_name = 'Ünal <b>' and bio = E'two\nlines'
        and building_since_year = 2020 and avatar_path = 'a/b.jpg' from public.profiles where id = pg_temp.uid(1)));
    perform pg_temp.ok('nobody else can', pg_temp.api(2, 'update public.profiles set ' || v_all
        || format(' where id = %L', pg_temp.uid(1))) = 'done 0');

    select string_agg(column_name, ', ') into v_refused from information_schema.columns
        where table_schema = 'public' and table_name = 'profiles' and column_name not in (select name from site_saves)
          and pg_temp.api(1, format('update public.profiles set %1$I = %1$I where id = auth.uid()', column_name)) <> '42501';
    perform pg_temp.ok('every other column is refused', v_refused is null, v_refused);
    perform pg_temp.ok('a profile cannot be made or deleted',
        pg_temp.api(1, 'delete from public.profiles where id = auth.uid()') = '42501'
        and pg_temp.api(1, $q$insert into public.profiles (id, username) values (gen_random_uuid(), 'm0059_made')$q$) = '42501');
    perform pg_temp.ok('somebody can follow', pg_temp.api(2, format('select public.set_follow(%L, true)', pg_temp.uid(1))) like 'done%');
    perform pg_temp.ok('and is counted', (select followers_count = 1 from public.profiles where id = pg_temp.uid(1)));
end $$;

-- ---------------------------------------------------------------------
-- 2. Usernames
-- ---------------------------------------------------------------------
do $$
declare
    v_name text;
begin
    foreach v_name in array array['', 'ab', repeat('x', 31), 'two words', 'm0059-dash', 'm0059.dot', '<b>m0059</b>',
        E'm0059\u200b', E'm0059\n', 'ｍ0059', 'm0059é'] loop
        perform pg_temp.ok(format('the username %L is refused', v_name), pg_temp.save('username', v_name) = '23514');
    end loop;
    perform pg_temp.ok('so is no username', pg_temp.save('username', null) = '23502');
    perform pg_temp.ok('so is somebody else''s in capitals', pg_temp.save('username', 'M0059_TWO') = '23505');
    perform pg_temp.ok('in plain words', current_setting('m0059.said') = 'That username is already taken.');
    alter table public.profiles disable trigger check_profile_texts;
    perform pg_temp.ok('and also if two people ask at the same moment', pg_temp.save('username', 'M0059_TWO') = '23505');
    alter table public.profiles enable trigger check_profile_texts;
    perform pg_temp.ok('3 and 30 characters are fine', pg_temp.save('username', 'a59') = 'done 1'
        and pg_temp.save('username', repeat('x', 30)) = 'done 1');
    perform pg_temp.ok('one''s own name can change its case', pg_temp.save('username', repeat('X', 30)) = 'done 1');
end $$;

-- ---------------------------------------------------------------------
-- 3. Lengths, and what was stored before there were any rules
-- ---------------------------------------------------------------------
do $$
declare
    v_text record;
begin
    for v_text in select * from (values ('display_name', 80), ('bio', 2000), ('location', 100), ('website', 300),
        ('github', 300), ('youtube', 300), ('avatar_path', 300), ('headline', 120)) as t (name, longest) loop
        perform pg_temp.ok(format('%s: %s characters are fine, one more is refused', v_text.name, v_text.longest),
            pg_temp.save(v_text.name, repeat('ü', v_text.longest)) = 'done 1'
            and pg_temp.save(v_text.name, repeat('ü', v_text.longest + 1)) = '23514');
    end loop;

    set local session_replication_role = replica;
    update public.profiles set username = 'first.last', bio = repeat('x', 5000) where id = pg_temp.uid(2);
    set local session_replication_role = origin;
    perform pg_temp.ok('old values do not get in the way of other changes', pg_temp.api(2, format(
        'update public.profiles set username = %L, bio = %L, headline = %L where id = auth.uid()', 'first.last', repeat('x', 5000), 'new')) = 'done 1');
    perform pg_temp.ok('or of a new follower', pg_temp.api(1, format('select public.set_follow(%L, true)', pg_temp.uid(2))) like 'done%');
    perform pg_temp.ok('but cannot be changed to other wrong ones', pg_temp.save('username', 'first.last2', 2) = '23514'
        and pg_temp.save('bio', repeat('y', 5000), 2) = '23514');
end $$;

-- ---------------------------------------------------------------------
-- 4. New accounts
-- ---------------------------------------------------------------------
do $$
begin
    perform pg_temp.ok('the username given at sign-up is kept', pg_temp.sign_up(11, '{"username": "M0059_Eleven"}') = 'M0059_Eleven|M0059_Eleven');
    perform pg_temp.ok('without one, it is neutral', pg_temp.sign_up(12, '{}') = 'builder_000000005912|builder_000000005912');
    perform pg_temp.ok('also with an empty one, or no data at all', pg_temp.sign_up(13, '{"username": ""}') like 'builder\_%'
        and pg_temp.sign_up(14, null) like 'builder\_%');
    perform pg_temp.ok('a wrong one is refused', pg_temp.sign_up(15, '{"username": "two words"}') = '23514');
    perform pg_temp.ok('and so is the account', not exists (select 1 from auth.users where id = pg_temp.uid(15)));
    perform pg_temp.ok('so is one that is taken, whatever the case', pg_temp.sign_up(16, '{"username": "m0059_ELEVEN"}') = '23505');
end $$;

-- ---------------------------------------------------------------------
-- 5. Connected accounts
-- ---------------------------------------------------------------------
insert into public.social_connections (user_id, provider, provider_user_id, provider_username)
    values (pg_temp.uid(1), 'discord', 'm0059', 'confirmed');
do $$
declare
    v_refused text;
begin
    perform pg_temp.ok('its owner can show it', pg_temp.api(1, 'update public.social_connections set is_public = true where user_id = auth.uid()') = 'done 1');
    select string_agg(column_name, ', ') into v_refused from information_schema.columns
        where table_schema = 'public' and table_name = 'social_connections' and column_name <> 'is_public'
          and pg_temp.api(1, format('update public.social_connections set %1$I = %1$I where user_id = auth.uid()', column_name)) <> '42501';
    perform pg_temp.ok('and change nothing else', v_refused is null, v_refused);
    perform pg_temp.ok('nor add one', pg_temp.api(2, $q$insert into public.social_connections (user_id, provider, provider_user_id, provider_username)
        values (auth.uid(), 'discord', 'm0059b', 'made up')$q$) = '42501');
    perform pg_temp.ok('and disconnect it', pg_temp.api(1, 'delete from public.social_connections where user_id = auth.uid()') = 'done 1');
end $$;

-- ---------------------------------------------------------------------
-- 6. Rights that nothing uses
-- ---------------------------------------------------------------------
create table public.m0059_new_table (id integer);
do $$
declare
    v_left text;
begin
    select string_agg(format('%s: %s %s', c.oid::regclass, r.name, p.name), ', ') into v_left
        from pg_class c, unnest(array['anon', 'authenticated']) as r (name), unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) as p (name)
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and has_table_privilege(r.name, c.oid, p.name);
    perform pg_temp.ok('no table, old or new, can be emptied or altered by visitors or signed-in people', v_left is null, v_left);
end $$;

rollback;
