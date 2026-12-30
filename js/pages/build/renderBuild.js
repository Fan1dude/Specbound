import { resolveImageUrl } from "../../repositories/mediaRepository.js";
import { formatCategory } from "../../utils/formatCategory.js";
import { avatarInitial } from "../../utils/avatarInitial.js";
import { hydrateProgressBars } from "../../utils/progressBar.js";

// Throws if the page can't be drawn. Returns when the picture is there: its
// address takes a request, and nothing else should wait for it.
export function renderBuild(build, latestRevision = null, { editDraftId = null } = {}) {
    const username =
        build.profiles?.username || "Specbound Member";

    const latestDate =
        latestRevision?.created_at ||
        build.updated_at ||
        build.created_at;

    const updatedDate = latestDate
        ? new Date(latestDate).toLocaleDateString()
        : "Recently";

    // Current/header progress reads the denormalized builds.progress
    // column (Findings 03/04, migration 0042) -- the live, "current"
    // value, kept in sync with builds.status by the same
    // Completed/100 consistency rule the editor enforces. This can
    // genuinely differ from the latest revision's own historical
    // progress (e.g. a build marked Completed reconciles to 100% even
    // if its last published revision recorded a lower number) -- that's
    // intentional, not a bug: the revision timeline below still shows
    // the real historical value for that revision, unchanged.
    const progress = clampProgress(build.progress);

    const version = normalizeVersion(
        latestRevision?.version
    );

    renderHero(build, username, updatedDate);
    renderCreator(build, username);
    renderOverview(build, formatStatus(build.status), version, progress, updatedDate);
    renderActions(editDraftId);

    return renderCoverImage(build);
}

// Renders build.html from a specific historical build_revisions row
// instead of the build's current/latest state — used when
// ?revision={id} is present (see loadBuild.js). Reuses the same
// formatCategory/formatStatus/setText helpers as the default view for
// consistent labels, but reads content from the revision snapshot
// (snapshot_title, snapshot_description, category, specifications,
// resources) and from revisionMedia (this revision's own immutable
// gallery) rather than from `build`/its current gallery.
//
// Revisions published before Milestone 5C never captured a content
// snapshot — snapshot_title is empty for every one of them (a real
// revision can never have an empty title, since publish_draft() requires
// at least 3 characters, so an empty value reliably means "not
// recorded," not "was recorded as blank"). Rather than silently falling
// back to the build's current data — which would misrepresent what that
// revision actually was — the affected sections show an explicit notice.
export async function renderRevisionView(build, revision, revisionMedia, { canRestore = false } = {}) {
    const username = build.profiles?.username || "Specbound Member";
    const hasSnapshot = Boolean(revision.snapshot_title);

    const title = hasSnapshot ? revision.snapshot_title : (build.title || "Untitled project");

    document.title = `${title}, ${normalizeVersion(revision.version)}, by ${username} | Specbound`;
    setText("buildTitle", title);
    setText("buildCategory", hasSnapshot ? formatCategory(revision.category) : "Not recorded for this version");
    setText(
        "buildDescription",
        hasSnapshot
            ? (revision.snapshot_description || "No description was recorded for this version.")
            : "This version is from before the content of versions was kept. What the project said then was not recorded."
    );
    // The revision's OWN historical status, not the current build's --
    // these can legitimately differ (a build reopened to In Progress
    // after this revision was published, for instance). A revision
    // published before migration 0042 added build_revisions.status has
    // no recorded value (null, not fabricated as "planning") -- shown
    // as "Not recorded" rather than silently defaulting to a status
    // that was never actually true at that point in the project's
    // history.
    setText("buildStatus", formatRevisionStatus(revision.status));
    setText("buildUpdated", `Published ${new Date(revision.created_at).toLocaleDateString()}`);

    const builderLink = document.getElementById("buildBuilder");

    if (builderLink) {
        builderLink.textContent = `Built by ${username}`;
        builderLink.href = `../../pages/profile.html?user=${encodeURIComponent(build.user_id || "")}`;
    }

    renderCreator(build, username);

    const cover = revisionMedia.find(media => media.is_cover) || revisionMedia[0] || null;
    const coverShown = renderCoverImageFromPath(cover?.storage_path, revision.snapshot_title || build.title);

    renderOverview(
        build,
        formatRevisionStatus(revision.status),
        normalizeVersion(revision.version),
        clampProgress(revision.progress),
        new Date(revision.created_at).toLocaleDateString()
    );

    // A historical revision isn't the place to jump into the live editor —
    // that acts on the current/latest draft state, unrelated to what's
    // being viewed here. Swap it for a single, owner-only Restore action.
    hideElement("editBuildBtn");

    const restoreButton = document.getElementById("restoreRevisionBtn");
    const restoreHint = document.getElementById("restoreRevisionHint");

    if (restoreButton) {
        restoreButton.hidden = !canRestore;

        // Restoring copies snapshot_title/snapshot_description/category
        // straight into the draft (see restore_revision_to_draft() in
        // supabase/migrations/0005_revision_history_and_restore.sql) — for
        // a pre-5C revision those are empty strings, so restoring one
        // would silently blank out the draft's title/description rather
        // than actually restoring anything. Disabled with a visible
        // explanation instead of hidden outright, so it's clear this
        // revision simply predates snapshot capture rather than that
        // restore is broken. Not a title/tooltip attribute — disabled
        // buttons generally don't show those, so a sighted user with no
        // reason to open devtools would never see it.
        const missingSnapshot = canRestore && !hasSnapshot;

        restoreButton.disabled = missingSnapshot;

        if (restoreHint) {
            restoreHint.hidden = !missingSnapshot;
        }
    }

    const banner = document.getElementById("revisionBanner");

    if (banner) {
        banner.hidden = false;
        setText("revisionBannerVersion", normalizeVersion(revision.version));

        const latestLink = document.getElementById("revisionBannerLatestLink");

        if (latestLink) {
            latestLink.href = `build.html?slug=${encodeURIComponent(build.slug || "")}`;
        }
    }

    return {
        specifications: hasSnapshot ? revision.specifications : null,
        resources: hasSnapshot ? revision.resources : null,
        // Milestone 23 — revisions published before this milestone have no
        // setup_inventory column value captured (see migration 0035's
        // publish_draft()/restore_revision_to_draft() additions), so an
        // old, otherwise-snapshotted revision still correctly renders "not
        // recorded" for this one field rather than a misleading empty
        // inventory.
        setupInventory: hasSnapshot && revision.setup_inventory ? revision.setup_inventory : null,
        hasSnapshot,
        // A promise: nothing else should wait for the address of the picture.
        coverShown
    };
}

