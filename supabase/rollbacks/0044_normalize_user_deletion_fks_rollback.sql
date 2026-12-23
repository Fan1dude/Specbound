-- Rollback for: 0044_normalize_user_deletion_fks
--
-- Nothing to undo on production: 0044 converged every database to the shape
-- production already had, so there it changed nothing. An earlier version of
-- this file "restored" ON DELETE CASCADE on all three columns. Production
-- never had that, and it would have made deleting an Auth user silently
-- delete that user's published builds.
--
-- This checks the shape and changes nothing. A disposable local database
-- that needs the old reconstructed baseline should be reset to 0043.

begin;

do $$
begin
    if exists (
        select 1 from pg_constraint
        where conrelid in ('public.profiles'::regclass, 'public.builds'::regclass)
          and contype = 'f'
          and confrelid = 'auth.users'::regclass
    ) or not exists (
        select 1 from pg_constraint
        where conrelid = 'public.build_revisions'::regclass
          and contype = 'f'
          and confrelid = 'auth.users'::regclass
          and confdeltype = 'a'
    ) then
        raise exception 'Unexpected foreign keys to auth.users: this is not the shape 0044 leaves. Investigate before going further.';
    end if;
end $$;

commit;
