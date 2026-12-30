import { reportClientError } from "../repositories/errorRepository.js";

// Reports errors that nothing on the page caught (docs/OPERATIONS.md §7). What
// people wrote, who they are and how they are signed in must never be in a
// report (§13.4). A message can contain any of that, so only messages that
// browsers themselves write about code are let through.

const MOST_REPORTS_PER_PAGE = 5;
const MOST_FRAMES = 10;
const HIDDEN = "[text]";

// Names as they are in code: no telephone numbers, no long keys.
const NAME = String.raw`[A-Za-z_$][\w$]{0,39}(?:\.[A-Za-z_$][\w$]{0,39}){0,3}`;
const KNOWN_KINDS = ["Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "AggregateError",
    "AbortError", "TimeoutError", "NetworkError", "NotFoundError", "NotAllowedError", "NotSupportedError",
    "InvalidStateError", "SecurityError", "QuotaExceededError", "DataCloneError"];
const KNOWN_MESSAGES = [
    String.raw`Cannot (?:read|set) properties of (?:null|undefined)(?: \((?:reading|setting) '(?:${NAME}|\d{1,3})'\))?`,
    String.raw`Cannot access '${NAME}' before initialization`,
    String.raw`Can't find variable: ${NAME}`,
    String.raw`can't access property "${NAME}", ${NAME} is (?:null|undefined)`,
    String.raw`can't access lexical declaration '${NAME}' before initialization`,
    String.raw`${NAME} is not (?:a function|a constructor|defined|iterable|an object)(?: \(evaluating '${NAME}(?:\(\))?'\))?`,
    String.raw`${NAME} is (?:null|undefined)`,
    String.raw`Assignment to constant variable\.`,
    String.raw`Maximum call stack size exceeded\.?|too much recursion`,
    String.raw`Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.`,
    String.raw`The operation (?:was aborted|timed out)\.?|signal (?:is aborted without reason|timed out)`
].map(source => new RegExp(`^(?:${source})$`));

const reported = new Set();

window.addEventListener("error", event => report(event.error ?? event.message));
window.addEventListener("unhandledrejection", event => report(event.reason));

function report(error) {
    const frames = error instanceof Error ? getFrames(error) : [];
    const text = typeof error === "string" ? error : error?.message;

    // An error of a browser extension, or one that says nothing.
    if (error instanceof Error && !frames.length) return;
    if (typeof text !== "string" || !text || text === "Script error.") return;

    const kind = error instanceof Error && KNOWN_KINDS.includes(error.name) ? `${error.name}: ` : "";
    const known = redact(text);
    // Its place in the code tells apart what the text no longer can.
    const place = known === HIDDEN && frames.length ? ` ${frames[0]}` : "";
    const message = `${kind}${known}${place}`.slice(0, 300);

    if (reported.has(message) || reported.size >= MOST_REPORTS_PER_PAGE) return;

    reported.add(message);

    reportClientError({
        page: location.pathname,
        message,
        stack: frames.join("\n"),
        userAgent: navigator.userAgent
    }).catch(() => {
        // Nothing to do about it, and it must not be reported in turn.
    });
}

export function redact(text) {
    const message = text.slice(0, 1000).replace(/^Uncaught (?:\w{1,40}: )?/, "");

    return KNOWN_MESSAGES.some(known => known.test(message)) ? message : HIDDEN;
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
