import { reportClientError } from "../repositories/errorRepository.js";

// Reports errors that nothing on the page caught (docs/OPERATIONS.md §7). What
// people wrote, who they are and how they are signed in must never be in a
// report (§13.4), so only what is known to be harmless is let through.

const MOST_REPORTS_PER_PAGE = 5;
const MOST_FRAMES = 10;

const reported = new Set();

window.addEventListener("error", event => report(event.error ?? event.message));
window.addEventListener("unhandledrejection", event => report(event.reason));

function report(error) {
    const isOurs = !(error instanceof Error) || getFrames(error).length > 0;
    const message = describe(error);

    // An error of a browser extension, or one that says nothing.
    if (!isOurs || !message || message === "Script error.") return;
    if (reported.has(message) || reported.size >= MOST_REPORTS_PER_PAGE) return;

    reported.add(message);

    reportClientError({
        page: location.pathname,
        message,
        stack: error instanceof Error ? getFrames(error).join("\n") : "",
        userAgent: navigator.userAgent
    }).catch(() => {
        // Nothing to do about it, and it must not be reported in turn.
    });
}

function describe(error) {
    const name = error instanceof Error ? `${error.name}: ` : "";
    const text = typeof error === "string" ? error : error?.message;

    return typeof text === "string" && text ? (name + redact(text)).slice(0, 300) : "";
}

// Anything in quotes can be a text that somebody wrote. The names that the
// browser itself puts there, as in "(reading 'title')", are kept.
export function redact(text) {
    return text
        .slice(0, 1000)
        .replace(/n't\b/g, "n not")
        .replace(/\((reading|setting) '([\w$]{1,40})'\)/g, "($1 $2)")
        .replace(/(["'`“‘])[\s\S]*?(?:["'`”’]|$)/g, "[text]")
        .replace(/\bhttps?:\/\/\S+/g, "[address]")
        .replace(/\S+@\S+/g, "[email]")
        .replace(/\b(?=[\w-]*\d)[\w-]{20,}(\.[\w-]+)*/g, "[code]")
        .replace(/\s+/g, " ")
        .trim();
}

// "at loadBuild (/js/pages/build/loadBuild.js:42:13)": only our own files, and
// without what comes after a "?".
function getFrames(error) {
    return String(error.stack || "")
        .split("\n")
        .map(line => {
            const [, path, position] = line.match(/(https?:\/\/[^\s?#)]+?\.(?:js|html))[^\s:)]*((?::\d+){1,2})/) || [];
            if (!path?.startsWith(`${location.origin}/`)) return "";

            const [, name = ""] = line.match(/^\s*(?:at (?:async )?)?([\w$.<>]{1,60})(?: \(|@)/) || [];
            return `at ${name || "?"} (${path.slice(location.origin.length)}${position})`;
        })
        .filter(Boolean)
        .slice(0, MOST_FRAMES);
}
