-- Rollback for: 0058_build_cover_access
--
-- The covers of the three older builds go back to the placeholder. The
-- bucket stays private: a public one would serve every draft's images.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

drop policy "Build covers are readable with the build" on storage.objects;
drop index public.builds_image_url_idx;

commit;
