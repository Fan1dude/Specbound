// Answers "what should I continue building?" (docs/PRODUCT_ARCHITECTURE.md,
// Workshop System) from the builder's own projects. No database, no page.

const RESTING_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

// What publishing copies from the draft to the project (publish_draft).
const PUBLISHED_FIELDS = ["title", "description", "category", "specifications", "setup_inventory", "status", "progress", "tags"];

// One entry per project: `build` is null for a draft that was never published,
// `draft` for a project whose draft is gone.
export function listProjects(builds, drafts) {
    const draftsByBuild = new Map(
        drafts.filter(draft => draft.published_build_id).map(draft => [draft.published_build_id, draft])
    );

    return [
        ...builds.map(build => toProject(build, draftsByBuild.get(build.id) || null)),
        ...drafts.filter(draft => !draft.published_build_id).map(draft => toProject(null, draft))
    ];
}

function toProject(build, draft) {
    const builtAt = toTime(build?.updated_at || build?.created_at);
    const draftedAt = toTime(draft?.updated_at || draft?.created_at);
    // The draft is what the builder works on, so it knows best how far they are.
    // The date alone does not prove a change: migration 0042 moved it on every draft.
    const hasNewerDraft = Boolean(build) && draftedAt > builtAt && isDifferent(build, draft);
    const current = hasNewerDraft || !build ? draft : build;

    return {
        build,
        draft,
        hasNewerDraft,
        title: current.title?.trim() || "Untitled project",
        status: current.status,
        progress: current.progress,
        changedAt: Math.max(builtAt, draftedAt),
        archivedAt: (build || draft).archived_at || null
    };
}

// The project that changed last, of those that are not finished. One that the
// builder paused comes after all others. null if there is none.
export function chooseNext(projects) {
    const [next = null] = projects
        .filter(isUnfinished)
        .sort((a, b) => (a.status === "paused") - (b.status === "paused") || b.changedAt - a.changedAt);

    return next;
}

export function isResting(project, now = Date.now()) {
    return isUnfinished(project) && project.changedAt > 0 && now - project.changedAt > RESTING_AFTER_MS;
}

function isUnfinished(project) {
    // Finished work that is not published yet still has a step to go.
    const isPublished = Boolean(project.build) && !project.hasNewerDraft;

    return !project.archivedAt && !(project.status === "completed" && isPublished);
}

function isDifferent(build, draft) {
    return PUBLISHED_FIELDS.some(field =>
        JSON.stringify(build[field] ?? null) !== JSON.stringify(draft[field] ?? null));
}

function toTime(value) {
    return Date.parse(value) || 0;
}
