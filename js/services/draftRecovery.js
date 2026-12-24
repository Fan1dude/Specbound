const STORAGE_PREFIX = "specbound:draft:";

// Local safety net for autosave: mirrors in-progress field changes to
// localStorage immediately (not debounced) so a crashed tab or closed
// browser doesn't lose an edit that hadn't reached the server yet. Cleared
// once the server confirms it has the same data.
//
// It is only an extra. A browser can refuse to keep it (storage full, or
// switched off), and that must never stop the real save.
export function saveLocalBuffer(draftId, fields) {
    const existing = readLocalBuffer(draftId);
    const mergedFields = { ...(existing?.fields || {}), ...fields };

    try {
        localStorage.setItem(
            STORAGE_PREFIX + draftId,
            JSON.stringify({ updatedAt: new Date().toISOString(), fields: mergedFields })
        );
    } catch (error) {
        console.warn("No local copy of the draft:", error);
    }
}

export function readLocalBuffer(draftId) {
    try {
        const raw = localStorage.getItem(STORAGE_PREFIX + draftId);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export function clearLocalBuffer(draftId) {
    try {
        localStorage.removeItem(STORAGE_PREFIX + draftId);
    } catch {
        // Then there is no copy either.
    }
}

export function hasNewerLocalBuffer(draftId, serverUpdatedAt) {
    const buffer = readLocalBuffer(draftId);

    if (!buffer) return false;
    if (!serverUpdatedAt) return true;

    return new Date(buffer.updatedAt) > new Date(serverUpdatedAt);
}
