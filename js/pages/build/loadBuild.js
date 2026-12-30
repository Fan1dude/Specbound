import { getBuildBySlug } from "../../repositories/buildRepository.js";
import { getBuildRevisions, getRevisionById } from "../../repositories/revisionRepository.js";
import { getPublicProfile } from "../../repositories/profileRepository.js";
import { getRevisionMedia } from "../../repositories/mediaRepository.js";
import { getDraftByPublishedBuildId } from "../../repositories/draftRepository.js";
import { editBuildLog, restoreRevisionToDraft } from "../../repositories/publishRepository.js";
import { getCurrentUser } from "../../core/auth.js";
import { showToast } from "../../core/toast.js";
import { renderErrorState, renderLoadingState } from "../../utils/listState.js";
import { confirmDialog } from "../../utils/modal.js";
import { listSkeleton } from "../../utils/skeletons.js";
import { renderUnavailablePage } from "../../utils/unavailablePage.js";

import { renderBuild, renderRevisionView } from "./renderBuild.js";
import { renderSpecifications } from "./renderSpecifications.js";
import { renderResources } from "./renderResources.js";
import { renderSetupInventory } from "./renderSetupInventory.js";
import { renderTags } from "./renderTags.js";
import { renderTimeline } from "./renderTimeline.js";
import { showBuildLogDialog } from "../../components/BuildLogDialog.js";
import { renderComments } from "./renderComments.js";
import { renderLike } from "./renderLike.js";
import { renderSave } from "./renderSave.js";
import { recordBuildView } from "../../repositories/viewRepository.js";
import { ReportButton, wireReportButtons } from "../../components/ReportButton.js";

