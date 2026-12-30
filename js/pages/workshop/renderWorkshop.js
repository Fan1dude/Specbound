import { BlueprintCard } from "../../components/BlueprintCard.js";
import { DraftCard } from "../../components/DraftCard.js";
import { setDraftArchived } from "../../repositories/draftRepository.js";
import { setBuildArchived } from "../../repositories/publishRepository.js";
import { setBuildSaved } from "../../repositories/savedRepository.js";
import { showToast } from "../../core/toast.js";
import { escapeHtml, escapeAttribute } from "../../utils/escapeHtml.js";
import { hydrateProgressBars } from "../../utils/progressBar.js";
import { icon } from "../../utils/icons.js";
import { renderErrorState, clearListState } from "../../utils/listState.js";
import { isResting } from "./chooseNext.js";
import { renderProfileChecklist } from "./renderProfileChecklist.js";

export function renderWorkshop({ user, profile, builds, revisionCount, projects, next, nextStep, savedBuilds, loadSaved, onChanged }) {
    const username = profile?.username || "Builder";

    document.getElementById("workshopGreeting").textContent = `Welcome back, ${username}.`;

    // Milestone 21: quietly reflects Settings' existing fields back at
    // the builder — not rendered at all if the profile failed to load
    // (profile is null on that path, per loadWorkshop.js), same
    // "secondary fetch failure can't take down the page" posture as
    // every other non-primary section here.
    if (profile) renderProfileChecklist(profile);

    const active = projects.filter(project => !project.archivedAt);
    const archived = projects.filter(project => project.archivedAt);

    renderStats(builds, revisionCount);
    renderContinueSection(next, nextStep, projects);
    // A draft of a published project is not in this list: its project's card
    // already has a "Continue Editing" link.
    renderDraftsSection(active.filter(project => !project.build));
    renderProjectsSection(active.filter(project => project.build), archived.length > 0);
    renderArchivedSection(archived);
    wireArchiveButtons(projects, onChanged);
    renderSavedSection(savedBuilds, loadSaved);

    const profileLink = document.getElementById("workshopProfileLink");

    if (profileLink) {
        profileLink.href = `profile.html?user=${encodeURIComponent(user.id)}`;
    }
}

function renderStats(builds, revisionCount) {
    const container = document.getElementById("workshopStats");

    if (!container) return;

    const completed = builds.filter(build => build.status === "completed").length;

    container.innerHTML = `
        <div class="workshop-stat">
            <span>${builds.length}</span>
            <p>Projects</p>
        </div>

        <div class="workshop-stat">
            <span>${revisionCount}</span>
            <p>Build Logs</p>
        </div>

        <div class="workshop-stat">
            <span>${completed}</span>
            <p>Completed</p>
        </div>
    `;
}

