const READ_LIMIT_MS = 20000;

// fetch() for the Supabase client. A page must not say "Loading..." for ever
// because an answer never comes, so reading is given up after a while, and the
// page says so. Whatever changes something is not: it can have worked although
// the answer did not arrive, and an upload can take long.
//
// Some requests are POST although a page waits for them like for any other
// reading: database functions whose names start with "get_", asking for the
// addresses of pictures, and renewing the sign-in. Renewing may be asked twice:
// Supabase answers a second time with the same new session.
const READS_BY_POST = /\/rpc\/get_\w+(?:\?|$)|\/storage\/v1\/object\/sign\/|\/auth\/v1\/token\?grant_type=refresh_token$/;

export function fetchWithTimeLimit(input, init = {}, limit = READ_LIMIT_MS) {
    const isRead = ["GET", "HEAD"].includes(init.method || "GET") || READS_BY_POST.test(input);

    if (!isRead || init.signal) return fetch(input, init);

    // Not AbortSignal.timeout(): the Supabase client asks again three times
    // after its TimeoutError, but not after this AbortError.
    const controller = new AbortController();
    setTimeout(() => controller.abort(), limit);

    return fetch(input, { ...init, signal: controller.signal });
}
