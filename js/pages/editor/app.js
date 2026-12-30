import { loadNavbar, loadFooter } from "../../core/layout.js";
import { requireAuth } from "../../core/auth.js";
import { showToast } from "../../core/toast.js";
import { getDraft, updateDraft } from "../../repositories/draftRepository.js";
import { publishDraft, setBuildVisibility } from "../../repositories/publishRepository.js";
import { getBuildById } from "../../repositories/buildRepository.js";
import { getMyPublishedBuildCount } from "../../repositories/dashboardRepository.js";
import { createAutosaveController } from "../../services/draftAutosave.js";
import { renderOverviewSection } from "./renderOverviewSection.js";
import { renderSpecificationsSection } from "./renderSpecificationsSection.js";
import { renderSetupInventorySection } from "./renderSetupInventorySection.js";
import { renderResourcesSection } from "./renderResourcesSection.js";
import { renderGallerySection } from "./renderGallerySection.js";
import { renderReadinessChecklist } from "./renderReadinessChecklist.js";
import { renderDangerZoneSection } from "./renderDangerZoneSection.js";
import { renderContextualHints } from "./renderContextualHints.js";
import { setupEditorTabs } from "./editorTabs.js";
import { setEditorStatus } from "./editorStatus.js";
import { maybeShowRecoveryBanner } from "./draftRecoveryBanner.js";
import { confirmDialog } from "../../utils/modal.js";
import { renderUnavailablePage } from "../../utils/unavailablePage.js";
import { showFirstPublishDialog } from "../../components/FirstPublishDialog.js";
import { requireGuidelinesAcceptance } from "../../components/GuidelinesGate.js";
import { showBuildLogDialog } from "../../components/BuildLogDialog.js";

loadNavbar("../../");
loadFooter("../../");

setupEditorTabs();

const params = new URLSearchParams(window.location.search);
const draftId = params.get("draft");

if (!draftId) {
    window.location.href = "../upload.html";
} else {
    initEditor(draftId);
}

// The browser can bring this page back as it was when someone left it, for
// example to sign in. If it was still waiting for the draft then, it would
// wait, and stay closed, for good.
window.addEventListener("pageshow", event => {
    if (event.persisted && document.getElementById("main")?.inert) window.location.reload();
});

