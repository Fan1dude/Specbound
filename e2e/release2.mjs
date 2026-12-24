// Release 2, step by step as in docs/ROLLOUT.md, on a new stack: today's website and the new one, forwards and back.
//   node release2.mjs <today's website> <the new one, with a stack that runs without 0061 and 0062>
import fs from "node:fs"; import http from "node:http"; import path from "node:path"; import { spawnSync } from "node:child_process"; import { createRequire } from "node:module";
const [OLD, NEW] = process.argv.slice(2).map(p => path.resolve(p)), HOLD = path.resolve(process.argv[4]);
const { chromium } = createRequire(`${NEW}/tools/ci/package.json`)("playwright");
const run = (cmd, args, input) => { const r = spawnSync(cmd, args, { cwd: NEW, input, encoding: "utf8" }); if (r.status) throw Error(`${cmd} ${args.join(" ")}: ${(r.stderr + r.stdout).slice(-600)}`); return r.stdout + r.stderr; };
const st = run("supabase", ["status", "-o", "json"]), s = JSON.parse(st.slice(st.indexOf("{"), st.lastIndexOf("}") + 1));
const sql = q => { const r = spawnSync("docker", ["exec", "-i", "supabase_db_specbound", "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1"], { input: q, encoding: "utf8" }); if (r.status) throw Error(r.stderr); return r.stdout.trim(); };
let ROOT = OLD, failed = 0; const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const cfg = `export const SUPABASE_URL = "${s.API_URL}"; export const SUPABASE_KEY = "${s.PUBLISHABLE_KEY}";`;
const server = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split("?")[0]); try { const b = p === "/js/core/config.js" ? cfg : fs.readFileSync(ROOT + (p === "/" ? "/index.html" : p)); r.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream", "cache-control": "no-store" }); r.end(b); } catch { r.writeHead(404); r.end(); } }).listen(8821, "127.0.0.1");
const SITE = "http://127.0.0.1:8821", tag = Date.now().toString(36).slice(-6), browser = await chromium.launch();
const must = (c, d) => { if (!c) throw Error(`not as expected: ${typeof d === "string" ? d : JSON.stringify(d)}`); };
const step = async (name, work) => { try { const d = await work(); console.log(`PASS ${name}${d ? ` :: ${d}` : ""}`); } catch (e) { failed++; console.log(`FAIL ${name} :: ${e.message.split("\n").slice(0, 3).join(" ").slice(0, 600)}`); } };
sql(`insert into public.beta_invites (code, max_uses) values ('R2-${tag}', 50)`);
const toasts = p => p.evaluate(() => [...document.querySelectorAll(".toast")].map(t => t.textContent.trim()).join(" / "));
const toast = (p, re) => p.waitForFunction(x => [...document.querySelectorAll(".toast")].some(t => new RegExp(x).test(t.textContent)), re.source, { timeout: 20000 });
const guidelines = async p => { await p.waitForTimeout(800); const box = p.locator("#guidelinesAcceptCheckbox"); if (await box.isVisible().catch(() => false)) { await box.check(); await p.locator('dialog [data-action="accept"]').click(); } };
const closeDialogs = async p => { for (const a of ["skip", "close"]) { const d = p.locator(`dialog [data-action="${a}"]`).first(); if (await d.isVisible().catch(() => false)) await d.click(); } };
let n = 0;
async function signUp(expected = true) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), p = await ctx.newPage(); p.setDefaultTimeout(15000); const name = `r2_${tag}_${++n}`, email = `${name}@example.test`;
    await p.goto(`${SITE}/pages/signup.html`); await p.fill("#username", name); await p.fill("#email", email); await p.fill("#password", `Synthetic-${tag}-1!`); await p.fill("#inviteCode", `R2-${tag}`);
    for (const box of ["#agreeAge", "#agreeCountry"]) if (await p.locator(box).count()) await p.check(box);
    await p.click("#signupSubmit");
    if (!expected) { await p.waitForTimeout(3000); must(/signup/.test(p.url()) && sql(`select count(*) from auth.users where email = '${email}'`) === "0", "an account was made"); const said = await toasts(p); await ctx.close(); return said; }
    await p.waitForURL(u => !/signup/.test(u.pathname)); await p.waitForTimeout(1200); await closeDialogs(p);
    const id = sql(`select u.id from auth.users u join public.profiles p on p.id = u.id where u.email = '${email}' and p.username = '${name}'`); must(id, "no account with a profile"); return { p, id, name };
}
async function start(one) {
    const { p } = one; await p.goto(`${SITE}/pages/upload.html`); await p.waitForLoadState("networkidle"); await p.fill("#title", "Rehearsal desk"); await p.locator("label.technology-picker-card").first().click(); await p.click("#createDraftSubmit"); await p.waitForURL(/edit\.html\?draft=/); one.draft = new URL(p.url()).searchParams.get("draft");
    await p.waitForLoadState("networkidle"); await p.fill("#fieldDescription", "A made-up project, long enough to be published."); await p.waitForTimeout(3000); await p.click('[data-section="gallery"]');
    const png = Buffer.from(await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 1200; c.height = 800; c.getContext("2d").fillRect(0, 0, 600, 800); return c.toDataURL("image/png").split(",")[1]; }), "base64");
    await p.setInputFiles("#galleryFileInput", { name: "one.png", mimeType: "image/png", buffer: png }); await p.waitForFunction(() => document.querySelector("#galleryGrid .gallery-item img")?.naturalWidth > 0, null, { timeout: 30000 }); await p.waitForTimeout(1500);
}
// The new website asks what changed when a project is updated; today's does not.
async function publish(one, { log = false, again = false } = {}) {
    const { p, draft } = one; await p.goto(`${SITE}/pages/build/edit.html?draft=${draft}`); await p.waitForLoadState("networkidle"); const before = +sql(`select count(*) from public.build_revisions r join public.project_drafts d on d.published_build_id = r.build_id where d.id = '${draft}'`);
    if (again) { await p.fill("#fieldDescription", `A made-up project, changed at ${Date.now()}.`); await p.waitForTimeout(3000); }
    await p.waitForFunction(() => !document.getElementById("editorPublishBtn").disabled); await p.click("#editorPublishBtn"); await guidelines(p);
    if (log) { await p.waitForSelector("dialog #buildLogTitle"); await p.fill("#buildLogTitle", "Sanded the top"); await p.locator("dialog summary").click(); await p.locator("dialog textarea").last().fill("Oil it"); await p.locator('dialog [type="submit"]').click(); }
    await toast(p, /[Pp]ublished|updated/); await p.waitForTimeout(500); await closeDialogs(p);
    const after = +sql(`select count(*) from public.build_revisions r join public.project_drafts d on d.published_build_id = r.build_id where d.id = '${draft}'`); must(after === before + 1, { before, after }); return `version ${after}`;
}
const save = async one => { const { p } = one; await p.goto(`${SITE}/pages/settings.html`); await p.waitForLoadState("networkidle"); await p.waitForFunction(() => document.getElementById("username").value); await p.fill("#displayName", `Name ${Date.now()}`); const want = await p.inputValue("#displayName"); await p.locator('#displayName').press("Enter"); await p.waitForTimeout(1500); must(sql(`select display_name from public.profiles where id = '${one.id}'`) === want, "Settings were not saved"); };
const open = async one => { const slug = sql(`select b.slug from public.project_drafts d join public.builds b on b.id = d.published_build_id where d.id = '${one.draft}'`); const p = await (await browser.newContext()).newPage(); await p.goto(`${SITE}/pages/build/build.html?slug=${slug}`); await p.waitForFunction(() => document.getElementById("buildImage")?.naturalWidth > 0, null, { timeout: 20000 }); await p.waitForSelector("#revisionTimeline .journal-entry"); const t = await p.locator("#revisionTimeline").innerText(); await p.context().close(); return t; };
const files = () => fs.readdirSync(`${NEW}/supabase/migrations`).filter(f => /^006[12]/.test(f)), ledger = () => sql("select count(*) || ' up to ' || max(version) from supabase_migrations.schema_migrations");
const apply = async v => { const f = fs.readdirSync(HOLD).find(x => x.startsWith(v)); fs.copyFileSync(`${HOLD}/${f}`, `${NEW}/supabase/migrations/${f}`); const dry = run("supabase", ["db", "push", "--local", "--dry-run"]); const listed = [...new Set(dry.match(/\b\d{4}_\w+\.sql/g))]; must(listed.length === 1 && listed[0] === f, listed); run("supabase", ["db", "push", "--local", "--yes"]); return ledger(); };
const back = v => { const f = fs.readdirSync(`${NEW}/supabase/rollbacks`).find(x => x.startsWith(v)); sql(fs.readFileSync(`${NEW}/supabase/rollbacks/${f}`, "utf8")); run("supabase", ["migration", "repair", "--local", "--status", "reverted", v]); fs.rmSync(`${NEW}/supabase/migrations/${files().find(x => x.startsWith(v))}`); return ledger(); };
const marks = () => sql("select (select count(*) from public.builds) || '|' || (select count(*) from public.build_revisions) || '|' || (select count(*) from public.project_drafts) || '|' || (select count(*) from public.comments)");
let ana, bo, cy;

