import { escapeHtml } from "../utils/escapeHtml.js";
import { readLocalBuffer, saveLocalBuffer, clearLocalBuffer } from "../services/draftRecovery.js";

// The questions of a Build Log (docs/VISION.md). Only the first is in sight at
// once: writing a log must stay quick. The names are those in build_revisions.
const MORE_FIELDS = [
    { name: "reason", label: "Why?" },
    { name: "description", label: "What happened?" },
    { name: "learned", label: "What did you learn?" },
    { name: "next_step", label: "What is next?" }
];

const FIELD_NAMES = ["title", ...MORE_FIELDS.map(field => field.name)];

// Asks for the text of a Build Log and passes it to save(log). Stays open, with
// everything that was typed, until save() succeeds. Resolves to what save()
// returned, or to null if it was cancelled.
//
// bufferId: keeps the text on this device as well, until it is saved.
export function showBuildLogDialog({ heading, message, submitLabel, log = {}, titleRequired = false, bufferId = null, save }) {
    const dialog = document.createElement("dialog");
    dialog.className = "modal modal-build-log";
    dialog.setAttribute("aria-labelledby", "buildLogHeading");

    const previouslyFocused = document.activeElement;
    const kept = bufferId ? readLocalBuffer(bufferId)?.fields : null;
    const values = { ...log, ...kept };
    const hasMore = MORE_FIELDS.some(field => values[field.name]);

    dialog.innerHTML = `
        <form class="modal-body" novalidate>
            <h2 class="modal-title" id="buildLogHeading">${escapeHtml(heading)}</h2>
            <p class="modal-message">${escapeHtml(message)}</p>

            <div class="build-log-field">
                <label for="buildLogTitle">What changed?</label>
                <input id="buildLogTitle" name="title" type="text" maxlength="120" autocomplete="off"
                    aria-describedby="buildLogError" ${titleRequired ? "required" : ""}>
            </div>

            <details class="build-log-more" ${hasMore ? "open" : ""}>
                <summary>Add more</summary>
                ${MORE_FIELDS.map(field => `
                    <div class="build-log-field">
                        <label for="buildLog_${field.name}">${field.label}</label>
                        <textarea id="buildLog_${field.name}" name="${field.name}" rows="2" maxlength="2000"></textarea>
                    </div>
                `).join("")}
            </details>

            <p class="build-log-error" id="buildLogError" role="alert"></p>

            <div class="modal-actions">
                <button type="button" class="btn btn-secondary" data-action="cancel">Cancel</button>
                <button type="submit" class="btn btn-primary">${escapeHtml(submitLabel)}</button>
            </div>
        </form>
    `;

    const form = dialog.querySelector("form");
    const errorElement = dialog.querySelector("#buildLogError");
    const submitButton = dialog.querySelector('[type="submit"]');
    const cancelButton = dialog.querySelector('[data-action="cancel"]');

    for (const name of FIELD_NAMES) {
        form.elements[name].value = values[name] || "";
    }

    document.body.appendChild(dialog);

    return new Promise(resolve => {
        let isSaving = false;
        let isFinished = false;

        // While it is saved or closes, nothing in it can be typed or pressed.
        function setSaving(saving) {
            isSaving = saving;
            form.inert = saving;
        }

        function finish(result) {
            if (isFinished) return;

            isFinished = true;
            form.inert = true;
            dialog.classList.remove("is-open");

            setTimeout(() => {
                dialog.close();
                dialog.remove();
                previouslyFocused?.focus?.();
                resolve(result);
            }, 150);
        }

        function readLog() {
            return Object.fromEntries(FIELD_NAMES.map(name => [name, form.elements[name].value.trim()]));
        }

        form.addEventListener("input", () => {
            if (!bufferId) return;

            try {
                saveLocalBuffer(bufferId, readLog());
            } catch (error) {
                // No room on this device. The text is still in the dialog.
                console.error("Could not keep the Build Log on this device:", error);
            }
        });

        form.addEventListener("submit", async event => {
            event.preventDefault();

            if (isSaving || isFinished) return;

            const written = readLog();

            if (titleRequired && !written.title) {
                errorElement.textContent = "Say in a few words what changed.";
                form.elements.title.focus();
                return;
            }

            setSaving(true);
            submitButton.disabled = true;
            errorElement.textContent = "";

            try {
                const result = await save(written);

                if (bufferId) clearLocalBuffer(bufferId);
                finish(result);
            } catch (error) {
                console.error("Build Log error:", error);
                errorElement.textContent = `${error?.message || "That did not work."} Your text is still here. Try again.`;
                setSaving(false);
                submitButton.disabled = false;
                if (!dialog.open) dialog.showModal();
                submitButton.focus();
            }
        });

        cancelButton.addEventListener("click", () => finish(null));

        // Escape. A click next to the dialog does not close it: that would be
        // an easy way to lose what was typed.
        dialog.addEventListener("cancel", event => {
            event.preventDefault();
            if (!isSaving) finish(null);
        });

        // Browsers close a dialog on the second Escape whatever "cancel" says.
        dialog.addEventListener("close", () => {
            if (!isSaving && !dialog.open) finish(null);
        });

        dialog.showModal();
        form.elements.title.focus();
        requestAnimationFrame(() => dialog.classList.add("is-open"));
    });
}
