-- Migration: 0062_sign_up_agreements
-- Status: see migrations.md.
--
-- Nobody gets an account without saying that they are 13 or older and live in
-- the United States, nor, once those are published, without agreeing to the
-- Terms of Service and the Privacy Policy (decisions 5 to 9 and 22 in
-- docs/milestones/MILESTONE_27B_ADULT_OWNER_DECISION_PACKET.md).
--
-- 1. What is required now, and what each person agreed to, and when.
-- 2. A new account needs all of it, also through the API.
-- 3. Who has an account can agree to a new version.
--
-- The website sends the answers with the sign-up. Apply this only after a
-- website that does so is live, or nobody can sign up.
--
-- Rollback: 0062_sign_up_agreements_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- 1. A version is the date of the text. A change of the wording alone keeps it;
-- one that matters gets a new one, and then everybody is asked again. The Terms
-- and the Privacy Policy get their rows when they are published.
create table public.required_agreements (
    document text primary key check (document in ('age_13', 'us_resident', 'terms', 'privacy')),
    version text not null check (version ~ '^\d{4}-\d{2}-\d{2}$')
);

insert into public.required_agreements (document, version) values
    ('age_13', '2026-12-23'),
    ('us_resident', '2026-12-23');

create table public.agreements (
    user_id uuid not null references auth.users (id) on delete cascade,
    document text not null,
    version text not null,
    agreed_at timestamptz not null default now(),
    primary key (user_id, document, version)
);

alter table public.required_agreements enable row level security;
alter table public.agreements enable row level security;
revoke all on public.required_agreements, public.agreements from public, anon, authenticated;
grant select on public.agreements to authenticated;

create policy "People can see what they agreed to"
    on public.agreements for select to authenticated
    using (user_id = (select auth.uid()));

-- As on every table, see 0054.
create trigger account_deletion_guard
    before insert or update on public.required_agreements
    for each row execute function public.guard_writes_during_account_deletion();
create trigger account_deletion_guard
    before insert or update on public.agreements
    for each row execute function public.guard_writes_during_account_deletion();

-- 2. `agreed` in the details of the account names the version of each document.
-- People can change those details later, but not what is recorded here.
create function public.record_sign_up_agreements()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_agreed jsonb := new.raw_user_meta_data -> 'agreed';
begin
    -- Not somebody signing up, but work on the database itself, such as putting
    -- back a backup.
    if session_user in ('postgres', 'supabase_admin') then
        return new;
    end if;

    if exists (
        select 1 from public.required_agreements as r
        where v_agreed ->> r.document is distinct from r.version
    ) then
        raise exception 'An account needs every agreement that is asked for when signing up.' using errcode = 'check_violation';
    end if;

    insert into public.agreements (user_id, document, version)
    select new.id, r.document, r.version from public.required_agreements as r;

    return new;
end;
$$;

create trigger record_sign_up_agreements
    after insert on auth.users
    for each row execute function public.record_sign_up_agreements();

-- 3. Same form as `agreed` above. Only what is required now can be recorded.
create function public.agree(p_agreed jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        raise exception 'You must be signed in.' using errcode = 'insufficient_privilege';
    end if;

    if jsonb_typeof(p_agreed) is distinct from 'object' or p_agreed = '{}' or exists (
        select 1 from jsonb_each_text(p_agreed) as a
        where not exists (
            select 1 from public.required_agreements as r
            where r.document = a.key and r.version = a.value
        )
    ) then
        raise exception 'This text has changed in the meantime. Reload the page and read it again.' using errcode = 'check_violation';
    end if;

    insert into public.agreements (user_id, document, version)
    select auth.uid(), a.key, a.value from jsonb_each_text(p_agreed) as a
    on conflict do nothing;
end;
$$;

revoke all on function public.record_sign_up_agreements(), public.agree(jsonb) from public, anon, authenticated;
grant execute on function public.agree(jsonb) to authenticated;

commit;