function hideElement(id) {
    const element = document.getElementById(id);

    if (element) element.hidden = true;
}

async function renderCoverImageFromPath(storagePath, altSource) {
    const image = document.getElementById("buildImage");

    if (!image) return;

    const url = await resolveImageUrl(storagePath);

    if (url) {
        image.src = url;
        image.alt = `${altSource || "Project"} cover image`;
    } else {
        image.src = "../../assets/placeholders/default-cover.svg";
        image.alt = "Default project cover";
    }

    image.style.display = "block";
}

function renderHero(build, username, updatedDate) {
    const archivedBadge = document.getElementById("buildArchived");
    if (archivedBadge) archivedBadge.hidden = !build.archived_at;

    const title = build.title || "Untitled project";

    document.title = `${title} by ${username} | Specbound`;
    setText("buildTitle", title);

    setText(
        "buildCategory",
        formatCategory(build.category)
    );

    setText(
        "buildDescription",
        build.description ||
            "No description has been added yet."
    );

    setText(
        "buildStatus",
        formatStatus(build.status)
    );

    setText(
        "buildUpdated",
        `Updated ${updatedDate}`
    );

    const builderLink =
        document.getElementById("buildBuilder");

    if (builderLink) {
        builderLink.textContent = `Built by ${username}`;
        builderLink.href =
            `../../pages/profile.html?user=${encodeURIComponent(
                build.user_id || ""
            )}`;
    }
}

function renderCreator(build, username) {
    setText("creatorName", username);

    const profileUrl =
        `../../pages/profile.html?user=${encodeURIComponent(
            build.user_id || ""
        )}`;

    // Two links to the same profile in this sidebar (the name itself, and
    // the separate "View Profile" button) — previously only the button
    // worked, the name was plain text. Milestone 6C: usernames should
    // consistently navigate to the profile wherever they're shown, and
    // this was the one place on a project page that didn't.
    const creatorNameLink =
        document.getElementById("creatorName");

    if (creatorNameLink) {
        creatorNameLink.href = profileUrl;
    }

    const creatorProfileLink =
        document.getElementById("creatorProfileLink");

    if (creatorProfileLink) {
        creatorProfileLink.href = profileUrl;
    }

    const creatorAvatar =
        document.querySelector(".creator-avatar");

    if (creatorAvatar) {
        creatorAvatar.textContent =
            avatarInitial(username);
    }
}

