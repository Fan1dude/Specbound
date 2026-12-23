const READ_LIMIT_MS = 20000;

// fetch() for the Supabase client. A page must not say "Loading..." for ever
// because an answer never comes, so reading is given up after a while, and the
// page says so. Whatever changes something is not: it can have worked although
// the answer did not arrive, and an upload can take long.
export function fetchWithTimeLimit(input, init = {}, limit = READ_LIMIT_MS) {
    const isRead = ["GET", "HEAD"].includes(init.method || "GET");

    return fetch(input, isRead && !init.signal ? { ...init, signal: AbortSignal.timeout(limit) } : init);
}
