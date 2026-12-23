-- Migration 0058 test —
-- supabase/tests/migration_0058_build_cover_access.test.sql
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises.

begin;

create function pg_temp.ok(p_name text, p_pass boolean, p_detail text default '')
returns void language plpgsql as $$
begin
    if p_pass is not true then
        raise exception 'FAIL: % %', p_name, p_detail using errcode = 'M0058';
    end if;
    raise notice 'PASS: %', p_name;
end;
$$;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-0000000058' || lpad(n::text, 2, '0'))::uuid;
$$;

-- The m0058 files this person can read (null: signed out), in any bucket.
create function pg_temp.readable(p_user uuid) returns text[] language plpgsql as $$
declare
    v_names text[];
begin
    perform set_config('request.jwt.claims', case when p_user is null then '{"role":"anon"}'
        else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true);
    execute 'set local role ' || case when p_user is null then 'anon' else 'authenticated' end;
    select coalesce(array_agg(name order by name collate "C"), '{}') into v_names
        from storage.objects where name like 'm0058%';
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v_names;
end;
$$;

-- 1 is the builder, 2 somebody else.
insert into auth.users (id, email)
select pg_temp.uid(n), 'm0058-' || n || '@example.test' from generate_series(1, 2) n;
insert into storage.buckets (id, name) values ('m0058-bucket', 'm0058-bucket');
insert into storage.objects (bucket_id, name, owner_id) values
    ('m0058-bucket', 'm0058/address.png', pg_temp.uid(1)),
    ('project-images', 'm0058/address.png', pg_temp.uid(1)),
    ('project-images', 'm0058/Screen shot 1.png', pg_temp.uid(1)),
    ('project-images', 'm0058-no-folder.png', pg_temp.uid(1)),
    ('project-images', 'm0058/path.png', pg_temp.uid(1)),
    ('project-images', 'm0058/private.png', pg_temp.uid(1)),
    ('project-images', 'm0058/not-a-cover.png', pg_temp.uid(1)),
    ('project-images', 'm0058/other-bucket.png', pg_temp.uid(1)),
    ('project-images', 'm0058/other-site.png', pg_temp.uid(1)),
    ('project-images', 'm0058/of-somebody-else.png', pg_temp.uid(2)),
    ('project-images', 'm0058/no-owner.png', null);

-- None of these has a version that records the cover.
insert into public.builds (user_id, title, slug, description, category, visibility, image_url)
select pg_temp.uid(1), 'x', 'm0058-' || row_number() over (), 'd', 'workstation', v.visibility, v.image_url
from (values
    ('public', 'https://xpxjqyraizntbtijzoyp.supabase.co/storage/v1/object/public/project-images/m0058/address.png'),
    ('public', 'https://xpxjqyraizntbtijzoyp.supabase.co/storage/v1/object/public/project-images/m0058/Screen%20shot%201.png'),
    ('public', 'https://xpxjqyraizntbtijzoyp.supabase.co/storage/v1/object/public/project-images/m0058-no-folder.png'),
    ('public', 'm0058/path.png'),
    ('private', 'https://xpxjqyraizntbtijzoyp.supabase.co/storage/v1/object/public/project-images/m0058/private.png'),
    ('public', 'https://xpxjqyraizntbtijzoyp.supabase.co/storage/v1/object/public/other/m0058/other-bucket.png'),
    ('public', 'https://xpxjqyraizntbtijzoyp.supabase.co/storage/v1/object/public/project-images/m0058/of-somebody-else.png'),
    ('public', 'm0058/of-somebody-else.png'),
    ('public', 'https://example.com/storage/v1/object/public/project-images/m0058/other-site.png'),
    ('public', 'm0058/no-owner.png'),
    ('public', null), ('public', '')
) as v(visibility, image_url);

select pg_temp.ok('everyone can read the covers of public builds, and nothing else of the builder''s',
    pg_temp.readable(null) = array['m0058-no-folder.png', 'm0058/Screen shot 1.png', 'm0058/address.png', 'm0058/path.png'],
    array_to_string(pg_temp.readable(null), ', '));
select pg_temp.ok('so can someone signed in',
    pg_temp.readable(pg_temp.uid(2)) = pg_temp.readable(null), array_to_string(pg_temp.readable(pg_temp.uid(2)), ', '));
select pg_temp.ok('a private build''s cover is for its owner',
    pg_temp.readable(pg_temp.uid(1)) = array['m0058-no-folder.png', 'm0058/Screen shot 1.png', 'm0058/address.png', 'm0058/path.png', 'm0058/private.png'],
    array_to_string(pg_temp.readable(pg_temp.uid(1)), ', '));

update public.builds set visibility = 'private' where user_id = pg_temp.uid(1);
select pg_temp.ok('hiding the builds hides their covers',
    pg_temp.readable(null) = '{}' and pg_temp.readable(pg_temp.uid(2)) = '{}');
select pg_temp.ok('the rule only allows reading', not exists (
    select 1 from pg_policies where schemaname = 'storage' and policyname = 'Build covers are readable with the build' and cmd <> 'SELECT'));

select pg_temp.ok('the bucket is private', not (select public from storage.buckets where id = 'project-images'));

-- Many builds must not make every image slower.
create function pg_temp.plan_when_signed_out(p_name text) returns text language plpgsql as $$
declare
    v_plan json;
begin
    set local role anon;
    execute format('explain (format json) select 1 from storage.objects where bucket_id = ''project-images'' and name = %L', p_name) into v_plan;
    reset role;
    return v_plan::text;
end;
$$;
set local session_replication_role = replica;
insert into public.builds (user_id, title, slug, description, category, visibility, image_url)
    select pg_temp.uid(3), 'x', 'm0058-many-' || g, 'd', 'workstation', 'public', 'm0058-many/' || g from generate_series(1, 20000) g;
analyze public.builds;
select pg_temp.ok('finding the build of an image does not read every build',
    plan like '%builds_image_url_idx%', plan) from pg_temp.plan_when_signed_out('m0058/address.png') as plan;

rollback;
