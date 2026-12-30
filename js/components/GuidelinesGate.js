import { hasAcceptedGuidelines, acceptGuidelines, getMissingAgreements, agree } from "../repositories/communityRepository.js";
import { getPublishedPolicies } from "../config/agreements.js";
import { showToast } from "../core/toast.js";

// Milestone 22 §7 — checked lazily at the first community-facing action
// (publish or comment), never wired into sign-up or the Milestone 21
// Welcome dialog. Blocks only the ONE action that triggered it, never
// the whole site, and is only ever asked once per account —
// guidelines_accepted_at is set the moment this resolves true and never
// checked again after.
//
// The Terms and the Privacy Policy come first, for whoever has not agreed to
// the version of today: accounts from before they were published, and
// everybody after a change that matters.
export async function requireGuidelinesAcceptance(userId, pathPrefix = "") {
    return await requirePolicyAgreement(userId, pathPrefix)
        && await requireGuidelines(userId, pathPrefix);
}

async function requirePolicyAgreement(userId, pathPrefix) {
    const policies = getPublishedPolicies();
    if (!policies) return true;

    let missing;

    try {
        missing = await getMissingAgreements(userId, policies);
    } catch (error) {
        console.error("Policy agreement check error:", error);
        return true; // As below: a failed check does not stop anybody.
    }

    if (!Object.keys(missing).length) return true;

    const link = (file, name) =>
        `<a class="guidelines-link" href="${pathPrefix}pages/legal/${file}" target="_blank" rel="noopener noreferrer">${name}</a>`;

    return askToAccept({
        title: "Terms of Service and Privacy Policy",
        messageHtml: `
            Review the ${link("terms.html", "Terms of Service")} and the
            ${link("privacy.html", "Privacy Policy")} before you continue.
            You will be asked again only if they change in a way that matters.
        `,
        label: "I agree to the Terms of Service and the Privacy Policy.",
        accept: () => agree(missing)
    });
}

async function requireGuidelines(userId, pathPrefix) {
    let alreadyAccepted;

    try {
        alreadyAccepted = await hasAcceptedGuidelines(userId);
    } catch (error) {
        console.error("Guidelines acceptance check error:", error);
        // Fails open — a check that can't confirm acceptance must never
        // permanently block a real action (publishing/commenting) that
        // worked fine before this milestone existed.
        return true;
    }

    if (alreadyAccepted) return true;

    return askToAccept({
        title: "Community Guidelines",
        messageHtml: `
            Review the
            <a
                class="guidelines-link"
                href="${pathPrefix}pages/legal/community-guidelines.html"
                target="_blank"
                rel="noopener noreferrer"
            >Community Guidelines</a>
            before publishing or commenting. You only need to accept them once.
        `,
        label: "I have read and agree to the Community Guidelines.",
        accept: () => acceptGuidelines(userId)
    });
}

// Resolves to true once accept() has saved it, and to false if it was cancelled.
function askToAccept({ title, messageHtml, label, accept }) {
    return new Promise(resolve => {
        const dialog = document.createElement("dialog");
        dialog.className = "modal modal-guidelines";
        dialog.setAttribute("aria-labelledby", "guidelinesTitle");

        const previouslyFocused = document.activeElement;

        dialog.innerHTML = `
            <div class="modal-body">
                <h2 class="modal-title" id="guidelinesTitle">${title}</h2>
                <p class="modal-message">${messageHtml.trim().replace(/\s+/g, " ")}</p>
                <label class="guidelines-accept-row">
                    <input type="checkbox" id="guidelinesAcceptCheckbox">
                    <span>${label}</span>
                </label>
                <div class="modal-actions">
                    <button type="button" class="btn btn-secondary" data-action="cancel">Cancel</button>
                    <button type="button" class="btn btn-primary" data-action="accept" disabled>Continue</button>
                </div>
            </div>
        `;

        document.body.appendChild(dialog);

        function finish(result) {
            dialog.classList.remove("is-open");

            setTimeout(() => {
                dialog.close();
                dialog.remove();
            }, 150);

            if (previouslyFocused && typeof previouslyFocused.focus === "function") {
                previouslyFocused.focus();
            }

            resolve(result);
        }

        const checkbox = dialog.querySelector("#guidelinesAcceptCheckbox");
        const acceptBtn = dialog.querySelector('[data-action="accept"]');

        // Same "disabled control with a visible reason, not a silent
        // no-op" convention as the editor's Publish button — here the
        // reason is simply that the checkbox above it is unchecked.
        checkbox.addEventListener("change", () => {
            acceptBtn.disabled = !checkbox.checked;
        });

        dialog.querySelector('[data-action="cancel"]').addEventListener("click", () => finish(false));
        dialog.addEventListener("cancel", () => finish(false));
        dialog.addEventListener("click", event => {
            if (event.target === dialog) finish(false);
        });

        acceptBtn.addEventListener("click", async () => {
            acceptBtn.disabled = true;
            // Same "swap to a verb+ing label while the write is in flight"
            // convention as editorStatus.js/renderComments.js/editor
            // Publish — makes the in-progress state visible, not just
            // inert, and the disabled attribute above is what actually
            // prevents a second click from firing a duplicate save.
            acceptBtn.textContent = "Saving...";

            try {
                await accept();
                finish(true);
            } catch (error) {
                console.error("Acceptance error:", error);
                showToast(error.message || "Could not save your acceptance. Try again.", "error");
                acceptBtn.disabled = false;
                acceptBtn.textContent = "Continue";
            }
        });

        dialog.showModal();
        requestAnimationFrame(() => dialog.classList.add("is-open"));
    });
}
