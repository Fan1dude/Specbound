import { supabase } from "./supabase.js";
import { renderUnavailablePage } from "../utils/unavailablePage.js";

// Memoized for the lifetime of the current page only — every page calls
// this at least twice (once from loadNavbar(), once from its own load
// flow), each call a real supabase.auth.getUser() round-trip (it
// revalidates the session server-side, unlike getSession()). Caching the
// in-flight/resolved promise means both callers share one request instead
// of firing two. Deliberately narrow: this is not a general-purpose
// application cache, it never persists across a navigation (a fresh page
// load re-imports this module with a fresh, empty cachedUserPromise), and
// it's cleared explicitly on sign-out so a stale "signed in" result can
// never survive past that action within the same page.
let cachedUserPromise = null;

// Somebody was signed in here, and nobody could say whether they still are.
let isSignInUnknown = false;

export function getCurrentUser() {
    if (!cachedUserPromise) {
        cachedUserPromise = askForUser();
        // So that trying again asks again.
        cachedUserPromise.catch(clearCurrentUserCache);
    }

    return cachedUserPromise;
}

async function askForUser() {
    const { data, error } = await supabase.auth.getUser();

    // No answer is not the same as "signed out": without this, a slow connection
    // sends people to the login page. The database checks every request itself.
    if (error?.name === "AuthRetryableFetchError") {
        const { data: stored, error: notRenewed } = await supabase.auth.getSession();
        isSignInUnknown = Boolean(notRenewed);
        return stored.session?.user ?? null;
    }

    return data.user;
}

export function clearCurrentUserCache() {
    cachedUserPromise = null;
    isSignInUnknown = false;
}

export async function requireAuth(redirectPath = "login.html") {
    const user = await getCurrentUser();

    if (!user && isSignInUnknown) {
        renderUnavailablePage({
            title: "Page unavailable",
            description: "We could not check that you are signed in. Check your connection and try again."
        });
        return null;
    }

    if (!user) {
        // With the Back button the browser can bring this page back as it was
        // left: still loading, for good.
        window.addEventListener("pageshow", event => {
            if (event.persisted) window.location.reload();
        });
        window.location.href = redirectPath;
        return null;
    }

    return user;
}
