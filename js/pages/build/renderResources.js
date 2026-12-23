import { renderExternalLink } from "../../utils/affiliateLink.js";

// resources === null means "not recorded for this revision" (a revision
// published before Milestone 5C captured per-revision snapshots) —
// distinct from [] / undefined, which means "recorded, and there just
// weren't any." See renderBuild.js's renderRevisionView.
export function renderResources(resources) {
    const container = document.getElementById("buildResources");

    if (!container) return;

    if (resources === null) {
        container.innerHTML = `<p>Resources were not recorded for this revision.</p>`;
        return;
    }

    const items = (Array.isArray(resources) ? resources : []).filter(resource => resource?.url);

    if (!items.length) {
        container.innerHTML = `<p>No resources added yet.</p>`;
        return;
    }

    container.innerHTML = items.map(renderResource).join("");
}

// The url is whatever a builder typed, so renderExternalLink() decides whether
// it can be a link. If not, its label still shows, as plain text.
function renderResource(resource) {
    return renderExternalLink({
        url: resource.url,
        text: resource.label?.trim() || resource.url,
        className: "resource-link"
    });
}
