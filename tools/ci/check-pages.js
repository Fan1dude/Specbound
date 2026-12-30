// Opens every page of the site as a whole, with the made-up people and projects
// of lib/made-up-site.js, signed out and signed in, on a phone and on a desktop.
//
//   node check-pages.js [phone | desktop] [name of a view, or a part of it]
//   PICTURES=<folder> node check-pages.js      also saves what it saw
//
// For each view it wants:
//   - no error in the console, and no request without an answer
//   - nothing found by axe-core (WCAG 2.2 A and AA, and its best practices)
//   - nothing cut off or pushed off the page with the text spacing of WCAG 1.4.12,
//     and with text twice as large (1.4.4)
//   - nothing that keeps moving when the visitor asked for less motion
//   - a title that no other page has, so that tabs and bookmarks can be told apart
//   - focus that can be seen, also in high contrast, where the chosen tab or filter
//     must stand out too
//
// axe finds only part of what is wrong for people who use a screen reader or a
// keyboard. docs/REAL_DEVICE_CHECK.md says what a person still has to try.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer } from "./lib/serve.js";
import { API, PEOPLE, SESSION_KEY, answer, sessionOf } from "./lib/made-up-site.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const { ana, long, mo, nobody } = PEOPLE;

const click = (...selectors) => async (page) => {
    for (const selector of selectors) await page.locator(selector).first().click();
};
const menu = async (page) => {
    if (await page.locator("#navToggle").isVisible()) await page.click("#navToggle");
};
const DESK = "/pages/build/build.html?slug=walnut-desk";
const EDITOR = `/pages/build/edit.html?draft=00000003-0000-4000-8000-000000000001`;

// name: [path, who is signed in, what to do before looking]
const VIEWS = {
    "home": ["/index.html"],
    "home, signed in": ["/index.html", ana],
    "home, menu": ["/index.html", null, menu],
    "home, menu signed in": ["/index.html", mo, menu],
    "home, notifications": ["/index.html", ana, async (page) => { await menu(page); await page.click("#notificationBellButton"); }],
    "explore": ["/pages/explore.html"],
    "explore, filters": ["/pages/explore.html?category=pc_build", null, async (page) => { if (await page.locator("#filterToggle").isVisible()) await page.click("#filterToggle"); }],
    "explore, nothing found": ["/pages/explore.html", null, async (page) => { await page.fill("#exploreSearch", "zzqqxx"); await page.getByText("Nothing matches yet").waitFor(); }],
    "search": ["/pages/search.html?q=desk"],
    "search, nothing found": ["/pages/search.html?q=zzqqxx"],
    "login": ["/pages/login.html"],
    "sign up": ["/pages/signup.html"],
    "forgot password": ["/pages/forgotPassword.html"],
    "new password": ["/pages/updatePassword.html", ana],
    "account deleted": ["/pages/account-deleted.html"],
    "not found": ["/404.html"],
    "design system": ["/design-system.html"],
    ...Object.fromEntries(["3d-printing", "arduino", "desk-setups", "home-labs", "pc-builds", "robotics"].map((name) => [`category ${name}`, [`/pages/categories/${name}.html`]])),
    ...Object.fromEntries(["affiliate-disclosure", "community-guidelines", "privacy", "terms"].map((name) => [`legal ${name}`, [`/pages/legal/${name}.html`]])),
    "project": [DESK],
    "project, long texts": ["/pages/build/build.html?slug=long-workstation"],
    "project, own": [DESK, ana],
    "project, somebody else's": [DESK, mo],
    "project, report": [DESK, mo, click("#buildReportAction .report-content-btn")],
    "project, edit a log": [DESK, ana, click(".journal-edit")],
    "project, delete a comment": [DESK, ana, click(".comment-delete-btn")],
    "project, old version": [`${DESK}&revision=00000004-0000-4000-8000-000000000001`],
    "project, archived": ["/pages/build/build.html?slug=rack"],
    "project, not there": ["/pages/build/build.html?slug=not-there"],
    "profile": [`/pages/profile.html?user=${ana.id}`],
    "profile, long texts": [`/pages/profile.html?user=${long.id}`, ana],
    "profile, own": [`/pages/profile.html?user=${ana.id}`, ana],
    "profile, empty": [`/pages/profile.html?user=${mo.id}`],
    "followers": [`/pages/followers.html?user=${ana.id}`, mo],
    "following": [`/pages/following.html?user=${ana.id}`],
    "workshop": ["/pages/workshop.html", ana],
    "welcome": ["/pages/workshop.html", nobody],
    "workshop, empty": ["/pages/workshop.html", nobody, click('dialog [data-action="skip"]')],
    "new project": ["/pages/upload.html", ana],
    "editor": [EDITOR, ana],
    "editor, specifications": [EDITOR, ana, click('[data-section="specifications"]')],
    "editor, suggestions": [EDITOR, ana, async (page) => { await page.click('[data-section="specifications"]'); await page.fill("#spec-monitor", "view"); await page.locator(".component-autocomplete-option").first().waitFor(); await page.press("#spec-monitor", "ArrowDown"); }],
    "editor, gallery": [EDITOR, ana, click('[data-section="gallery"]')],
    "editor, resources": [EDITOR, ana, click('[data-section="resources"]')],
    "editor, publish": [EDITOR, ana, click("#editorPublishBtn")],
    "editor, unpublish": [EDITOR, ana, click("#editorUnpublishBtn")],
    "settings": ["/pages/settings.html", ana],
    "settings, delete account": ["/pages/settings.html", ana, click("#deleteAccountBtn")],
    "notifications": ["/pages/notifications.html", ana],
    "my feedback": ["/pages/my-feedback.html", ana],
    "give feedback": ["/pages/my-feedback.html", ana, click("#footerFeedbackBtn")],
    "moderation": ["/pages/moderation.html", mo],
    "feedback queue": ["/pages/feedback.html", mo]
};

