-- Migration: 0055_media_file_ownership
-- Status: see migrations.md.
--
-- Makes storage.objects.owner_id, which Storage sets from the uploader's
-- verified JWT, the authority on who a project image belongs to:
--   * the read, update and delete policies on project images also require the
--     file to belong to the owner of the build or draft that grants access;
--   * project_media and revision_media only accept a file that owner uploaded.
--     This also covers publish_draft() and restore_revision_to_draft().
--
-- A file with no owner_id is no longer readable through a build. Existing
-- rows are not changed, but one that breaks the rule stops granting access.
-- Run the read-only check in migrations.md before and after applying. Signed URLs already
-- issued are not affected.
--
-- Numbering: 0044-0054 are reserved for the account-deletion work. This file depends on 0000-0043 only and works with or
-- without them. See "Numbering of 0055 and 0056" in migrations.md.
--
-- Touches: five storage.objects policies (replaced), one new function, two
-- new triggers. No data. Safe to apply without a frontend change.
--
-- Rollback: 0055_media_file_ownership_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- SECURITY DEFINER because the policies that apply to the caller would hide
-- the very rows this has to look at.
create function public.enforce_media_file_ownership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid;
begin
    if tg_table_name = 'project_media' then
        select pd.user_id into v_user_id
        from public.project_drafts as pd where pd.id = new.draft_id;
    else
        select b.user_id into v_user_id
        from public.build_revisions as br
        join public.builds as b on b.id = br.build_id
        where br.id = new.revision_id;
    end if;

    -- A draft image is uploaded before its row is written, so it must exist.
    -- Publishing copies rows, and one lost file should not block it: there,
    -- only a file that belongs to someone else is refused.
    if v_user_id is null or not exists (
        select 1 from storage.objects as so
        where so.bucket_id = 'project-images'
          and so.name = new.storage_path
          and so.owner_id = v_user_id::text
    ) and (
        tg_table_name = 'project_media'
        or exists (
            select 1 from storage.objects as so
            where so.bucket_id = 'project-images' and so.name = new.storage_path
        )
    ) then
        raise exception 'That image is not available. Upload it again and retry.';
    end if;

    return new;
end;
$$;

revoke all on function public.enforce_media_file_ownership() from public, anon, authenticated, service_role;

create trigger enforce_media_file_ownership
    before insert or update of storage_path, draft_id on public.project_media
    for each row execute function public.enforce_media_file_ownership();

create trigger enforce_media_file_ownership
    before insert or update of storage_path, revision_id on public.revision_media
    for each row execute function public.enforce_media_file_ownership();

drop policy "Public can read revision media for public builds" on storage.objects;
create policy "Public can read revision media for public builds" on storage.objects
    for select using (
        bucket_id = 'project-images'
        and exists (
            select 1 from public.revision_media rm
            join public.build_revisions br on br.id = rm.revision_id
            join public.builds b on b.id = br.build_id
            where rm.storage_path = storage.objects.name
              and b.visibility = 'public'
              and b.user_id::text = storage.objects.owner_id
        )
    );

drop policy "Owners can read their revision media" on storage.objects;
create policy "Owners can read their revision media" on storage.objects
    for select using (
        bucket_id = 'project-images'
        and owner_id = (select auth.uid()::text)
        and exists (
            select 1 from public.revision_media rm
            join public.build_revisions br on br.id = rm.revision_id
            join public.builds b on b.id = br.build_id
            where rm.storage_path = storage.objects.name
              and b.user_id = auth.uid()
        )
    );

drop policy "Owners can select their draft media files" on storage.objects;
create policy "Owners can select their draft media files" on storage.objects
    for select using (
        bucket_id = 'project-images'
        and owner_id = (select auth.uid()::text)
        and (storage.foldername(name))[1] = 'projects'
        and exists (
            select 1 from public.project_drafts d
            where d.id::text = (storage.foldername(name))[2]
            and d.user_id = auth.uid()
        )
    );

drop policy "Owners can update their draft media files" on storage.objects;
create policy "Owners can update their draft media files" on storage.objects
    for update using (
        bucket_id = 'project-images'
        and owner_id = (select auth.uid()::text)
        and (storage.foldername(name))[1] = 'projects'
        and exists (
            select 1 from public.project_drafts d
            where d.id::text = (storage.foldername(name))[2]
            and d.user_id = auth.uid()
        )
    );

-- A published copy still protects a file from its owner's own editor, but
-- only that owner's builds count.
drop policy "Owners can delete their draft media files" on storage.objects;
create policy "Owners can delete their draft media files" on storage.objects
    for delete using (
        bucket_id = 'project-images'
        and owner_id = (select auth.uid()::text)
        and (storage.foldername(name))[1] = 'projects'
        and exists (
            select 1 from public.project_drafts d
            where d.id::text = (storage.foldername(name))[2]
            and d.user_id = auth.uid()
        )
        and not exists (
            select 1 from public.revision_media rm
            join public.build_revisions br on br.id = rm.revision_id
            join public.builds b on b.id = br.build_id
            where rm.storage_path = storage.objects.name
              and b.user_id = auth.uid()
        )
    );

commit;
