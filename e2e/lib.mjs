// The real pages against a local stack, with production's own headers. Notes every console error, failed request and exception.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { execFileSync, spawnSync } from "node:child_process"; import { createRequire } from "node:module";
export const T = process.cwd(); const ROOT = T, DB = "supabase_db_specbound", PORT = 8821; fs.mkdirSync(`${T}/walk`, { recursive: true });
const pw = createRequire(`${T}/tools/ci/package.json`)("playwright"), name = process.env.BROWSER ?? "chromium";
export const phone = name === "iphone" ? pw.devices["iPhone 15"] : null, chromium = pw[phone ? "webkit" : name];
const raw = execFileSync("supabase", ["status", "-o", "json"], { stdio: ["ignore", "pipe", "ignore"] }).toString();
export const s = JSON.parse(raw.slice(raw.indexOf("{")));
export const sql = q => { const r = spawnSync("docker", ["exec", "-i", DB, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1"], { input: q }); if (r.status) throw Error(r.stderr.toString()); return r.stdout.toString().trim(); };
const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain" };
const cfg = `export const SUPABASE_URL = "${s.API_URL}"; export const SUPABASE_KEY = "${s.PUBLISHABLE_KEY}";`;
const headers = Object.fromEntries(fs.readFileSync(`${ROOT}/_headers`, "utf8").split("\n").filter(l => /^  [A-Z][\w-]+: /.test(l)).slice(0, 5).map(l => l.trim().split(/: (.*)/)).map(([k, v]) => [k, v.replaceAll("https://xpxjqyraizntbtijzoyp.supabase.co", s.API_URL)]).filter(([k]) => k !== "Strict-Transport-Security"));
export const server = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split("?")[0]); try { const b = p === "/js/core/config.js" ? cfg : fs.readFileSync(ROOT + (p === "/" ? "/index.html" : p)); r.writeHead(200, { "content-type": types[path.extname(p) || ".html"] ?? "application/octet-stream", ...headers }); r.end(b); } catch { r.writeHead(404, { "content-type": "text/html", ...headers }); r.end(fs.readFileSync(`${ROOT}/404.html`)); } }).listen(PORT, "127.0.0.1");
export const SITE = `http://127.0.0.1:${PORT}`;
export const notes = new Map();
export const note = (who, page, text) => { const key = `${page.replace(SITE, "").replace(/[?#].*/, "")} | ${text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/token=[\w.-]+/g, "token=…").replace(s.API_URL, "<api>").slice(0, 420)}`; const n = notes.get(key) ?? { who: new Set(), times: 0 }; n.who.add(who); n.times++; notes.set(key, n); };
export const hosts = new Map();
export function watch(page, who) {
    page.on("request", r => { const h = r.url().startsWith("http") ? new URL(r.url()).host : r.url().split(":")[0]; hosts.set(h, (hosts.get(h) ?? 0) + 1); });
    page.on("console", m => { if (["error", "warning"].includes(m.type())) note(who, page.url(), `console ${m.type()}: ${m.text()}`); });
    page.on("pageerror", e => note(who, page.url(), `UNCAUGHT: ${e.message}`));
    page.on("response", r => { if (r.status() >= 400) note(who, page.url(), `HTTP ${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, "")}`); });
    page.on("requestfailed", r => { const e = r.failure()?.errorText; if (e !== "net::ERR_ABORTED") note(who, page.url(), `request failed: ${r.url().replace(/\?.*/, "")} ${e}`); });
}
let failed = 0;
export const step = async (name, work, page) => { const t = Date.now(); try { const d = await work(); console.log(`PASS ${name}${d ? ` :: ${d}` : ""} (${((Date.now() - t) / 1000).toFixed(1)} s)`); return true; } catch (e) { failed++; console.log(`FAIL ${name} :: ${e.message.split("\n").slice(0, 4).join(" ").slice(0, 500)}`); if (page) await page.screenshot({ path: `${T}/walk/fail-${name.replace(/\W+/g, "_").slice(0, 60)}.png` }).catch(() => {}); return false; } };
export const must = (c, d = "") => { if (!c) throw Error(`not as expected: ${typeof d === "string" ? d : JSON.stringify(d)}`); };
export const finish = async browser => { await browser.close(); server.close(); console.log(`\n--- hosts: ${[...hosts].map(([h, n]) => `${h} ${n}`).join(", ")}`); console.log(`\n--- ${notes.size} kinds of errors or warnings`); for (const [k, n] of [...notes].sort()) console.log(`${String(n.times).padStart(3)}x [${[...n.who].join(",")}] ${k}`); console.log(failed ? `\n${failed} STEP(S) FAILED` : "\nALL STEPS PASSED"); process.exit(failed ? 1 : 0); };
