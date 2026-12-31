# Proposal: what to measure, and with what

**Not decided. Nothing of this is in the site.** The adult owner decided on 2026-08-29 (packet, item 16): Cloudflare's analytics only, no further tracking. Anything beyond step 1 needs a new decision.

## Step 1, recommended: count what is already there

No new service, no new data, no change of the Privacy Policy.

| Question | Where the answer is |
|---|---|
| How many people come, from where, how fast are the pages for them | Cloudflare Web Analytics, already on |
| How many signed up, started a project, published one, wrote a second Build Log | Counting rows by week in our own database: numbers only, no names |
| What breaks | `client_errors`, already on |

This answers whether people get from sign-up to a published project. That is the question that matters at the opening.

## Step 2, only if a question stays open: PostHog, cut down

It would add the steps in between, for example how many open the editor and leave. Limits of the free plan on 2026-12-30: 1,000,000 events a month, kept for a year, no card ([prices](https://posthog.com/pricing)).

**What would be sent:** one of six steps (`page_opened`, `signup_done`, `project_created`, `project_published`, `comment_posted`, `search_used`), each with values from a fixed list, such as "phone". The code below drops everything else, also by mistake.

**What would never be sent:** text somebody typed, titles, search words, addresses of pages, names, emails, account ids, pictures.

**How:**
- Our own 30 lines instead of PostHog's library. So there is no autocapture and no session replay that a setting could turn on, no script from another host, and one address more in the content policy (`connect-src`).
- No cookie and nothing stored. Each page load is a new visitor, so visits cannot be connected. The price: no returning visitors, no path across pages.
- Off with Global Privacy Control and Do Not Track.
- In the PostHog project, before the first event: EU region, "Discard client IP data" on, session replay, surveys and autocapture off. The IP address still reaches PostHog's server with each request; this only keeps it from being stored.

**Before switching it on:** a decision of the adult owner, a sentence in the Privacy Policy, the content policy, and an account that the adult owner holds.

**Tried locally only,** with a stand-in for the server (2026-12-30): typed text, title, address and email never appeared in content or headers; no cookie, no storage; both signals respected; a server that is down disturbs nothing.

```js
const PATH = "/i/v0/e/";
const ALLOWED = { page_opened: { page: ["home", "explore", "project", "profile", "signup", "workshop", "editor", "other"], size: ["phone", "desktop"] }, signup_done: {}, project_created: { technology: ["pc_build", "setup", "arduino", "robotics", "3d_printing", "home_lab"] }, project_published: { first: [true, false] }, comment_posted: {}, search_used: { found: ["none", "some"] } };

export function makeTracker({ host, key, enabled, send = fetch, signals = navigator }) {
    const off = !enabled || signals.globalPrivacyControl === true || signals.doNotTrack === "1";
    // One page load only. Nothing is stored, so two visits cannot be connected.
    const visit = crypto.randomUUID();

    return function track(event, properties = {}) {
        const allowed = Object.hasOwn(ALLOWED, event) && ALLOWED[event];
        if (off || !allowed) return false;
        const kept = Object.fromEntries(Object.entries(properties).filter(([name, value]) => Object.hasOwn(allowed, name) && allowed[name].includes(value)));
        send(host + PATH, { method: "POST", keepalive: true, credentials: "omit", referrerPolicy: "no-referrer", headers: { "content-type": "application/json" }, body: JSON.stringify({ api_key: key, event, distinct_id: visit, properties: { ...kept, $process_person_profile: false, $geoip_disable: true } }) }).catch(() => {});
        return true;
    };
}
```
