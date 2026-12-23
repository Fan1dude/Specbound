-- Rollback for: 0059_profile_integrity
--
-- Usernames that were given or changed in the meantime stay as they are.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

alter default privileges in schema public
    grant truncate, references, trigger, maintain on tables to anon, authenticated;
grant truncate, references, trigger, maintain on all tables in schema public to anon, authenticated;

-- Taking the right away from the table takes it away from single columns too.
revoke update on public.social_connections, public.profiles from authenticated;
grant insert, update on public.social_connections to anon, authenticated;
grant insert, update, delete on public.profiles to anon, authenticated;

-- As 0040 left it.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    insert into public.profiles (
        id,
        username,
        display_name,
        bio,
        avatar_url
    )
    values (
        new.id,
        coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
        coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
        '',
        ''
    );

    return new;
end;
$$;

drop index public.profiles_username_any_case_key;
drop trigger check_profile_texts on public.profiles;
drop function public.check_profile_texts();

commit;
