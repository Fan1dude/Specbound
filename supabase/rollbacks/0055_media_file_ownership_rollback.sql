-- Rollback for: 0055_media_file_ownership
--
-- WARNING: removes an ownership check. Restores the 0001/0002/0014 policies.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

drop trigger if exists enforce_media_file_ownership on public.project_media;
drop trigger if exists enforce_media_file_ownership on public.revision_media;
drop function if exists public.enforce_media_file_ownership();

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
        )
    );

drop policy "Owners can read their revision media" on storage.objects;
create policy "Owners can read their revision media" on storage.objects
    for select using (
        bucket_id = 'project-images'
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
        and (storage.foldername(name))[1] = 'projects'
        and exists (
            select 1 from public.project_drafts d
            where d.id::text = (storage.foldername(name))[2]
            and d.user_id = auth.uid()
        )
    );

drop policy "Owners can delete their draft media files" on storage.objects;
create policy "Owners can delete their draft media files" on storage.objects
    for delete using (
        bucket_id = 'project-images'
        and (storage.foldername(name))[1] = 'projects'
        and exists (
            select 1 from public.project_drafts d
            where d.id::text = (storage.foldername(name))[2]
            and d.user_id = auth.uid()
        )
        and not exists (
            select 1 from public.revision_media rm
            where rm.storage_path = storage.objects.name
        )
    );

commit;