const SIZES = {
    phone: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true },
    desktop: { viewport: { width: 1280, height: 800 } }
};

// WCAG 1.4.12: nothing may be lost when a visitor sets this.
const SPACING = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}";
const LARGE_TEXT = "html{font-size:200%!important}";

// Looked at and accepted: [axe rule, selector, why].
const ACCEPTED = [
    ["label-content-name-mismatch", "#likeBtn", "the rule reads the heart as text, although it is hidden from screen readers; the name has the visible number and starts with Like"]
];

// Runs in the page: what does not fit?
function findLost() {
    const lost = [];
    const width = document.documentElement.clientWidth;
    const name = (element) => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${typeof element.className === "string" && element.className ? `.${element.className.trim().split(/\s+/)[0]}` : ""} "${(element.innerText ?? "").trim().replace(/\s+/g, " ").slice(0, 30)}"`;
    const scrolls = (element) => { for (let p = element.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return true; return false; };
    if (document.documentElement.scrollWidth > width + 1) {
        // The parts that stick out themselves, not everything around them.
        const out = [...document.body.querySelectorAll("*")].filter((element) => element.getBoundingClientRect().right > width + 1 && element.checkVisibility() && !scrolls(element));
        const inner = out.filter((element) => !out.some((other) => other !== element && element.contains(other)));
        lost.push(`the page can be pushed sideways, because of ${inner.slice(0, 4).map(name).join(", ") || "something that is not an element"}`);
    }
    for (const element of document.body.querySelectorAll("*")) {
        const box = element.getBoundingClientRect();
        if (box.width < 2 || box.height < 2 || !element.innerText?.trim() || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const style = getComputedStyle(element);
        if (/hidden|clip/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 3 && style.webkitLineClamp === "none") lost.push(`cut off below: ${name(element)} ${element.scrollHeight} px in ${element.clientHeight}`);
        if (/hidden|clip/.test(style.overflowX) && element.scrollWidth > element.clientWidth + 3 && style.textOverflow !== "ellipsis") lost.push(`cut off at the side: ${name(element)} ${element.scrollWidth} px in ${element.clientWidth}`);
    }
    return lost;
}

// Runs in the page, after a key was pressed: the browser then shows focus as it
// does for somebody who uses the keyboard. What looks the same with and without
// focus is lost for them. In high contrast the chosen item must stand out too.
function findUnmarked(highContrast) {
    const unmarked = [];
    const name = (element) => `${element.localName}${element.id ? `#${element.id}` : element.className && typeof element.className === "string" ? `.${element.className.trim().split(/\s+/)[0]}` : ""}`;
    // A transparent outline is there for high contrast, which gives it a colour.
    const looks = (element) => {
        const { outlineStyle, outlineWidth, outlineColor, boxShadow, borderColor, backgroundColor } = getComputedStyle(element);
        const outline = outlineStyle === "none" || (!highContrast && /, 0\)$|\/ 0\)$/.test(outlineColor)) ? "none" : `${outlineStyle} ${outlineWidth}`;
        return highContrast ? outline : [outline, boxShadow, borderColor, backgroundColor].join(" ");
    };
    const top = document.querySelector("dialog[open]") ?? document;
    for (const element of top.querySelectorAll("a[href], button, input, select, textarea, summary, [tabindex='0']")) {
        if (element.disabled || !element.checkVisibility({ visibilityProperty: true })) continue;
        document.activeElement?.blur();
        const before = [looks(element), looks(element.parentElement)];
        element.focus({ preventScroll: true });
        if (document.activeElement === element && looks(element) === before[0] && looks(element.parentElement) === before[1]) unmarked.push(`focus cannot be seen: ${name(element)}`);
    }
    if (highContrast) {
        for (const state of ["aria-selected", "aria-pressed"]) {
            for (const chosen of document.querySelectorAll(`[${state}="true"]`)) {
                const other = [...chosen.parentElement.children].find((element) => element.getAttribute(state) === "false");
                if (other && getComputedStyle(chosen).backgroundColor === getComputedStyle(other).backgroundColor) unmarked.push(`looks like the ones that are not chosen: ${name(chosen)}`);
            }
        }
    }
    return unmarked;
}

const wanted = process.argv.slice(2);
const sizes = Object.keys(SIZES).filter((size) => !wanted.some((word) => word in SIZES) || wanted.includes(size));
const only = wanted.find((word) => !(word in SIZES));
const names = Object.keys(VIEWS).filter((name) => !only || name.includes(only));
if (!names.length) {
    console.error(`No view has "${only}" in its name.`);
    process.exit(2);
}
const pages = execFileSync("git", ["ls-files", "*.html", ":!tests", ":!docs"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n");
const problems = pages.filter((page) => !Object.values(VIEWS).some(([path]) => path.split("?")[0] === `/${page}`)).map((page) => `${page}: no view of it in check-pages.js`);

const server = await startServer(ROOT);
const origin = `http://localhost:${server.address().port}`;
const browser = await chromium.launch();

async function look(name, size) {
    const [path, who = null, act] = VIEWS[name];
    const found = [];
    const context = await browser.newContext({ ...SIZES[size], reducedMotion: "reduce", serviceWorkers: "block" });
    try {
        const page = await context.newPage();
        page.setDefaultTimeout(20000);
        await context.route(() => true, async (route) => {
            const url = new URL(route.request().url());
            if (url.pathname === "/js/core/config.js") return route.fulfill({ contentType: "text/javascript", body: `export const SUPABASE_URL = "${API}"; export const SUPABASE_KEY = "made-up";` });
            if (url.origin === origin) return route.continue();
            if (url.origin !== API) return route.fulfill({ status: 200, contentType: "text/css", body: "" }); // the font
            try {
                return await route.fulfill(answer(route.request(), who));
            } catch (error) {
                found.push(error.message);
                return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "{}" });
            }
        });
        if (who) await context.addInitScript(([key, session]) => localStorage.setItem(key, session), [SESSION_KEY, JSON.stringify(sessionOf(who))]);
        page.on("pageerror", (error) => found.push(`error: ${error.message}`));
        page.on("console", (message) => { if (message.type() === "error") found.push(`console: ${message.text().slice(0, 200)} ${message.location().url}`); });

        // "networkidle" is of no use after a click: it was reached before.
        let waiting = 0;
        let lastChange = Date.now();
        const count = (by) => () => { waiting += by; lastChange = Date.now(); };
        page.on("request", count(1));
        page.on("requestfinished", count(-1));
        page.on("requestfailed", count(-1));
        const settle = async () => {
            const start = lastChange = Date.now();
            while (waiting > 0 || Date.now() - lastChange < 400) {
                if (Date.now() - start > 20000) throw new Error(`still loading after 20 seconds (${waiting} requests)`);
                await page.waitForTimeout(50);
            }
        };

        await page.goto(origin + path);
        await settle();
        if (act) { await act(page); await settle(); }
        if (process.env.PICTURES) {
            mkdirSync(process.env.PICTURES, { recursive: true });
            await page.screenshot({ path: join(process.env.PICTURES, `${name.replace(/[^\w]+/g, "-")}-${size}.png`), fullPage: !(await page.locator("dialog[open]").count()) });
        }

        // Filters stay the same page.
        const title = await page.title();
        const address = path.replace("?category=pc_build", "");
        const other = titles.get(title) ?? address;
        titles.set(title, other);
        if (other !== address) found.push(`has the title of ${other}: "${title}"`);
        // A page about one thing names it.
        const generic = readFileSync(join(ROOT, path.split("?")[0]), "utf8").match(/<title>(.*?)<\/title>/)[1];
        if (/[?&](slug|user|draft|q)=/.test(path) && title === generic) found.push(`does not say in its title what it is about: "${title}"`);

        const moving = await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running" && animation.effect.getComputedTiming().iterations === Infinity).map((animation) => animation.animationName ?? "a transition"));
        if (moving.length) found.push(`keeps moving: ${[...new Set(moving)].join(", ")}`);

        await page.evaluate(AXE);
        const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"], preload: false }));
        for (const { id, impact, help, nodes: all } of violations) {
            const nodes = all.filter((node) => !ACCEPTED.some(([rule, selector]) => rule === id && node.target.join(" ") === selector));
            if (nodes.length) found.push(`axe ${impact} ${id}: ${help} — ${nodes.slice(0, 3).map((node) => [node.target.join(" "), node.any[0]?.data?.contrastRatio && `${node.any[0].data.contrastRatio}:1, ${node.any[0].data.fgColor} on ${node.any[0].data.bgColor}`].filter(Boolean).join(" ")).join(" | ")}${nodes.length > 3 ? ` and ${nodes.length - 3} more` : ""}`);
        }

        const before = await page.evaluate(findLost);
        found.push(...before);
        for (const [what, css] of [["with wide text spacing", SPACING], ["with text twice as large", LARGE_TEXT]]) {
            const style = await page.addStyleTag({ content: css });
            await page.waitForTimeout(60);
            for (const lost of (await page.evaluate(findLost)).filter((one) => !before.includes(one))) found.push(`${what}: ${lost}`);
            if (process.env.PICTURES) await page.screenshot({ path: join(process.env.PICTURES, `${name.replace(/[^\w]+/g, "-")}-${size}-${css === SPACING ? "spacing" : "large"}.png`), fullPage: !(await page.locator("dialog[open]").count()) });
            await style.evaluate((element) => element.remove());
        }

        // Last, because it moves the focus and can open or close things.
        await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
        await page.keyboard.press("Shift");
        for (const unmarked of await page.evaluate(findUnmarked, false)) found.push(unmarked);
        await page.emulateMedia({ forcedColors: "active" });
        for (const unmarked of await page.evaluate(findUnmarked, true)) found.push(`in high contrast: ${unmarked}`);
    } catch (error) {
        found.push(`could not be looked at: ${error.message.split("\n")[0]}`);
    } finally {
        await context.close();
    }
    return [...new Set(found)].map((one) => `${name} (${size}): ${one}`);
}

const titles = new Map(); // title: the address that has it
const jobs = names.flatMap((name) => sizes.map((size) => [name, size]));
const total = jobs.length;
await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, async () => {
    for (let job; (job = jobs.shift());) problems.push(...await look(...job));
}));
await browser.close();
server.close();

if (problems.length) console.error(problems.sort().join("\n"));
console.log(`\n${total} views of ${pages.length} pages checked, ${problems.length} problem(s).`);
process.exit(problems.length ? 1 : 0);
