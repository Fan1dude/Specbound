-- Migration 0056 legacy-upgrade test. NOT part of the main test loop:
--   1. npx supabase db reset --local --no-seed --version 0055
--   2. load fixtures/pre_0056_draft_links_fixture.sql
--   3. npx supabase migration up --local   (the Postgres log shows 1 link)
--   4. run this file
do $$
begin
    if (select published_build_id from public.project_drafts where id = '00000000-0000-0000-0000-000000005621') is not null then
        raise exception 'FAIL: the mismatched link survived' using errcode = 'M0056';
    end if;
    raise notice 'PASS: the mismatched link was cleared, and its draft kept';
    if (select published_build_id from public.project_drafts where id = '00000000-0000-0000-0000-000000005622') is null then
        raise exception 'FAIL: a matching link was cleared' using errcode = 'M0056';
    end if;
    raise notice 'PASS: the matching link was left alone';
end $$;
