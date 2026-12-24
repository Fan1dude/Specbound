import { resolveImageUrl } from "../../repositories/mediaRepository.js";
import { escapeAttribute, escapeHtml } from "../../utils/escapeHtml.js";
import { formatDate } from "../../utils/formatDate.js";
import { icon } from "../../utils/icons.js";

const INITIAL_REVISION_COUNT = 3;

// Shown under what happened. The columns are those of 0061_build_logs.sql.
const LOG_ANSWERS = [
    ["reason", "Why"],
    ["learned", "What I learned"],
    ["next_step", "What is next"]
];

// onEdit(revision): only for the builder, who can correct the text of a log.
export async function renderTimeline(revisions, slug, { onEdit = null } = {}) {
    const container = document.getElementById("revisionTimeline");

    if (!container) return;

    const wasExpanded = document.getElementById("toggleRevisionsBtn")?.getAttribute("aria-expanded") === "true";

    if (!revisions?.length) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">${icon("document", 32)}</div>
                <h3>No Build Logs yet</h3>
                <p>The first step of this project will show up here.</p>
            </div>
        `;
        return;
    }

    const newestFirst = [...revisions].sort(
        (a, b) => new Date(b.created_at) - new Date(a.created_at)
    );

    // Same path-vs-URL resolution as the cover image (see
    // mediaRepository.resolveImageUrl) — resolved for every revision up
    // front so the whole list is built in one innerHTML write, not
    // revision-by-revision.
    const imageUrls = await Promise.all(
        newestFirst.map(revision => resolveImageUrl(revision.image_url))
    );

    const hasMore = newestFirst.length > INITIAL_REVISION_COUNT;

    // The comments below can be in use already. Whatever has the focus there
    // stays where it is, if it is on the screen.
    const inUse = document.activeElement;
    const top = inUse?.getBoundingClientRect().top;
    const keepInPlace = Boolean(inUse) && !container.contains(inUse) && top >= 0 && top < window.innerHeight
        && Boolean(container.compareDocumentPosition(inUse) & Node.DOCUMENT_POSITION_FOLLOWING);

    container.innerHTML = `
        <div
            id="revisionList"
            class="journal-list ${hasMore ? "journal-list-collapsed" : ""}"
        >
            ${newestFirst.map((revision, index) => renderJournalEntry(revision, imageUrls[index], slug, Boolean(onEdit))).join("")}
        </div>

        ${
            hasMore
                ? `
                    <div class="journal-toggle-area">
                        <p id="revisionSummary" class="journal-summary">
                            Showing ${INITIAL_REVISION_COUNT} of ${newestFirst.length} updates
                        </p>

                        <button
                            id="toggleRevisionsBtn"
                            class="btn btn-secondary revision-toggle"
                            type="button"
                            aria-expanded="false"
                        >
                            Show all Build Logs (${newestFirst.length})
                        </button>
                    </div>
                `
                : ""
        }
    `;

    if (hasMore) {
        setupRevisionToggle(newestFirst.length);
        if (wasExpanded) document.getElementById("toggleRevisionsBtn").click();
    }

    if (keepInPlace) window.scrollBy({ top: inUse.getBoundingClientRect().top - top, behavior: "instant" });

    // No room is kept for a picture that will not come. Safari keeps it until
    // the height is set as well.
    container.querySelectorAll(".journal-image").forEach(image => {
        image.addEventListener("error", () => { Object.assign(image.style, { aspectRatio: "auto", height: "fit-content" }); });
    });

    container.querySelectorAll("[data-edit-log]").forEach(button => {
        button.addEventListener("click", () => {
            onEdit(newestFirst.find(revision => String(revision.id) === button.dataset.editLog));
        });
    });
}

function renderJournalEntry(revision, image, slug, canEdit) {
    const attachments = revision.attachments || {};
    const timeSpent = attachments.time_spent;
    const updateType = formatUpdateType(revision.update_type);
    const username = revision.profiles?.username;
    const answers = LOG_ANSWERS.filter(([name]) => revision[name]);
    const revisionUrl = `build.html?slug=${encodeURIComponent(slug || "")}&revision=${encodeURIComponent(revision.id)}`;

    return `
        <article class="journal-entry card">
            <header class="journal-entry-header">
                <div>
                    <a class="journal-version" href="${revisionUrl}">
                        ${escapeHtml(revision.version || "v0.1")}
                        ${icon("arrow-right", 16)}
                    </a>

                    <span class="journal-type">
                        ${updateType}
                    </span>
                </div>

                <time
                    class="journal-date"
                    datetime="${revision.created_at || ""}"
                >
                    ${formatDate(revision.created_at)}
                </time>
            </header>

            <div class="journal-entry-body">
                <h3>${escapeHtml(revision.title || "Untitled Update")}</h3>

                ${
                    revision.description
                        ? `
                            <p class="journal-description">
                                ${escapeHtml(revision.description)}
                            </p>
                        `
                        : ""
                }

                ${
                    answers.length
                        ? `
                            <dl class="journal-answers">
                                ${answers.map(([name, label]) => `
                                    <div>
                                        <dt>${label}</dt>
                                        <dd>${escapeHtml(revision[name])}</dd>
                                    </div>
                                `).join("")}
                            </dl>
                        `
                        : ""
                }

                ${
                    image
                        ? `
                            <img
                                class="journal-image"
                                src="${escapeAttribute(image)}"
                                alt="${escapeHtml(
                                    revision.title || "Build Log"
                                )}"
                                loading="lazy"
                            >
                        `
                        : ""
                }
            </div>

            <footer class="journal-metadata">
                ${
                    timeSpent
                        ? `
                            <span class="journal-chip">
                                Time spent: ${escapeHtml(timeSpent)}
                            </span>
                        `
                        : ""
                }

                <span class="journal-chip">
                    Progress: ${Number(revision.progress || 0)}%
                </span>

                ${
                    username
                        ? `
                            <span class="journal-chip">
                                By ${escapeHtml(username)}
                            </span>
                        `
                        : ""
                }

                ${
                    canEdit
                        ? `
                            <button
                                type="button"
                                class="journal-edit"
                                data-edit-log="${escapeAttribute(revision.id)}"
                                aria-label="Edit Build Log ${escapeAttribute(revision.version || "")}"
                            >
                                Edit log
                            </button>
                        `
                        : ""
                }
            </footer>
        </article>
    `;
}

function setupRevisionToggle(totalRevisions) {
    const list = document.getElementById("revisionList");
    const button = document.getElementById("toggleRevisionsBtn");
    const summary = document.getElementById("revisionSummary");

    if (!list || !button || !summary) return;

    button.addEventListener("click", () => {
        const isExpanded =
            button.getAttribute("aria-expanded") === "true";

        list.classList.toggle("journal-list-collapsed", isExpanded);
        button.setAttribute("aria-expanded", String(!isExpanded));

        button.textContent = isExpanded
            ? `Show all Build Logs (${totalRevisions})`
            : "Show fewer Build Logs";

        summary.textContent = isExpanded
            ? `Showing ${INITIAL_REVISION_COUNT} of ${totalRevisions} updates`
            : `Showing all ${totalRevisions} updates`;
    });
}

function formatUpdateType(type) {
    switch (type) {
        case "hardware":
            return "Hardware Upgrade";
        case "software":
            return "Software";
        case "firmware":
            return "Firmware";
        case "testing":
            return "Testing";
        case "documentation":
            return "Documentation";
        case "milestone":
            return "Milestone";
        case "progress":
            return "Progress Update";
        default:
            return "General Update";
    }
}


