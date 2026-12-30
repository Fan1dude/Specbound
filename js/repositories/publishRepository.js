import { supabase } from "../core/supabase.js";

// Calls the SECURITY DEFINER publish_draft() function — the only path
// allowed to write builds/build_revisions/revision_media (see
// supabase/migrations/0002_publish_draft_and_visibility.sql). Ownership
// and readiness are re-validated server-side; a rejected publish surfaces
// here as a thrown Postgres error with a human-readable message.
//
// `log` is the text of the Build Log, named as in build_revisions. With any,
// both are saved together or not at all (supabase/migrations/0061_build_logs.sql).
export async function publishDraft(draftId, { log = null } = {}) {
    const hasLog = Object.values(log || {}).some(Boolean);

    const { data, error } = hasLog
        ? await supabase.rpc("publish_draft_with_log", { p_draft_id: draftId, ...toLogArguments(log) })
        : await supabase.rpc("publish_draft", { p_draft_id: draftId });

    if (error) throw error;

    return data;
}

// Changes the text of a published Build Log, and nothing else in that version.
// Ownership is re-validated server-side. Returns the changed revision.
export async function editBuildLog(revisionId, log) {
    const { data, error } = await supabase.rpc("edit_build_log", {
        p_revision_id: revisionId,
        ...toLogArguments(log)
    });

    if (error) throw error;

    return data;
}

function toLogArguments(log) {
    return {
        p_title: log.title || null,
        p_description: log.description || null,
        p_reason: log.reason || null,
        p_learned: log.learned || null,
        p_next_step: log.next_step || null
    };
}

// Calls the SECURITY DEFINER restore_revision_to_draft() function (see
// supabase/migrations/0005_revision_history_and_restore.sql). Ownership is
// re-validated server-side. expectedDraftUpdatedAt implements optimistic
// concurrency — pass the draft's updated_at exactly as last fetched; the
// server rejects the restore (rather than silently overwriting) if it no
// longer matches, e.g. because the owner has an editor tab open with
// unsaved/autosaved changes made after that fetch. Pass null only when no
// draft is linked to the build yet (nothing to race against).
export async function restoreRevisionToDraft(revisionId, expectedDraftUpdatedAt = null) {
    const { data, error } = await supabase.rpc("restore_revision_to_draft", {
        p_revision_id: revisionId,
        p_expected_draft_updated_at: expectedDraftUpdatedAt
    });

    if (error) throw error;

    return data;
}

// Calls the SECURITY DEFINER set_build_visibility() function (see
// supabase/migrations/0006_unpublish.sql) — the only direct way to change
// builds.visibility. Creates no revision. Republishing (publishDraft())
// separately restores visibility to "public" on its own — this is only
// ever called to unpublish (visibility "private") from the current UI.
export async function setBuildVisibility(buildId, visibility) {
    const { data, error } = await supabase.rpc("set_build_visibility", {
        p_build_id: buildId,
        p_visibility: visibility
    });

    if (error) throw error;

    return data;
}

// Archives a published project or brings it back. Who can read it stays the
// same (supabase/migrations/0063_archive_projects.sql). For a draft that was
// never published, see draftRepository.setDraftArchived().
export async function setBuildArchived(buildId, archived) {
    const { data, error } = await supabase.rpc("set_build_archived", {
        p_build_id: buildId,
        p_archived: archived
    });

    if (error) throw error;

    return data;
}

// Calls the SECURITY DEFINER delete_build() function (see
// supabase/migrations/0043_delete_build.sql) — Launch Readiness Audit
// Finding 02, published builds only. Ownership is re-validated
// server-side. Permanently deletes the build and everything that exists
// only because it does (revisions, comments, likes, saves, view
// cooldowns, notifications); the linked draft survives, unpublished.
// Returns the array of Storage paths the caller must now remove — the
// database delete and that removal are two separate steps, not one
// atomic operation; see deleteBuildStorageFiles() in imageService.js
// for the second half.
export async function deleteBuild(buildId) {
    const { data, error } = await supabase.rpc("delete_build", {
        p_build_id: buildId
    });

    if (error) throw error;

    return data || [];
}