export async function loadBuild() {
    const params = new URLSearchParams(window.location.search);
    const slug = params.get("slug");
    const revisionId = params.get("revision");

    if (!slug) {
        window.location.href = "../../index.html";
        return;
    }

    // Primary: the build itself. Nothing below this point should be able
    // to clobber it once it's rendered — a secondary section failing
    // (revisions, comments, likes, saves) degrades that one section only.
    // Who is looking is asked at the same time. If that fails, they are
    // treated as signed out (no edit action, no like/save/comment compose,
    // anonymous view tracking), not shown a broken page.
    const viewer = getCurrentUser().catch(error => {
        console.error("Current user load error:", error);
        return null;
    });
    let build;

    try {
        build = await getBuildBySlug(slug);
    } catch (error) {
        console.error("Build page error:", error);
        showBuildLoadError();
        return;
    }

    if (!build) {
        renderUnavailablePage({
            title: "Project unavailable",
            description: "It may have been unpublished or deleted, or the link may be wrong.",
            link: { href: "../explore.html", label: "Explore Projects" }
        });
        return;
    }

    // Secondary: revision history. A real failure here is now
    // distinguishable from "this build genuinely has no revisions yet"
    // (see revisionRepository.js) — revisionsFailed tracks that
    // distinction so the timeline section below can show an honest error
    // instead of a misleading "no history" empty state. latestRevision
    // falls back to null either way, which renderBuild() already renders
    // sensible defaults for (0% progress, "v0.1", the build's own
    // updated_at as the date) — a revisions failure degrades the overview
    // stats, it doesn't block the rest of the primary build content.
    let revisionsFailed = false;

    const [profile, revisions, currentUser] = await Promise.all([
        // Secondary: creator profile — only affects the "Built by {name}"
        // byline, not whether the build itself can render.
        build.user_id
            ? getPublicProfile(build.user_id).catch(error => {
                console.error("Creator profile load error:", error);
                return null;
            })
            : null,
        getBuildRevisions(build.id).catch(error => {
            console.error("Revision history load error:", error);
            revisionsFailed = true;
            return [];
        }),
        viewer
    ]);

    build.profiles = profile;

    const latestRevision =
        revisions.length > 0
            ? revisions[revisions.length - 1]
            : null;

    // Primary render. Everything above this point that failed already
    // degraded to a safe fallback value rather than throwing, so reaching
    // here means the build itself is known-good — a failure inside this
    // block is a real rendering problem with the primary content, and
    // still gets the page-level error state.
    let coverShown;

    try {
        if (revisionId) {
            ({ coverShown } = await loadRevisionView(build, revisionId, currentUser));
        } else {
            // The edit action only ever makes sense for the build's own
            // owner, and only once a draft is actually linked to it — so
            // this is looked up (and the ownership check made) here, not
            // assumed. Everyone else sees no edit action at all.
            let editDraftId = null;

            if (currentUser && currentUser.id === build.user_id) {
                try {
                    const linkedDraft = await getDraftByPublishedBuildId(build.id);
                    editDraftId = linkedDraft?.id || null;
                } catch (error) {
                    console.error("Could not load this project's linked draft:", error);
                }
            }

            coverShown = renderBuild(build, latestRevision, { editDraftId });
            renderTags(build.tags);
            renderSpecifications(build.specifications || {});
            // resources only exist on build_revisions (see Milestone 5C) —
            // builds has no column for them, so "current" resources are the
            // latest revision's snapshot, not something read off `build`.
            renderResources(latestRevision?.resources ?? []);
            // setup_inventory, unlike resources, lives directly on `builds`
            // (migration 0035) — publish_draft() keeps it in sync there on
            // every publish, so the "current" view reads it straight off
            // the build like specifications, not off the latest revision.
            renderSetupInventory(build.setup_inventory ?? null);
            showPage();
        }
    } catch (error) {
        console.error("Build page error:", error);
        showBuildLoadError();
        return;
    }

    const coverSettled = Promise.resolve(coverShown).catch(error => console.error("Cover error:", error));

    // Secondary: the revision timeline. Shown as a distinct, honest error
    // (with its own scoped retry — re-fetching only the revisions, never
    // the build/comments/likes/saves that already rendered successfully)
    // rather than silently falling back to renderTimeline([]), which
    // would render "Start Your Project Log" and misleadingly imply this
    // build has no history at all.
    let timelineShown = null;

    if (revisionsFailed) {
        renderErrorState(document.getElementById("revisionTimeline"), {
            message: "Could not load this project's Build Timeline. Try again.",
            onRetry: () => retryTimeline(build, currentUser)
        });
    } else {
        timelineShown = showTimeline(revisions, build, currentUser)
            .catch(error => console.error("Timeline render error:", error));
    }

    // Comments, likes, and saves all belong to the build, not a
    // revision (see supabase/migrations/0007_comments.sql,
    // 0008_project_likes.sql, and 0009_saved_builds.sql) — same data
    // regardless of whether ?revision= is present. Each is independently
    // isolated: any one of them throwing (each already fails soft
    // internally for its own primary concern, but this guards against an
    // unexpected error escaping anyway) must not take down the others or
    // the already-rendered primary build content above.
    await Promise.all([
        timelineShown,
        renderComments(build, currentUser).catch(error => console.error("Comments render error:", error)),
        renderLike(build, currentUser).catch(error => console.error("Like render error:", error)),
        renderSave(build, currentUser).catch(error => console.error("Save render error:", error))
    ]);

    scrollToLinkedPart();

    try {
        renderReportAction(build, currentUser);
    } catch (error) {
        console.error("Report action render error:", error);
    }

    // Not awaited — the page has already rendered with the
    // pre-increment count, and recording a view isn't something the
    // rest of the page should wait on. As soon as the RPC resolves,
    // the visible counter is patched in place with the authoritative
    // value (which may be unchanged, if this view didn't count — see
    // record_build_view() for why: owner, private, or cooldown). views
    // is null, not a number, for a private build viewed by anyone other
    // than its owner (0019_fix_record_build_view_ambiguity.sql) — this
    // page never actually reaches that case itself (RLS already governs
    // whether the build's data loaded at all), but the RPC can be called
    // directly, so the null case is guarded here rather than assumed away.
    recordBuildView(build.id)
        .then(views => {
            const el = document.getElementById("overviewViews");

            if (el && views != null) el.textContent = views.toLocaleString();
        })
        // error.code/message are logged explicitly (not just the raw
        // error object) so a future RPC failure like 0019's is
        // diagnosable at a glance in the console, without expanding a
        // nested object — never surfaced to the visitor, this is a
        // background operation with no user-facing failure state.
        .catch(error => console.error("View recording error:", {
            buildId: build.id,
            code: error.code,
            message: error.message,
            error
        }));

    await coverSettled;
}

// Milestone 22 §8.3 — omitted entirely for a signed-out visitor or the
// build's own owner (reporting your own project isn't a real case, same
// "not against yourself" posture as renderComments.js's own canReport
// check).
function renderReportAction(build, currentUser) {
    const container = document.getElementById("buildReportAction");
    if (!container || !currentUser || currentUser.id === build.user_id) return;

    container.innerHTML = ReportButton({ targetType: "build", targetId: build.id });
    wireReportButtons(container);
}

