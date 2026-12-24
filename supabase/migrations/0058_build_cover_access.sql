-- Migration: 0058_build_cover_access
-- Status: see migrations.md.
--
-- A build's cover can now be read by whoever can see the build: everyone if
-- it is public, otherwise its owner. Until now a published file was readable
-- only through revision_media, and three older public builds have a cover that
-- was never recorded there ("Category B" in docs/STORAGE_ARCHITECTURE.md §8),
-- so the site shows a placeholder. New builds always record theirs.
--
-- As in 0055, the file must belong to the build's owner, so naming somebody
-- else's file as a cover opens nothing.
--
-- It also marks the bucket private. Production already is, by hand, but 0000
-- creates it public, and a project built from these files would serve every
-- draft's images to anyone with the address.
--
-- No rows of builds or files are changed.
--
-- Rollback: 0058_build_cover_access_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- Hash, because an address has no length limit.
create index builds_image_url_idx on public.builds using hash (image_url);

-- A cover is a bare path or, in old builds, the public address the site stored
-- back then, with %20 for a space (production has no other escape). The two are
-- a list to join because builds has access rules of its own: there, Postgres
-- uses the index only to compare image_url itself with a column. Taking
-- image_url apart, or (from 17.12 on) comparing it with something computed,
-- would read every build for every image.
create policy "Build covers are readable with the build" on storage.objects
    for select using (
        bucket_id = 'project-images'
        and exists (
            select 1
            from (values
                    (storage.objects.name),
                    ('https://xpxjqyraizntbtijzoyp.supabase.co/storage/v1/object/public/project-images/'
                        || replace(storage.objects.name, ' ', '%20'))
                ) as cover(address)
            join public.builds b on b.image_url = cover.address
            where b.user_id::text = storage.objects.owner_id
              and (b.visibility = 'public' or b.user_id = (select auth.uid()))
        )
    );

update storage.buckets set public = false where id = 'project-images' and public;

commit;