async function initEditor(id) {
    const user = await requireAuth("../login.html");
    if (!user) return;

    let draft;

    try {
        draft = await getDraft(id);
    } catch (error) {
        console.error("Draft load error:", error);
        // Not just a toast: the form underneath would still accept typing,
        // with no draft to save it to.
        renderUnavailablePage({
            title: "Project unavailable",
            description: "This project could not be loaded. Nothing in it has been changed. Check your connection and try again."
        });
        return;
    }

    if (!draft) {
        showToast("That draft doesn't exist, or you don't have access to it.", "error");
        setTimeout(() => {
            window.location.href = "../upload.html";
        }, 1200);
        return;
    }

    document.getElementById("editorTitle").textContent = draft.title || "Untitled project";

    // One autosave controller for the whole draft, shared by every section,
    // so there is exactly one save pipeline and one status indicator — not
    // a separate one per section.
    const statusEl = document.getElementById("editorSaveStatus");

    // Readiness previews what publish_draft() requires server-side — it
    // gates the Publish button, though the server re-validates regardless.
    // Reads Overview's fields live from the DOM and Gallery's media count
    // via a simple pushed variable (Gallery loads/mutates asynchronously
    // and independently of the autosave pipeline, so it notifies rather
    // than being polled).
    let mediaCount = 0;
    let isReady = false;
    let isPublishing = false;
    let isPublishOpen = false;
    let isUnpublishing = false;
    let visibility = "public";

    const publishBtn = document.getElementById("editorPublishBtn");
    const publishHint = document.getElementById("editorPublishHint");
    const unpublishBtn = document.getElementById("editorUnpublishBtn");
    const publishBadge = document.getElementById("editorPublishBadge");
    const viewLiveLink = document.getElementById("editorViewLiveLink");

    // Assigned once renderDangerZoneSection() runs, below — declared here
    // so showPublished() (called both from the initial published-build
    // load and from a first-time publish during this same session) can
    // reveal the Danger Zone the moment a build actually exists, not only
    // on page load.
    let dangerZone;

    const readiness = renderReadinessChecklist(() => mediaCount, ready => {
        isReady = ready;
        updatePublishBtn();
    });

    function updatePublishBtn() {
        if (publishBtn) {
            publishBtn.disabled = isPublishing || !isReady;

            // A disabled <button> never fires a click event at all — with
            // no explanation, that reads as "the button doesn't work"
            // rather than "readiness isn't met yet." A title/tooltip
            // attribute doesn't reliably do this: disabled elements
            // generally don't show their title on hover, so this is a
            // visible line of text instead, not just a devtools-visible
            // attribute.
            if (publishHint) {
                publishHint.hidden = !(!isReady && !isPublishing);
            }

            if (isPublishing) {
                publishBtn.textContent = "Publishing...";
            } else if (!draft.published_build_id) {
                publishBtn.textContent = "Publish";
            } else if (visibility === "private") {
                // Publishing is the action that makes a project live again —
                // there's no separate "make public" step, so the button
                // makes that explicit rather than reading like a routine
                // content update.
                publishBtn.textContent = "Publish Again";
            } else {
                publishBtn.textContent = "Update Live Version";
            }
        }

        if (unpublishBtn) {
            // Only offered once there's something live to take down, and
            // only while it actually is live — once unpublished, the way
            // back is Publish/"Publish Again", not a second button.
            unpublishBtn.hidden = !draft.published_build_id || visibility !== "public";
            unpublishBtn.disabled = isUnpublishing;
            unpublishBtn.textContent = isUnpublishing ? "Unpublishing..." : "Unpublish";
        }
    }

    function showPublished(build) {
        draft.published_build_id = build.id;
        visibility = build.visibility || "public";

        if (publishBadge) {
            if (visibility === "private") {
                publishBadge.textContent = "Unpublished";
                publishBadge.classList.remove("badge-success");
                publishBadge.classList.add("badge-unpublished");
            } else {
                publishBadge.textContent = "Published";
                publishBadge.classList.remove("badge-unpublished");
                publishBadge.classList.add("badge-success");
            }
        }

        if (viewLiveLink) {
            viewLiveLink.href = `../build/build.html?slug=${encodeURIComponent(build.slug)}`;
            viewLiveLink.textContent = visibility === "private" ? "Preview (unpublished) →" : "View live project →";
            viewLiveLink.hidden = false;
        }

        updatePublishBtn();
        dangerZone?.refresh();
    }

    if (draft.published_build_id) {
        getBuildById(draft.published_build_id)
            .then(build => {
                if (build) {
                    showPublished(build);
                } else {
                    // The draft is linked to a build, but that build wasn't
                    // readable — RLS silently returns no row rather than an
                    // error here (see buildRepository.getBuildById), so this
                    // isn't a thrown exception to catch below. Previously
                    // this left the badge/button silently showing stale
                    // "public" defaults with no indication anything was
                    // wrong. Surfacing it so a real problem (e.g. the build
                    // was deleted) isn't mistaken for "Publish Again doing
                    // nothing."
                    console.error("Published build not found or not readable:", draft.published_build_id);
                    showToast("Could not load this project's published status — try refreshing.", "error");

                    // draft.published_build_id existing proves this WAS
                    // published at least once — leaving the badge at its
                    // raw-HTML "Draft" default here would misleadingly
                    // claim the opposite. Exact current visibility is
                    // unknown, so this doesn't call showPublished() (which
                    // would also claim a specific, unverified visibility);
                    // it just stops the badge from actively lying.
                    if (publishBadge) {
                        publishBadge.textContent = "Published";
                        publishBadge.classList.remove("badge-unpublished");
                    }
                }
            })
            .catch(error => {
                console.error("Could not load published build:", error);
                showToast("Could not load this project's published status — try refreshing.", "error");
            });
    }

    // `log`: the text of the Build Log. Throws if anything fails.
    async function publish(log) {
        isPublishing = true;
        updatePublishBtn();

        try {
            // Milestone 21: must be read BEFORE publishDraft() below, never
            // after — counting published builds once the new one already
            // exists would always return >=1, making "was this the first
            // publish?" permanently unanswerable that way. `null` (query
            // failed) is kept distinct from `0` so a failure fails closed
            // (no celebration) rather than guessing.
            const publishedCountBeforePublish = await getMyPublishedBuildCount(user.id).catch(error => {
                console.error("Could not check prior publish count:", error);
                return null;
            });

            // Publish reads project_drafts server-side, so anything still
            // only in the local autosave buffer or debounce window has to
            // reach the server first, or publishing could snapshot stale
            // content.
            await autosave.flushNow();

            const build = await publishDraft(draft.id, { log });

            showPublished(build);

            return { build, publishedCountBeforePublish };
        } finally {
            isPublishing = false;
            updatePublishBtn();
        }
    }

    publishBtn?.addEventListener("click", async () => {
        if (isPublishing || isPublishOpen) return;

        if (!isReady) {
            // A disabled button shouldn't dispatch a click at all, so
            // reaching this with isReady false means either state managed
            // to desync from the DOM, or this fired some other way — either
            // way, say so instead of returning silently.
            showToast("Complete the readiness checklist before publishing.", "warning");
            return;
        }

        isPublishOpen = true;

        try {
            // Milestone 22 §7 — the first of two possible first-time gates
            // (publishing or commenting, whichever a builder does first);
            // resolves immediately (true) for every account that's already
            // accepted, so this is a no-op read on every publish after the
            // first.
            if (!(await requireGuidelinesAcceptance(user.id, "../../"))) return;

            // The first version speaks for itself. Every later one is a
            // step in the project, so ask what it was. The dialog shows
            // what went wrong itself, and keeps the text.
            const published = draft.published_build_id
                ? await showBuildLogDialog({
                    heading: "Add a Build Log",
                    message: "This becomes the next entry in your project's timeline. You can leave it empty and write it later.",
                    submitLabel: "Publish update",
                    bufferId: `log:${draft.id}`,
                    save: publish
                })
                : await publish();

            if (!published) return;

            const { build, publishedCountBeforePublish } = published;

            showToast("Project published.", "success");

            // Strictly === 0, not falsy — a failed pre-count (null) must
            // never celebrate. Two tabs publishing near-simultaneously
            // could both read 0 and both celebrate once each; accepted as
            // rare, low-stakes, cosmetic duplication, not a defect worth a
            // DB lock or a persisted "celebrated" flag over.
            if (publishedCountBeforePublish === 0) {
                showFirstPublishDialog({
                    buildUrl: `../build/build.html?slug=${encodeURIComponent(build.slug)}`,
                    pathPrefix: "../../"
                });
            }
        } catch (error) {
            // Log the full error object, not just .message — Postgrest
            // errors carry .details/.hint/.code too, and a thrown
            // non-Postgrest error (e.g. a network failure) may not have a
            // usable .message at all, which is exactly the shape that goes
            // silent if the fallback string is skipped.
            console.error("Publish error:", error);
            showToast(error?.message || "Could not publish this project. Check the console for details.", "error");
        } finally {
            isPublishOpen = false;
        }
    });

    unpublishBtn?.addEventListener("click", async () => {
        if (isUnpublishing || !draft.published_build_id) return;

        const confirmed = await confirmDialog({
            title: "Unpublish this project?",
            body:
                "It will no longer appear on Home, Explore, or your Builder Archive, and direct links will stop working for other people. " +
                "Nothing is deleted — your drafts, gallery, and full version history stay exactly as they are, and you can publish again anytime.",
            confirmLabel: "Unpublish",
            danger: true
        });

        if (!confirmed) return;

        isUnpublishing = true;
        updatePublishBtn();

        try {
            const build = await setBuildVisibility(draft.published_build_id, "private");

            visibility = build.visibility;

            if (publishBadge) {
                publishBadge.textContent = "Unpublished";
                publishBadge.classList.remove("badge-success");
                publishBadge.classList.add("badge-unpublished");
            }

            if (viewLiveLink) {
                viewLiveLink.textContent = "Preview (unpublished) →";
            }

            showToast("Project unpublished.", "success");
        } catch (error) {
            console.error("Unpublish error:", error);
            showToast(error.message || "Could not unpublish this project.", "error");
        } finally {
            isUnpublishing = false;
            updatePublishBtn();
        }
    });

    const autosave = createAutosaveController({
        draftId: draft.id,
        save: fields => updateDraft(draft.id, fields),
        onStatusChange: (status, savedAt, error) => {
            setEditorStatus(statusEl, status, savedAt, error);
            readiness.update();
        }
    });

    setEditorStatus(statusEl, "saved", draft.updated_at);

    const overview = renderOverviewSection(draft, autosave);
    const specifications = renderSpecificationsSection(draft, autosave);
    const resources = renderResourcesSection(draft, autosave);
    const setupInventory = renderSetupInventorySection(draft, autosave);

    // Until here, edit.html keeps the whole form inert: the draft would have
    // replaced whatever was typed while it was loading.
    document.getElementById("main")?.removeAttribute("inert");

    // Launch Readiness Audit Finding 02 — published-build deletion only;
    // hidden/disabled by renderDangerZoneSection() itself for a draft
    // that's never been published (see that module's own comment).
    // onDeleted() mirrors showPublished()'s own mutation style (draft is
    // already a plain object other flows update in place) to bring this
    // draft back to its unpublished state without a page reload: publish
    // becomes available again immediately, and the Danger Zone hides
    // itself now that there's no published build left to delete.
    dangerZone = renderDangerZoneSection(draft, {
        onDeleted: () => {
            draft.published_build_id = null;
            visibility = "public";

            if (publishBadge) {
                publishBadge.textContent = "Draft";
                publishBadge.classList.remove("badge-success", "badge-unpublished");
            }

            if (viewLiveLink) {
                viewLiveLink.hidden = true;
            }

            updatePublishBtn();
            dangerZone.refresh();
        }
    });

    // renderReadinessChecklist() ran its own one-time initial update()
    // before any of the three lines above — at that point fieldTitle/
    // fieldDescription/fieldCategory were still empty (renderOverviewSection
    // hadn't populated them from `draft` yet), so the checklist's very
    // first render always showed everything incomplete regardless of what
    // the loaded draft actually contains. Nothing before this line
    // re-checks it: applyFields() (called by renderOverviewSection above)
    // only sets DOM values, it doesn't call readiness.update() itself. In
    // practice this was masked by Gallery's own initial media-count
    // callback also calling readiness.update() once its async fetch
    // resolves — but that's incidental (a different section's unrelated
    // callback happening to also fix this one), not a real correctness
    // guarantee, and shows a real "everything incomplete" flash on load
    // for a fully-ready draft (or a genuinely stuck stale state, on a slow
    // connection or if Gallery is ever refactored) until it fires. Calling
    // it explicitly here makes the checklist correct immediately, the
    // moment Overview/Specifications/Resources have applied the loaded
    // draft's real values — Gallery's own call after this remains needed
    // for hasCoverImage specifically, which nothing above can report.
    readiness.update();

    // Milestone 21: purely informational, never a publish gate — not
    // awaited, since nothing else on the page depends on it and a slow
    // or failed check (fails closed internally, see its own comment)
    // must never delay the rest of the editor loading.
    renderContextualHints(user.id);

    renderGallerySection(draft, count => {
        mediaCount = count;
        readiness.update();
    });

    // A recovered buffer can contain fields from any section that shares
    // this draft's autosave controller (title/description/category,
    // specifications, resources — Gallery never buffers, see its own
    // comment). Every section's applyFields is a no-op for keys it doesn't
    // own, so calling all three with the same full buffer is safe and
    // correctly restores whichever fields were actually pending, instead of
    // only ever restoring Overview's three fields. Same reload-timing gap
    // as above applies here too — applyFields() alone doesn't re-check
    // readiness, so a restored buffer that happens to complete the
    // checklist (e.g. the recovered text pushes description over the
    // minimum) wouldn't reflect that until something else incidentally
    // re-triggered it.
    function applyRestoredFields(fields) {
        overview.applyFields(fields);
        specifications.applyFields(fields);
        resources.applyFields(fields);
        setupInventory.applyFields(fields);
        readiness.update();
    }

    maybeShowRecoveryBanner(draft, autosave, applyRestoredFields);

    // Best-effort only, per the recovery architecture: the local buffer
    // (already written synchronously at scheduleSave time) is the actual
    // safety net, not this. No preventDefault/returnValue — never block or
    // delay navigation, and never imply to the user via the browser's
    // native dialog that their changes "might not be saved," since the
    // buffer already has them regardless of whether this flush completes.
    window.addEventListener("beforeunload", () => {
        if (!autosave.hasPendingChanges()) return;

        autosave.flushNow();
    });
}
