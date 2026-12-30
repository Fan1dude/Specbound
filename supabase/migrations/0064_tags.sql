-- Migration: 0064_tags
-- Status: see migrations.md.
--
-- A project has up to ten tags, and Search finds them (docs/SCOPE.md §6).
--
-- 1. The tags, with commas between them: 'esp32,raspberry pi'. As text and not
--    as an array, because Search has to find a part of a tag, and the API cannot
--    look for that inside an array.
-- 2. Publishing copies them from the draft, restoring an older version copies
--    them back. Both functions are the ones of 0042; the added lines are marked
--    with 0064.
--
-- Rollback: 0064_tags_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- 1. A version from before does not know its tags: null.
alter table public.project_drafts add column tags text not null default ''
    constraint project_drafts_tags_check check (tags ~ '^([^,]{1,30}(,[^,]{1,30}){0,9})?$');
alter table public.builds add column tags text not null default ''
    constraint builds_tags_check check (tags ~ '^([^,]{1,30}(,[^,]{1,30}){0,9})?$');
alter table public.build_revisions add column tags text
    constraint build_revisions_tags_check check (tags ~ '^([^,]{1,30}(,[^,]{1,30}){0,9})?$');

-- 2.
create or replace function public.publish_draft(
    p_draft_id uuid,
    p_version_label text default null,
    p_publish_notes text default null
)
returns public.builds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_draft public.project_drafts;
    v_build public.builds;
    v_revision public.build_revisions;
    v_cover_path text;
    v_matching_media_count integer;
    v_base_slug text;
    v_slug text;
    v_suffix integer;
    v_version text;
    v_previous_version text;
    v_version_match text[];
    v_is_first_publish boolean;
    v_revision_title text;
