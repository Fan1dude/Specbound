-- Migration: 0059_profile_integrity
-- Status: see migrations.md.
--
-- The site saves profiles directly through the API, so the rules of its forms
-- have to hold here as well:
--
-- 1. People can change only what the site lets them change in their profile.
-- 2. A new username has 3 to 30 letters, digits or underscores, as the sign-up
--    form asks, and is not somebody else's in other upper and lower case.
-- 3. The texts have a maximum length.
-- 4. An account made without a username gets a neutral one, not the first part
--    of its email address: everybody can read usernames.
-- 5. Of a connected account, people can change only whether it is shown.
-- 6. Visitors and signed-in people lose rights on tables that nothing uses,
--    such as emptying one. No API call offers that; it is a second lock.
--
-- What is already stored is neither changed nor refused: an old username or
-- text that breaks a rule stays until its owner changes it. There is one
-- exception. If two usernames differ in nothing but case and there is no
-- account behind one of the profiles, that one gets a neutral name: nobody
-- could sign in to change it. If two people with accounts have such names,
-- this migration stops and changes nothing (see migrations.md).
--
-- Rollback: 0059_profile_integrity_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- 1. A column that is added later has to be added here too, if people may set it.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (
    username, display_name, headline, bio, location, website, github, youtube,
    building_since_year, featured_build_id, avatar_path,
    onboarding_welcomed_at, guidelines_accepted_at, guidelines_accepted_version
) on public.profiles to authenticated;

-- 2 and 3. A trigger rather than constraints: those would refuse every later
-- change to a profile with an old value, even a new follower.
create function public.check_profile_texts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    v_old jsonb := to_jsonb(old);
    v_new jsonb := to_jsonb(new);
    v_text record;
begin
    -- Settings shows these messages as they are. Sign-up can't: it looks the
    -- name up itself when it was refused.
    if new.username is distinct from old.username then
        if new.username !~ '^[A-Za-z0-9_]{3,30}$' then
            raise exception 'A username has 3 to 30 letters, numbers or underscores.'
                using errcode = 'check_violation';
        end if;

        -- The index below decides; this only says it in plain words.
        if exists (
            select 1 from public.profiles as p
            where lower(p.username) = lower(new.username) and p.id <> new.id
        ) then
            raise exception 'That username is already taken.' using errcode = 'unique_violation';
        end if;
    end if;

    for v_text in
        select * from (values
            ('display_name', 'display name', 80),
            ('bio', 'bio', 2000),
            ('location', 'location', 100),
            ('website', 'website address', 300),
            ('github', 'GitHub address', 300),
            ('youtube', 'YouTube address', 300),
            ('avatar_path', 'path of the picture', 300)
        ) as t (name, label, longest)
    loop
        if char_length(v_new ->> v_text.name) > v_text.longest
            and v_new ->> v_text.name is distinct from v_old ->> v_text.name then
            raise exception 'The % can have at most % characters.', v_text.label, v_text.longest
                using errcode = 'check_violation';
        end if;
    end loop;

    return new;
end;
$$;

create trigger check_profile_texts
    before insert or update of username, display_name, bio, location, website, github, youtube, avatar_path
    on public.profiles
    for each row execute function public.check_profile_texts();

update public.profiles as p
set username = 'builder_' || right(p.id::text, 12)
where not exists (select 1 from auth.users as u where u.id = p.id)
    and exists (select 1 from public.profiles as other where lower(other.username) = lower(p.username) and other.id <> p.id);

create unique index profiles_username_any_case_key on public.profiles (lower(username));

-- 4.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_username text := coalesce(
        nullif(new.raw_user_meta_data->>'username', ''),
        'builder_' || right(new.id::text, 12)
    );
begin
    insert into public.profiles (id, username, display_name, bio, avatar_url)
    values (new.id, v_username, v_username, '', '');

    return new;
end;
$$;

-- 5. The other columns are what Discord confirmed (sync_discord_identity).
revoke insert, update on public.social_connections from anon, authenticated;
grant update (is_public) on public.social_connections to authenticated;

-- 6. For the tables there are, and for new ones.
revoke truncate, references, trigger, maintain on all tables in schema public from anon, authenticated;
alter default privileges in schema public
    revoke truncate, references, trigger, maintain on tables from anon, authenticated;

commit;