async function renderCoverImage(build) {
    const image =
        document.getElementById("buildImage");

    if (!image) return;

    const url = await resolveImageUrl(build.image_url);

    if (url) {
        image.src = url;
        image.alt =
            `${build.title || "Project"} cover image`;
    } else {
        image.src =
            "../../assets/placeholders/default-cover.svg";
        image.alt = "Default project cover";
    }

    image.style.display = "block";
}

// status is passed in explicitly (already formatted) rather than derived
// from build.status internally, since the two callers need different
// sources: the current/live view uses the build's own current status,
// the historical revision view uses that one revision's own recorded
// status (or "Not recorded" for a pre-0042 revision) -- see
// formatRevisionStatus() and each call site above.
function renderOverview(
    build,
    status,
    version,
    progress,
    updatedDate
) {
    setText(
        "overviewStatus",
        status
    );

    setText(
        "overviewVersion",
        version
    );

    setText(
        "overviewProgress",
        `${progress}%`
    );

    setText(
        "overviewUpdated",
        updatedDate
    );

    setText(
        "overviewViews",
        formatViews(build.views)
    );

    // Findings 03/04 follow-up: renderOverview() previously targeted
    // [data-overview-progress], an attribute no element in build.html
    // actually carries -- this block silently did nothing on every page
    // load. The real bar (added alongside overviewProgress's text) uses
    // the same CSP-safe data-progress/hydrateProgressBars pattern already
    // used by BlueprintCard and every other progress bar in the app (see
    // js/utils/progressBar.js), not an inline style attribute.
    const progressTrack = document.getElementById("overviewProgressBar");
    const progressFill = document.getElementById("overviewProgressFill");

    if (progressTrack && progressFill) {
        progressTrack.setAttribute(
            "aria-valuenow",
            String(progress)
        );

        progressFill.dataset.progress = String(progress);
        hydrateProgressBars(progressTrack);
    }
}

// editDraftId is only ever populated by loadBuild.js for the build's own
// owner (see the ownership check there) — everyone else, and the case
// where no draft is currently linked to this build, gets no edit action
// at all, rather than the previous behavior of showing "Continue
// Building"/"Edit Blueprint" to every visitor regardless of ownership,
// pointing at pages that don't work for them (continue.html's write path
// is retired; pages/edit-build.html never existed).
function renderActions(editDraftId) {
    const editButton = document.getElementById("editBuildBtn");

    if (!editButton) return;

    if (editDraftId) {
        editButton.href = `edit.html?draft=${encodeURIComponent(editDraftId)}`;
        editButton.hidden = false;
    } else {
        editButton.hidden = true;
    }
}

function setText(id, value) {
    const element =
        document.getElementById(id);

    if (element) {
        element.textContent = value;
    }
}

function clampProgress(value) {
    const number = Number(value || 0);

    if (!Number.isFinite(number)) {
        return 0;
    }

    return Math.min(
        100,
        Math.max(0, Math.round(number))
    );
}

function formatViews(value) {
    const number = Number(value || 0);

    if (!Number.isFinite(number) || number < 0) {
        return "0";
    }

    return Math.floor(number).toLocaleString();
}

function normalizeVersion(version) {
    if (!version) {
        return "v0.1";
    }

    const value = String(version).trim();

    return value.toLowerCase().startsWith("v")
        ? value
        : `v${value}`;
}


function formatStatus(status) {
    switch (status) {
        case "planning":
            return "Planning";

        case "building":
        case "in_progress":
            return "In Progress";

        case "completed":
            return "Completed";

        case "paused":
            return "Paused";

        default:
            return "Planning";
    }
}

// A historical revision's status is null when it was published before
// migration 0042 added build_revisions.status -- "not recorded," not
// "planning." formatStatus()'s own default case falls back to
// "Planning" (a display label for a real, current, unknown status),
// which would misrepresent a genuinely-missing historical value as a
// specific one, so this is a distinct null-check rather than reusing
// that default.
function formatRevisionStatus(status) {
    if (status === null || status === undefined) return "Not recorded";

    return formatStatus(status);
}