function renderContinueSection(next, nextStep, projects) {
    const container = document.getElementById("workshopContinue");

    if (!next) {
        const isNew = !projects.length;

        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">${icon("document", 32)}</div>
                <h3>${isNew ? "Start your first project" : "Nothing is waiting for you"}</h3>
                <p>
                    ${isNew
                        ? "Document what you're building from day one — specifications, progress, and everything you learn along the way."
                        : "Every project here is finished or archived. Start a new one whenever you like."}
                </p>

                <a href="upload.html" class="btn btn-primary">
                    ${isNew ? "Create Your First Project" : "Create a Project"}
                </a>
            </div>
        `;
        return;
    }

    const progress = clampProgress(next.progress);

    // Falls back to the public project page in the unusual case where no
    // draft is linked (see the same fallback/reasoning in BlueprintCard.js)
    // rather than a dead link.
    const continueUrl = next.draft
        ? `build/edit.html?draft=${encodeURIComponent(next.draft.id)}`
        : `build/build.html?slug=${encodeURIComponent(next.build.slug || "")}`;

    container.innerHTML = `
        <div class="card card-padding workshop-continue-card">
            <p class="hero-badge">Continue Building</p>

            <h2>${escapeHtml(next.title)}</h2>

            ${nextStep ? `
                <div class="workshop-next-step">
                    <h3>Next step</h3>
                    <p>${escapeHtml(nextStep)}</p>
                </div>
            ` : ""}

            <p class="text-secondary">
                ${escapeHtml(describeState(next))}
            </p>

            <div class="progress">
                <div class="progress-header">
                    <span>Progress</span>
                    <span>${progress}%</span>
                </div>

                <div
                    class="progress-track"
                    role="progressbar"
                    aria-label="Project progress"
                    aria-valuemin="0"
                    aria-valuemax="100"
                    aria-valuenow="${progress}"
                >
                    <div class="progress-fill" data-progress="${progress}"></div>
                </div>
            </div>

            <a href="${continueUrl}" class="btn btn-primary">
                Continue Building
            </a>
        </div>
    `;

    hydrateProgressBars(container);
}

function describeState(project) {
    const changed = isResting(project)
        ? `Resting since ${formatDate(project.changedAt)}.`
        : `Updated ${formatDate(project.changedAt)}.`;

    if (!project.build) return `${changed} Not published yet.`;
    if (project.hasNewerDraft) return `${changed} You have changes that are not published yet.`;

    return changed;
}

function renderDraftsSection(drafts) {
    const section = document.getElementById("workshopDraftsSection");

    section.hidden = !drafts.length;

    document.getElementById("workshopDrafts").innerHTML = drafts
        .map(project => renderOwnProject(project, DraftCard(project.draft, "../")))
        .join("");
}

function renderProjectsSection(published, hasArchived) {
    const heading = document.getElementById("workshopProjectCount");

    heading.textContent = published.length === 1 ? "1 project" : `${published.length} projects`;

    const container = document.getElementById("workshopProjects");

    if (!published.length) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">${icon("document", 32)}</div>
                <h3>${hasArchived ? "Nothing here right now" : "Your workshop is empty"}</h3>
                <p>${hasArchived ? "Your archived projects are further down." : "Start documenting your first project."}</p>
                <a class="btn btn-primary" href="upload.html">Create Project</a>
            </div>
        `;
        return;
    }

    container.innerHTML = published
        .map(project => renderOwnProject(project, BlueprintCard(
            { ...project.build, draftId: project.draft?.id },
            "../",
            { variant: "workspace" }
        )))
        .join("");

    hydrateProgressBars(container);
}

// A project of one's own: the unmodified card, and below it what only the
// Workshop knows and does.
function renderOwnProject(project, card) {
    return `
        <div class="workshop-project">
            ${card}

            <div class="workshop-project-footer">
                <button
                    type="button"
                    class="btn btn-ghost btn-small"
                    data-archive="${escapeAttribute(getProjectId(project))}"
                    aria-label="Archive ${escapeAttribute(project.title)}"
                >
                    Archive
                </button>

                ${isResting(project) ? `<span class="text-secondary">Resting since ${escapeHtml(formatDate(project.changedAt))}</span>` : ""}
            </div>
        </div>
    `;
}

function renderArchivedSection(archived) {
    const section = document.getElementById("workshopArchivedSection");

    section.hidden = !archived.length;

    document.getElementById("workshopArchived").innerHTML = archived
        .map(project => {
            const url = project.build
                ? `build/build.html?slug=${encodeURIComponent(project.build.slug || "")}`
                : `build/edit.html?draft=${encodeURIComponent(project.draft.id)}`;

            return `
                <li class="workshop-archived-item card">
                    <div>
                        <h3><a href="${url}">${escapeHtml(project.title)}</a></h3>
                        <p class="text-secondary">Archived ${escapeHtml(formatDate(project.archivedAt))}</p>
                    </div>

                    <button
                        type="button"
                        class="btn btn-secondary btn-small"
                        data-restore="${escapeAttribute(getProjectId(project))}"
                        aria-label="Restore ${escapeAttribute(project.title)}"
                    >
                        Restore
                    </button>
                </li>
            `;
        })
        .join("");
}

