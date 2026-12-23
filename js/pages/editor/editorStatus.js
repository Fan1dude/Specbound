export function setEditorStatus(statusEl, status, savedAt, error) {
    switch (status) {
        case "unsaved":
            statusEl.textContent = "Unsaved changes";
            return;

        case "saving":
            statusEl.textContent = "Saving...";
            return;

        case "error":
            // With a code like PT413, the database's text is meant for
            // people: trying again does not help until they change something.
            statusEl.textContent = error?.code?.startsWith("PT")
                ? error.message
                : "Couldn't save — retrying";
            return;

        default:
            statusEl.textContent = savedAt
                ? `Last saved ${formatTime(savedAt)}`
                : "Saved";
    }
}

function formatTime(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "just now";

    return date.toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit"
    });
}