begin
    -- Ownership -------------------------------------------------------
    select * into v_draft from public.project_drafts where id = p_draft_id;

    if v_draft is null then
        raise exception 'Draft not found.';
    end if;

    if v_draft.user_id <> auth.uid() then
        raise exception 'Only the draft owner can publish it.';
    end if;

    -- Server-side readiness re-validation, mirroring the rules in
    -- js/services/draftValidation.js — the client-side checklist is a UX
    -- convenience, this is the actual gate. progress/status need no
    -- equivalent check here: project_drafts' own CHECK constraints
    -- (added by 0042) already guarantee v_draft.progress/status can
    -- never be invalid by the time this function reads them.
    if length(trim(v_draft.title)) < 3 or length(trim(v_draft.title)) > 100 then
        raise exception 'Title must be between 3 and 100 characters.';
    end if;

    if length(trim(v_draft.description)) < 20 then
        raise exception 'Description must be at least 20 characters.';
    end if;

    if v_draft.category is null or trim(v_draft.category) = '' then
        raise exception 'A category is required.';
    end if;

    if v_draft.cover_media_id is null then
        raise exception 'A cover image is required.';
    end if;

    -- The cover must actually belong to this draft's own gallery — a
    -- stale/forged cover_media_id (deleted since, or never valid) must
    -- never be publishable.
    select count(*), max(storage_path) into v_matching_media_count, v_cover_path
    from public.project_media
    where draft_id = p_draft_id and id = v_draft.cover_media_id;

    if v_matching_media_count <> 1 then
        raise exception 'The selected cover image no longer belongs to this draft.';
    end if;

    v_is_first_publish := v_draft.published_build_id is null;

    -- First publish vs. republish ---------------------------------------
    if v_is_first_publish then
        v_version := coalesce(nullif(trim(p_version_label), ''), 'v1.0');

        v_base_slug := lower(trim(both '-' from regexp_replace(v_draft.title, '[^a-zA-Z0-9]+', '-', 'g')));

        if v_base_slug = '' then
            v_base_slug := 'project';
        end if;

        v_slug := v_base_slug;
        v_suffix := 1;

        while exists (select 1 from public.builds where slug = v_slug) loop
            v_suffix := v_suffix + 1;
            v_slug := v_base_slug || '-' || v_suffix;
        end loop;

        -- image_url is stored as a storage path, not a ready URL —
        -- reading it as a display URL requires resolving a signed URL
        -- first. visibility isn't set explicitly here — the column
        -- already defaults to 'public' on insert. status/progress now
        -- come from the draft itself, not a hardcoded literal -- 0042.
        insert into public.builds (
            user_id, title, slug, description, category,
            status, image_url, specifications, setup_inventory, progress, tags -- 0064
        )
        values (
            v_draft.user_id, v_draft.title, v_slug, v_draft.description, v_draft.category,
            v_draft.status, v_cover_path, v_draft.specifications, v_draft.setup_inventory, v_draft.progress, -- 0042
            v_draft.tags -- 0064
        )
        returning * into v_build;

        update public.project_drafts
            set published_build_id = v_build.id
            where id = p_draft_id;

        v_revision_title := 'Initial publish';
    else
        select * into v_build from public.builds where id = v_draft.published_build_id;

        if v_build is null then
            raise exception 'The build this draft was published to no longer exists.';
        end if;

        -- No version input exists in the editor UI (yet), and builds has
        -- no version column to read a "current" value from — version only
        -- lives on build_revisions. An explicit p_version_label always
        -- wins; otherwise republishing auto-bumps the minor version off
        -- the most recent existing revision for this build
        -- (v1.0 -> v1.1 -> v1.2, ...).
        if p_version_label is not null and trim(p_version_label) <> '' then
            v_version := trim(p_version_label);
        else
            select version into v_previous_version
            from public.build_revisions
            where build_id = v_build.id
            order by created_at desc
            limit 1;

            v_version_match := regexp_match(coalesce(v_previous_version, ''), '^v?(\d+)\.(\d+)$');

            if v_version_match is null then
                v_version := 'v1.1';
            else
                v_version := 'v' || v_version_match[1] || '.' || (v_version_match[2]::integer + 1);
            end if;
        end if;

        -- Publishing is the action that makes a project live: if it was
        -- unpublished (visibility='private'), republishing restores
        -- visibility='public' as part of this same update — the owner
        -- never has to publish and then separately re-publish visibility.
        -- status/progress are now actually updated here -- 0042 — this
        -- is the literal Finding 04 fix: previously this UPDATE never
        -- touched status at all, freezing it at whatever first publish
        -- set.
        update public.builds
            set title = v_draft.title,
                description = v_draft.description,
                category = v_draft.category,
                image_url = v_cover_path,
                specifications = v_draft.specifications,
                setup_inventory = v_draft.setup_inventory,
                status = v_draft.status, -- 0042
                progress = v_draft.progress, -- 0042
                tags = v_draft.tags, -- 0064
                visibility = 'public',
                updated_at = now()
            where id = v_build.id
            returning * into v_build;

        v_revision_title := coalesce(nullif(trim(p_publish_notes), ''), 'Documentation update');
    end if;

    -- Immutable revision log entry + content snapshot ----------------------
    -- progress/status now carry the draft's real, current values at the
    -- moment of publish -- 0042 — always non-null (v_draft.status/
    -- progress are themselves NOT NULL). The NULL build_revisions.status
    -- case only ever exists for revisions published before this
    -- migration; every future insert here is canonical. title/description
    -- here remain the changelog entry (see comment above) —
    -- snapshot_title/snapshot_description carry the actual project
    -- content.
    insert into public.build_revisions (
        build_id, user_id, title, description, version,
        progress, image_url, update_type, hours_worked, milestone, attachments,
        snapshot_title, snapshot_description, category, specifications, resources,
        setup_inventory, status, tags -- 0064
    )
    values (
        v_build.id, v_draft.user_id, v_revision_title,
        coalesce(nullif(trim(p_publish_notes), ''), ''),
        v_version, v_draft.progress, v_cover_path, -- 0042
        'documentation',
        null, false, '[]'::jsonb,
        v_draft.title, v_draft.description, v_draft.category, v_draft.specifications, v_draft.resources,
        v_draft.setup_inventory, v_draft.status, -- 0042
        v_draft.tags -- 0064
    )
    returning * into v_revision;

    -- Snapshot the draft's current gallery into this revision. Scoped to
    -- this draft's own project_media rows, so it can never pull in media
    -- belonging to a different draft.
    insert into public.revision_media (revision_id, storage_path, display_order, alt_text, is_cover)
    select v_revision.id, pm.storage_path, pm.display_order, pm.alt_text, pm.id = v_draft.cover_media_id
    from public.project_media pm
    where pm.draft_id = p_draft_id;

    return v_build;
end;
$$;

create or replace function public.restore_revision_to_draft(
    p_revision_id uuid,
    p_expected_draft_updated_at timestamptz default null
)
returns public.project_drafts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_revision public.build_revisions;
    v_build public.builds;
    v_draft public.project_drafts;
    v_new_cover_id uuid;
    v_resolved_progress integer;
    v_resolved_status text;