function wireArchiveButtons(projects, onChanged) {
    const byId = new Map(projects.map(project => [getProjectId(project), project]));

    document.querySelectorAll("[data-archive], [data-restore]").forEach(button => {
        button.addEventListener("click", async () => {
            const archived = "archive" in button.dataset;
            const project = byId.get(button.dataset.archive || button.dataset.restore);

            button.disabled = true;

            try {
                await (project.build
                    ? setBuildArchived(project.build.id, archived)
                    : setDraftArchived(project.draft.id, archived));
            } catch (error) {
                console.error("Archive project error:", error);
                button.disabled = false;
                button.focus();
                showToast(
                    `Could not ${archived ? "archive" : "restore"} this project. Nothing changed. Try again.`,
                    "error"
                );
                return;
            }

            showToast(
                archived ? "Project archived. You can restore it any time." : "Project restored.",
                "success"
            );
            await onChanged();
            // The button is gone. This heading is always there.
            document.getElementById("workshopProjectCount")?.focus();
        });
    });
}

function getProjectId(project) {
    return project.build?.id || project.draft.id;
}

// A thin wrapper around the unmodified BlueprintCard, per the approved
// Milestone 6E proposal — the card itself never changes; "Remove from
// Saved" lives in a sibling element around it instead.
function renderSavedSection(savedBuilds, loadSaved) {
    const countHeading = document.getElementById("workshopSavedCount");
    const container = document.getElementById("workshopSaved");

    if (!container || !countHeading) return;

    if (savedBuilds === null) {
        countHeading.textContent = "Saved Projects";
        renderErrorState(container, {
            message: "Could not load your saved projects.",
            onRetry: async () => {
                const saved = await loadSaved().catch(error => {
                    console.error("Saved projects load error:", error);
                    return null;
                });
                renderSavedSection(saved, loadSaved);
            }
        });
        return;
    }

    // A local mutable copy — removing a save re-renders this list from
    // here, same "re-render the whole list on any mutation" convention as
    // renderComments.js's comment array.
    let saved = [...savedBuilds];

    clearListState(container);
    renderList();

    function renderList() {
        countHeading.textContent = saved.length === 1 ? "1 saved project" : `${saved.length} saved projects`;

        if (!saved.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">${icon("document", 32)}</div>
                    <h3>You haven't saved any projects yet.</h3>
                    <p>Save a project from its page to revisit it here later.</p>
                    <a class="btn btn-primary" href="explore.html">Explore Projects</a>
                </div>
            `;
            return;
        }

        container.innerHTML = saved
            .map(build => `
                <div class="saved-project-card">
                    ${BlueprintCard(build, "../")}

                    <button
                        type="button"
                        class="btn btn-ghost btn-small saved-remove-btn"
                        data-build-id="${escapeAttribute(build.id)}"
                    >
                        Remove from Saved
                    </button>
                </div>
            `)
            .join("");

        hydrateProgressBars(container);

        container.querySelectorAll(".saved-remove-btn").forEach(button => {
            button.addEventListener("click", async () => {
                const buildId = button.dataset.buildId;
                const index = saved.findIndex(build => build.id === buildId);

                if (index === -1) return;

                // Optimistic — the card disappears immediately, restored
                // at its original position only if the request fails.
                const [removedBuild] = saved.splice(index, 1);
                renderList();

                try {
                    await setBuildSaved(buildId, false);
                    showToast("Removed from your saved projects.", "success");
                } catch (error) {
                    console.error("Remove saved project error:", error);

                    saved.splice(index, 0, removedBuild);
                    renderList();

                    showToast(error.message || "Could not remove this project.", "error");
                }
            });
        });
    }
}

function clampProgress(value) {
    const number = Number(value || 0);

    if (!Number.isFinite(number)) return 0;

    return Math.min(100, Math.max(0, Math.round(number)));
}

function formatDate(value) {
    return new Date(value).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric"
    });
}
