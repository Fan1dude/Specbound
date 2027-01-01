import { TURNSTILE_SITE_KEY } from "../config/botCheck.js";

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const WAIT_LIMIT_MS = 15000;
// Cloudflare's own minimum for the wide form. Below it, for example in a card
// on a small phone, the small square one is used.
const WIDE_MIN_PX = 300;

const UNFINISHED = "Complete the security check above the button, then try again.";
const UNREACHABLE = "The security check couldn't load. Check your connection, turn off content blockers for this page, then try again.";

let loading = null;

function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);

    loading ??= new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = SCRIPT_URL;
        script.async = true;
        script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error(UNREACHABLE));
        script.onerror = () => reject(new Error(UNREACHABLE));
        document.head.appendChild(script);
    }).catch(error => {
        // The next try loads it again.
        loading = null;
        throw error;
    });

    return loading;
}

// The check that somebody is not a program, in front of the button of a form
// that signs in, signs up or asks for an email. The Supabase server verifies
// the token; this only gets one. getToken() rejects with a message to show.
//
// A token works once and for five minutes. So each getToken() after the first
// one asks for a new one.
export function createBotCheck(button, { action, siteKey = TURNSTILE_SITE_KEY, waitLimit = WAIT_LIMIT_MS } = {}) {
    if (!siteKey) {
        return { isOn: false, start() {}, async getToken() {}, remove() {} };
    }

    const box = document.createElement("div");
    box.className = "bot-check";
    button.before(box);

    let widget = null;
    let rendering = null;
    let token = null;
    let isStale = false;
    let needsPerson = false;
    let isRemoved = false;
    let waiting = null;

    // Ends the waiting of getToken(), if somebody waits.
    function answer(problem) {
        if (!waiting) return;
        clearTimeout(waiting.timer);
        const { resolve, reject } = waiting;
        waiting = null;
        if (problem) return reject(new Error(problem));
        resolve(useToken());
    }

    function useToken() {
        const value = token;
        token = null;
        isStale = true;
        return value;
    }

    function start() {
        if (rendering) return;
        box.dataset.size = box.clientWidth < WIDE_MIN_PX ? "compact" : "flexible";
        rendering = loadTurnstile().then(turnstile => {
            if (isRemoved) return;
            widget = turnstile.render(box, {
                sitekey: siteKey,
                action,
                theme: "dark",
                size: box.dataset.size,
                callback: value => {
                    token = value;
                    isStale = false;
                    needsPerson = false;
                    answer();
                },
                "expired-callback": () => { token = null; },
                "timeout-callback": () => { token = null; },
                "before-interactive-callback": () => {
                    needsPerson = true;
                    answer(UNFINISHED);
                },
                "error-callback": () => {
                    token = null;
                    isStale = true;
                    needsPerson = false;
                    answer(UNREACHABLE);
                    return true;
                }
            });
        }).catch(() => {
            rendering = null;
            answer(UNREACHABLE);
        });
    }

    function getToken() {
        if (token) return Promise.resolve(useToken());
        // Asking for a new token now would take away the box to tick.
        if (needsPerson) return Promise.reject(new Error(UNFINISHED));

        return new Promise((resolve, reject) => {
            waiting = { resolve, reject, timer: setTimeout(() => { isStale = true; answer(UNREACHABLE); }, waitLimit) };
            if (widget !== null && isStale) {
                isStale = false;
                window.turnstile.reset(widget);
            } else {
                start();
            }
        });
    }

    function remove() {
        isRemoved = true;
        answer(UNFINISHED);
        if (widget !== null) window.turnstile.remove(widget);
        widget = null;
        box.remove();
    }

    return { isOn: true, start, getToken, remove };
}