begin
    select * into v_revision from public.build_revisions where id = p_revision_id;

    if v_revision is null then
        raise exception 'Revision not found.';
    end if;

    select * into v_build from public.builds where id = v_revision.build_id;

    if v_build is null then
        raise exception 'The build this revision belongs to no longer exists.';
    end if;

    if v_build.user_id <> auth.uid() then
        raise exception 'Only the build owner can restore a revision.';
    end if;

    -- Lock the draft linked to this build (if one exists) before
    -- comparing/overwriting it, so a concurrent save from the owner's own
    -- editor tab can't slip in between the concurrency check and the
    -- write below.
    select * into v_draft
    from public.project_drafts
    where published_build_id = v_build.id
    for update;

    -- Progress is ALWAYS the revision's own historical value, verbatim —
    -- 0042. Never re-derived, never clamped beyond what its own CHECK
    -- constraint already guarantees.
    v_resolved_progress := v_revision.progress;

    -- Status: the revision's own recorded value if present; a legacy
    -- (pre-0042) revision has none, so it falls back to whatever's the
    -- best already-known-good current status -- the existing draft's own
    -- current status when restoring into one that already exists (it's
    -- already real and current), or the build's own current status when
    -- there's no draft yet to fall back on -- 0042.
    if v_draft is null then
        v_resolved_status := coalesce(v_revision.status, v_build.status);
    else
        v_resolved_status := coalesce(v_revision.status, v_draft.status);
    end if;

    -- Hard Model C, applied once to the resolved draft values only: a
    -- resolved 'completed' status paired with historical progress below
    -- 100 downgrades to 'in_progress' for the draft being written --
    -- the historical progress number itself is never rewritten -- 0042.
    if v_resolved_status = 'completed' and v_resolved_progress < 100 then
        v_resolved_status := 'in_progress';
    end if;

    if v_draft is null then
        -- No draft currently linked to this build (edge case — e.g. it
        -- was deleted after publishing). Nothing to race against, so no
        -- concurrency check applies; create one seeded from the snapshot.
        insert into public.project_drafts (
            user_id, title, description, category, specifications, resources,
            setup_inventory, published_build_id, progress, status, tags -- 0064
        )
        values (
            v_build.user_id, v_revision.snapshot_title, v_revision.snapshot_description,
            v_revision.category, v_revision.specifications, v_revision.resources,
            v_revision.setup_inventory, v_build.id, v_resolved_progress, v_resolved_status, -- 0042
            coalesce(v_revision.tags, v_build.tags) -- 0064
        )
        returning * into v_draft;
    else
        -- Optimistic concurrency: the client must supply the draft's
        -- updated_at as it last saw it. A mismatch (or no value supplied)
        -- means the draft has changed since — reject rather than silently
        -- overwrite newer unsaved/autosaved work.
        if p_expected_draft_updated_at is null or v_draft.updated_at <> p_expected_draft_updated_at then
            raise exception 'This draft has changed since you loaded it — refresh and try restoring again.';
        end if;

        update public.project_drafts
            set title = v_revision.snapshot_title,
                description = v_revision.snapshot_description,
                category = v_revision.category,
                specifications = v_revision.specifications,
                resources = v_revision.resources,
                setup_inventory = v_revision.setup_inventory,
                progress = v_resolved_progress, -- 0042
                status = v_resolved_status, -- 0042
                tags = coalesce(v_revision.tags, tags) -- 0064
            where id = v_draft.id
            returning * into v_draft;
    end if;

    -- Replace the draft's gallery with a fresh copy of this revision's
    -- media snapshot. This only deletes project_media ROWS, not the
    -- underlying Storage objects (SQL can't call the Storage API) — if
    -- the draft's prior images aren't referenced by any revision_media,
    -- their files become orphaned in Storage. Disclosed, accepted
    -- limitation for this milestone. The historical revision_media rows
    -- themselves are only ever read here, never written.
    delete from public.project_media where draft_id = v_draft.id;

    -- The new cover id is decided up front (not matched back after the
    -- fact by storage_path/display_order, and not carried through an
    -- unreferenced INSERT...RETURNING CTE — Postgres only guarantees a
    -- data-modifying CTE runs if the primary query actually references
    -- it, which a "select ... from source" final query here would not
    -- have done for a same-statement "inserted" CTE) so the single
    -- INSERT below is unambiguous and definitely executes.
    if exists (
        select 1 from public.revision_media
        where revision_id = v_revision.id and is_cover
    ) then
        v_new_cover_id := gen_random_uuid();
    else
        v_new_cover_id := null;
    end if;

    insert into public.project_media (id, draft_id, storage_path, display_order, alt_text)
    select
        case when rm.is_cover then v_new_cover_id else gen_random_uuid() end,
        v_draft.id, rm.storage_path, rm.display_order, rm.alt_text
    from public.revision_media rm
    where rm.revision_id = v_revision.id;

    update public.project_drafts
        set cover_media_id = v_new_cover_id
        where id = v_draft.id
        returning * into v_draft;

    return v_draft;
end;
$$;

commit;
