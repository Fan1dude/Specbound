const READ_LIMIT_MS = 20000;

// fetch() for the Supabase client. A page must not say "Loading..." for ever
// because an answer never comes, so reading is given up after a while, and the
// page says so. Whatever changes something is not: it can have worked although
// the answer did not arrive, and an upload can take long. A database function
// whose name starts with "get_" only reads, although it is called with POST.
export function fetchWithTimeLimit(input, init = {}, limit = READ_LIMIT_MS) {
    const isRead = ["GET", "HEAD"].includes(init.method || "GET") || /\/rpc\/get_\w+(?:\?|$)/.test(input);

    if (!isRead || init.signal) return fetch(input, init);

    // Not AbortSignal.timeout(): the Supabase client asks again three times
    // after its TimeoutError, but not after this AbortError.
    const controller = new AbortController();
    setTimeout(() => controller.abort(), limit);

    return fetch(input, { ...init, signal: controller.signal });
}