console.log("\n== Today: 0060 and today's website"); await step("the ledger ends with 0060", () => { must(/^61 up to 0060/.test(ledger()), ledger()); return ledger(); });
await step("somebody signs up", async () => { ana = await signUp(); }); await step("publishes", async () => { await start(ana); return publish(ana); });
console.log("\n== 2.2: 0061, still today's website"); await step("0061 alone is listed, and applied", () => apply("0061"));
await step("signing up", async () => { bo = await signUp(); }); await step("publishing something new", async () => { await start(bo); return publish(bo); }); await step("updating", () => publish(ana, { again: true })); await step("Settings", () => save(ana)); await step("a visitor sees the project", async () => { await open(ana); });
console.log("\n== 2.3: the new website, before 0062"); ROOT = NEW;
await step("signing up asks for age and country, and works", async () => { cy = await signUp(); }); await step("publishing something new", async () => { await start(cy); return publish(cy); }); await step("updating, with a log", () => publish(ana, { again: true, log: true })); await step("the log is shown", async () => { const t = await open(ana); must(/Sanded the top/.test(t) && /Oil it/.test(t), t.slice(0, 300)); }); await step("Settings", () => save(bo));
console.log("\n== 2.4: 0062, the new website"); await step("0062 alone is listed, and applied", () => apply("0062"));
await step("signing up leaves two rows in agreements", async () => { const one = await signUp(); must(sql(`select string_agg(document, ',' order by document) from public.agreements where user_id = '${one.id}'`) === "age_13,us_resident", "agreements"); }); await step("people from before can go on: update with a log", () => publish(ana, { again: true, log: true })); await step("and Settings", () => save(ana));
await step("the API refuses an account without the answers", async () => { const r = await fetch(`${s.API_URL}/auth/v1/signup`, { method: "POST", headers: { apikey: s.PUBLISHABLE_KEY, "content-type": "application/json" }, body: JSON.stringify({ email: `api-${tag}@example.test`, password: "Synthetic-1-abc!", data: { username: `api_${tag}`, invite_code: `R2-${tag}` } }) }); must(r.status >= 400 && sql(`select count(*) from auth.users where email = 'api-${tag}@example.test'`) === "0", r.status); return `HTTP ${r.status}`; });
const kept = marks();
console.log("\n== Back, only the website: today's website with 0062"); ROOT = OLD;
await step("EXPECTED TO BE STOPPED: signing up", async () => `it says "${await signUp(false)}"`); await step("everything else works: updating", () => publish(ana, { again: true })); await step("Settings", () => save(ana)); await step("a visitor sees the project", async () => { await open(ana); });
console.log("\n== Back: 0062"); await step("0062 is taken back", () => back("0062")); await step("signing up works again with today's website", async () => { await signUp(); });
console.log("\n== Back: 0061"); await step("0061 is taken back", () => { const l = back("0061"); must(/^61 up to 0060/.test(l), l); return l; }); await step("updating", () => publish(ana, { again: true })); await step("the title of a log is still there", async () => { const t = await open(ana); must(/Sanded the top/.test(t) && !/Oil it/.test(t), t.slice(0, 300)); }); await step("signing up", async () => { await signUp(); });
await step("no project, version, draft or comment was lost", () => { const now = marks().split("|").map(Number), was = kept.split("|").map(Number); must(now.every((x, i) => x >= was[i]), { was, now }); return `${kept} -> ${marks()}`; });
console.log("\n== And forwards again"); await step("0061", () => apply("0061")); ROOT = NEW; await step("0062", () => apply("0062")); await step("signing up", async () => { await signUp(); }); await step("updating, with a log", () => publish(ana, { again: true, log: true }));
await browser.close(); server.close(); console.log(failed ? `\n${failed} STEP(S) FAILED` : "\nALL STEPS PASSED"); process.exit(failed ? 1 : 0);
