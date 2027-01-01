// Runs every tests/*.test.html file in a headless browser and aggregates the
// window.__testResults = { passCount, failCount, total, results } object each
// one sets when finished (a convention already shared by all 24 test files —
// see the harness code at the bottom of any tests/*.test.html for the exact
// shape). Requires `npm install` in this directory first (playwright).
//
//   node run-tests.js [chromium | firefox | webkit | iphone]
//
// webkit is the engine of Safari, but not Safari itself; iphone is that engine
// with the screen, touch and name of an iPhone.
//
// Serves the repo over plain HTTP itself (no dependency on the dev-only
// .claude/nocache_server.py) so this can run unattended in CI.
import { readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices, firefox, webkit } from "playwright";
import { startServer } from "./lib/serve.js";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SCRIPT_DIR, "..", "..");
const ENGINES = {
    chromium: [chromium],
    firefox: [firefox],
    webkit: [webkit],
    iphone: [webkit, devices["iPhone 15"]]
};
const engine = process.argv[2] ?? "chromium";
if (!Object.hasOwn(ENGINES, engine)) {
    console.error(`Unknown browser "${engine}". Use one of: ${Object.keys(ENGINES).join(", ")}.`);
    process.exit(2);
}
const [browserType, device] = ENGINES[engine];

// Regenerated fresh on every run so headingSemantics.test.html's discovered
// page list can never drift from what's actually tracked in git -- see
// generate-page-manifest.js for the discovery rules.
execFileSync(process.execPath, [join(SCRIPT_DIR, "generate-page-manifest.js")], { stdio: "inherit" });

// Safari starts a module before the styles of the page are there, and many tests
// look at sizes and colours. So each test waits until its page has loaded.
const MODULE = '<script type="module">';
const WAIT = 'if (document.readyState !== "complete") await new Promise((done) => addEventListener("load", done));';

// Without the bot check, also once the site has a key: no test can reach
// Cloudflare. tests/botCheck.test.html brings a key of its own.
const BOT_CHECK_KEY = join("js", "config", "botCheck.js");

const server = await startServer(ROOT, (path, data) => {
    if (path.endsWith(BOT_CHECK_KEY)) return 'export const TURNSTILE_SITE_KEY = "";';
    return path.endsWith(".test.html") ? data.toString().replaceAll(MODULE, () => `${MODULE} ${WAIT}`) : data;
});
const origin = `http://localhost:${server.address().port}`;
const testDir = join(ROOT, "tests");
const testFiles = readdirSync(testDir).filter((f) => f.endsWith(".test.html")).sort();

const browser = await browserType.launch();
const page = await browser.newPage(device);

// The tests bring their own data. Nothing may reach the internet, least of all
// the production project that js/core/config.js names.
await page.route((url) => url.protocol.startsWith("http") && url.hostname !== "localhost", (route) => route.abort());

let totalPass = 0;
let totalFail = 0;
let hardFailures = 0;
const lines = [];

for (const file of testFiles) {
    const consoleErrors = [];
    const onConsole = (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
    };
    const onPageError = (err) => consoleErrors.push(String(err));
    page.on("console", onConsole);
    page.on("pageerror", onPageError);

    try {
        await page.goto(`${origin}/tests/${file}`, { waitUntil: "load" });
        await page.waitForFunction(() => window.__testResults !== undefined, null, { timeout: 10000 });
        const results = await page.evaluate(() => window.__testResults);
        totalPass += results.passCount;
        totalFail += results.failCount;
        const status = results.failCount === 0 ? "PASS" : "FAIL";
        lines.push(`${status}  ${file}  (${results.passCount}/${results.total})`);
        for (const { name, detail } of (results.results ?? []).filter((result) => !result.pass)) {
            lines.push(`      ${name}${detail === undefined || detail === "" ? "" : ` — ${detail}`}`.slice(0, 500));
        }
    } catch {
        hardFailures++;
        const errSuffix = consoleErrors.length ? ` — console: ${consoleErrors.join(" | ")}` : "";
        lines.push(`ERROR ${file}  did not report window.__testResults within 10s${errSuffix}`);
    } finally {
        page.off("console", onConsole);
        page.off("pageerror", onPageError);
    }
}

await browser.close();
server.close();

console.log(lines.join("\n"));
console.log(
    `\n${totalPass} passed, ${totalFail} failed across ${testFiles.length} test files in ${engine}` +
        (hardFailures ? `, ${hardFailures} file(s) failed to load/report` : "") +
        "."
);

if (totalFail > 0 || hardFailures > 0) {
    process.exit(1);
}