async function showTimeline(revisions, build, currentUser) {
    const isOwner = Boolean(currentUser && currentUser.id === build.user_id);

    await renderTimeline(revisions, build.slug, { onEdit: isOwner ? editLog : null });

    async function editLog(revision) {
        const saved = await showBuildLogDialog({
            heading: "Edit Build Log",
            message: `This changes what you wrote about ${revision.version || "this version"}. The version itself stays as you published it.`,
            submitLabel: "Save",
            log: revision,
            titleRequired: true,
            save: log => editBuildLog(revision.id, log)
        });

        if (!saved) return;

        Object.assign(revision, saved);
        await showTimeline(revisions, build, currentUser);
        document.querySelector(`[data-edit-log="${CSS.escape(revision.id)}"]`)?.focus();
        showToast("Build Log saved.", "success");
    }
}

async function retryTimeline(build, currentUser) {
    const container = document.getElementById("revisionTimeline");

    renderLoadingState(container, "Loading the Build Timeline...", listSkeleton(3));

    try {
        const revisions = await getBuildRevisions(build.id);
        await showTimeline(revisions, build, currentUser);
    } catch (error) {
        console.error("Revision history load error:", error);
        renderErrorState(container, {
            message: "Could not load this project's Build Timeline. Try again.",
            onRetry: () => retryTimeline(build, currentUser)
        });
    }
}

// Notifications link to the comments. The browser looked for them when the page
// was still empty. Whoever scrolled in the meantime stays where they are.
function scrollToLinkedPart() {
    if (window.location.hash && window.scrollY === 0) {
        document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
}

function showPage() {
    document.getElementById("main")?.classList.remove("is-loading");
}

function showBuildLoadError() {
    renderUnavailablePage({
        title: "Project unavailable",
        description: "This project could not be loaded. Check your connection and try again."
    });
}

async function loadRevisionView(build, revisionId, currentUser) {
    const revision = await getRevisionById(revisionId);

    if (!revision || revision.build_id !== build.id) {
        showToast("That version could not be found for this project.", "error");

        // In place of this page, which would still be loading after Back.
        window.location.replace(`build.html?slug=${encodeURIComponent(build.slug)}`);
        return {};
    }

    const revisionMedia = await getRevisionMedia(revision.id);
    const canRestore = Boolean(currentUser && currentUser.id === build.user_id);

    const snapshot = await renderRevisionView(build, revision, revisionMedia, { canRestore });

    renderTags(revision.tags);
    renderSpecifications(snapshot.specifications);
    renderResources(snapshot.resources);
    renderSetupInventory(snapshot.setupInventory);

    if (canRestore) {
        setupRestoreButton(build, revision);
    }

    showPage();

    // Not the promise itself: whoever waits for this function would wait for it.
    return { coverShown: snapshot.coverShown };
}

export function setupRestoreButton(build, revision) {
    const button = document.getElementById("restoreRevisionBtn");

    if (!button) return;

    button.addEventListener("click", async () => {
        if (button.disabled) return;

        if (!revision.snapshot_title) {
            // Mirrors the disabled state renderRevisionView already sets
            // for this case — re-checked here rather than trusted solely
            // to the DOM attribute, the same lesson from the Milestone 5D
            // Publish-button bug (a disabled control not firing is not a
            // substitute for the handler knowing why it shouldn't proceed).
            showToast("This version is from before the content of versions was kept, so there is nothing to restore.", "warning");
            return;
        }

        const confirmed = await confirmDialog({
            title: `Restore ${revision.version || "this version"} into your editable draft?`,
            body:
                "This replaces your current draft's title, description, category, tags, specifications, resources, and gallery with this version's content. " +
                "Nothing published changes: this version and all others stay exactly as they are. " +
                "You'll review the restored draft and publish it yourself when you're ready.",
            confirmLabel: "Restore"
        });

        if (!confirmed) return;

        button.disabled = true;
        button.textContent = "Restoring...";

        try {
            // Fetched right before the call (not cached from page load) so
            // the concurrency check reflects the draft's real current
            // state, not a stale snapshot from whenever this page opened.
            const existingDraft = await getDraftByPublishedBuildId(build.id);
            const draft = await restoreRevisionToDraft(revision.id, existingDraft?.updated_at ?? null);

            window.location.href = `edit.html?draft=${encodeURIComponent(draft.id)}`;
        } catch (error) {
            console.error("Restore error:", error);

            showToast(error.message || "Could not restore this version.", "error");

            button.disabled = false;
            button.textContent = "Restore This Version";
        }
    });
}
