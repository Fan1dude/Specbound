import { phone, chromium, finish, must, note, s, SITE, sql, step, T, watch } from "./lib.mjs";
const browser = await chromium.launch({}), tag = Date.now().toString(36).slice(-6);
sql(`insert into public.beta_invites (code, max_uses) values ('WALK-${tag}', 20)`);
const image = async (page, color, w = 1600, h = 1000) => Buffer.from((await page.evaluate(([color, w, h]) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = color; x.fillRect(0, 0, w, h); x.fillStyle = "#111"; x.font = "80px sans-serif"; x.fillText("synthetic", 200, 300); return c.toDataURL("image/png"); }, [color, w, h])).split(",")[1], "base64");
const toast = (page, re, timeout = 15000) => page.waitForFunction(src => [...document.querySelectorAll(".toast-container .toast, .toast")].some(t => new RegExp(src).test(t.textContent)), re.source, { timeout });
async function person(name) {
    const ctx = await browser.newContext(phone ?? { viewport: { width: 1280, height: 900 } }), page = await ctx.newPage(); page.setDefaultTimeout(15000); watch(page, name);
    const one = { name, ctx, page, username: `${name}_${tag}`, email: `${name}-${tag}@example.test`, password: `Synthetic-${tag}-1!` };
    await step(`${name}: signs up with an invite code`, async () => {
        await page.goto(`${SITE}/pages/signup.html`); await page.fill("#username", one.username); await page.fill("#email", one.email); await page.fill("#password", one.password); await page.fill("#inviteCode", `WALK-${tag}`);
        await page.click("#signupSubmit"); await page.waitForTimeout(400); must(/signup/.test(page.url()) && sql(`select count(*) from auth.users where email = '${one.email}'`) === "0", "an account without the agreements");
        await page.check("#agreeAge"); await page.check("#agreeCountry"); if (await page.locator("#agreePolicies").isVisible()) await page.check("#agreePolicies");
        await page.click("#signupSubmit"); await page.waitForURL(u => !/signup/.test(u.pathname)); one.id = sql(`select id from auth.users where email = '${one.email}'`); must(one.id && sql(`select username from public.profiles where id = '${one.id}'`) === one.username, "no profile"); must(sql(`select string_agg(document, ',' order by document) from public.agreements where user_id = '${one.id}'`) === "age_13,us_resident", "agreements"); return page.url().replace(SITE, "");
    }, page);
    await page.waitForTimeout(1200); const dialog = page.locator('dialog [data-action="skip"]').first(); if (await dialog.isVisible().catch(() => false)) { await dialog.click(); await page.waitForTimeout(300); }
    return one;
}
const [ana, bo, mo] = [await person("ana"), await person("bo"), await person("mo")];
let build, draft;
const go = async (page, path) => { await page.goto(SITE + path); await page.waitForLoadState("networkidle"); };
const buildLog = async (page, title, next = "") => { await page.waitForSelector("dialog #buildLogTitle"); await page.fill("#buildLogTitle", title); if (next) { await page.locator("dialog summary").click(); await page.locator('dialog textarea').last().fill(next); } await page.locator('dialog [type="submit"]').click(); };
const confirm = async page => { await page.locator('dialog [data-action="confirm"]').last().click(); };
const guidelines = async page => { const box = page.locator("#guidelinesAcceptCheckbox"); await page.waitForTimeout(700); if (await box.isVisible().catch(() => false)) { await box.check(); await page.locator('dialog [data-action="accept"]').click(); return true; } return false; };

await step("ana: starts a project", async () => {
    const p = ana.page; await go(p, "/pages/upload.html"); await p.fill("#title", "Walk-through desk"); await p.locator('label.technology-picker-card').first().click(); await p.click("#createDraftSubmit"); await p.waitForURL(/edit\.html\?draft=/); draft = new URL(p.url()).searchParams.get("draft");
}, ana.page);
await step("ana: fills it in, and it is saved by itself", async () => {
    const p = ana.page; await p.waitForSelector("#fieldDescription"); await p.waitForLoadState("networkidle"); await p.fill("#fieldDescription", "A made-up project for a walk through the whole site, long enough to publish, with an apostrophe's edge & <b>markup</b>."); await p.fill("#fieldTags", "walnut, Standing Desk, c"); await p.waitForTimeout(3500);
    must(sql(`select description from public.project_drafts where id = '${draft}'`).includes("<b>markup</b>"), "not saved");
}, ana.page);
await step("ana: adds two pictures", async () => {
    const p = ana.page; await p.click('[data-section="gallery"]'); await p.setInputFiles("#galleryFileInput", [{ name: "one.png", mimeType: "image/png", buffer: await image(p, "#B79AE6") }, { name: "two.png", mimeType: "image/png", buffer: await image(p, "#6FC3A4") }]).catch(async () => { for (const c of ["#B79AE6", "#6FC3A4"]) { await p.setInputFiles("#galleryFileInput", { name: "x.png", mimeType: "image/png", buffer: await image(p, c) }); await p.waitForTimeout(2500); } });
    await p.waitForFunction(() => document.querySelectorAll("#galleryGrid .gallery-item img").length === 2 && [...document.querySelectorAll("#galleryGrid .gallery-item img")].every(i => i.naturalWidth > 0), null, { timeout: 30000 });
}, ana.page);
await step("ana: tries the other two tabs", async () => {
    const p = ana.page; await p.click('[data-section="specifications"]'); const first = p.locator('#specificationsFields input[type="text"]').first(); if (await first.count()) await first.fill("Test value"); 
    if (await p.locator('[data-action="quick-add-category"]').first().isVisible().catch(() => false)) { await p.locator('[data-action="quick-add-category"]').first().click(); await p.waitForTimeout(400); await p.locator('[data-action="add-item"]').first().click(); await p.waitForTimeout(400); await p.locator('[data-action="edit-item-title"]').first().fill("A made-up lamp"); await p.keyboard.press("Tab"); }
    await p.click('[data-section="resources"]'); await p.click("#addResourceBtn"); await p.locator("#resourcesList input").nth(0).fill("Docs"); await p.locator("#resourcesList input").nth(1).fill("https://example.com/docs"); await p.waitForTimeout(3500);
    return sql(`select 'resources ' || coalesce(jsonb_array_length(to_jsonb(resources)), 0) from public.project_drafts where id = '${draft}'`);
}, ana.page);
await step("ana: publishes, after accepting the guidelines once", async () => {
    const p = ana.page; await p.waitForFunction(() => !document.getElementById("editorPublishBtn").disabled); await p.click("#editorPublishBtn"); const asked = await guidelines(p); await toast(p, /Project published/); build = sql(`select b.id || '|' || b.slug from public.project_drafts d join public.builds b on b.id = d.published_build_id where d.id = '${draft}'`).split("|"); must(build[1], "no build");
    await p.waitForTimeout(500); const close = p.locator('dialog [data-action="close"]'); const congrats = await close.isVisible().catch(() => false); if (congrats) await close.click(); must(asked && congrats, { asked, congrats }); return build[1];
}, ana.page);
const pageOf = () => `/pages/build/build.html?slug=${encodeURIComponent(build[1])}`;
await step("a visitor sees it, with its picture and no markup", async () => {
    const ctx = await browser.newContext(phone ?? {}), p = await ctx.newPage(); watch(p, "visitor"); await go(p, pageOf()); await p.waitForFunction(() => document.getElementById("buildImage")?.naturalWidth > 0); const r = await p.evaluate(() => [document.getElementById("buildTitle").textContent.trim(), document.getElementById("buildDescription").textContent.includes("<b>markup</b>"), document.title]); must(r[0] === "Walk-through desk" && r[1], r);
    await go(p, pageOf()); const views = sql(`select views from public.builds where id = '${build[0]}'`); must(views === "1", `views ${views}`); await ctx.close(); return `one view counted for two visits; title "${r[2]}"`;
});
await step("bo: likes, saves and comments", async () => {
    const p = bo.page; await go(p, pageOf()); await p.waitForTimeout(500); await p.click("#likeBtn"); await p.click("#saveBtn"); await p.fill("#commentBody", "Nice <script>alert(1)</script> build & 'quotes'"); await p.click("#commentSubmitBtn"); await guidelines(p); await toast(p, /Comment posted/); await p.waitForFunction(() => document.querySelector("#commentsList .comment-item")?.textContent.includes("<script>alert(1)</script>"));
    const n = sql(`select (select count(*) from public.likes where build_id = '${build[0]}') || '|' || (select count(*) from public.saved_builds where build_id = '${build[0]}') || '|' || (select count(*) from public.comments where build_id = '${build[0]}')`); must(n === "1|1|1", n);
}, bo.page);
await step("bo: likes survive a reload, and can be taken back", async () => {
    const p = bo.page; await go(p, pageOf()); await p.waitForFunction(() => document.getElementById("likeCount").textContent.trim() === "1"); await p.click("#likeBtn"); await p.waitForFunction(() => document.getElementById("likeCount").textContent.trim() === "0"); await p.click("#likeBtn"); await p.waitForFunction(() => document.getElementById("likeCount").textContent.trim() === "1");
}, bo.page);
await step("bo: follows ana and reports the build", async () => {
    const p = bo.page; await go(p, `/pages/profile.html?user=${ana.id}`); await p.click("#followBtn"); await p.waitForTimeout(1000); must(sql(`select count(*) from public.follows where follower_id = '${bo.id}'`) === "1", "no follow");
    await go(p, pageOf()); await p.locator("#buildReportAction .report-content-btn").click(); await p.fill("#reportReasonInput", "Made-up report"); await p.locator('dialog [data-action="submit"]').click(); await p.waitForTimeout(1200); must(sql(`select count(*) from public.content_reports where reporter_id = '${bo.id}'`) === "1", "no report");
}, bo.page);
await step("bo: sends feedback", async () => {
    const p = bo.page; await p.click("#footerFeedbackBtn"); await p.fill("#feedbackMessageInput", "Made-up feedback from the walk-through"); await p.locator('dialog [data-action="submit"]').click(); await p.waitForTimeout(1200); must(sql(`select count(*) from public.feedback_submissions where message like 'Made-up feedback%' and user_id = '${bo.id}'`) === "1", "not stored");
    await go(p, "/pages/my-feedback.html"); await p.waitForFunction(() => /Made-up feedback/.test(document.getElementById("myFeedbackList").textContent));
}, bo.page);
await step("ana: is told about it all", async () => {
    const p = ana.page; await go(p, "/pages/notifications.html"); await p.waitForTimeout(800); const text = await p.evaluate(() => document.getElementById("main").innerText); must(/liked/i.test(text) && /comment/i.test(text) && /follow/i.test(text), text.slice(0, 400)); if (phone) await p.click("#navToggle"); await p.click("#notificationBellButton"); await p.waitForTimeout(500); await p.click("#notificationMarkAllRead"); await p.waitForTimeout(800); must(sql(`select count(*) from public.notifications where recipient_id = '${ana.id}' and read_at is null`) === "0", "still unread");
}, ana.page);
await step("ana: removes bo's comment from her own build", async () => { const p = ana.page; await go(p, pageOf()); await p.locator(".comment-delete-btn").first().click(); await confirm(p); await toast(p, /Comment deleted/); must(sql(`select count(*) from public.comments where deleted_at is null and build_id = '${build[0]}'`) === "0", "still there"); }, ana.page);
await step("ana: publishes a second version and brings the first back into the draft", async () => {
    const p = ana.page; await go(p, `/pages/build/edit.html?draft=${draft}`); await p.fill("#fieldTitle", "Walk-through desk, second version"); await p.waitForTimeout(3000); await p.click("#editorPublishBtn"); await buildLog(p, "Sanded the top", "Oil it"); await toast(p, /Project published/); must(sql(`select count(*) from public.build_revisions where build_id = '${build[0]}'`) === "2", "revisions");
    await go(p, pageOf()); const first = sql(`select id from public.build_revisions where build_id = '${build[0]}' order by created_at limit 1`); const link = await p.evaluate(id => [...document.querySelectorAll("a.journal-version")].map(a => a.getAttribute("href")).find(h => h.includes(id)) ?? [...document.querySelectorAll("a.journal-version")].map(a => a.getAttribute("href")).join(" "), first); must(!/ /.test(link), link);
    await p.goto(new URL(link, p.url()).href); await p.waitForLoadState("networkidle"); await p.click("#restoreRevisionBtn"); await confirm(p); await p.waitForURL(/edit\.html/); await p.waitForFunction(() => document.getElementById("fieldTitle")?.value === "Walk-through desk");
}, ana.page);
await step("ana: corrects the words of a Build Log; the version stays", async () => {
    const p = ana.page; await go(p, pageOf()); const before = sql(`select md5(string_agg(snapshot_title || snapshot_description || version, '|' order by created_at)) from public.build_revisions where build_id = '${build[0]}'`);
    await p.locator(".journal-edit").first().click(); await p.fill("#buildLogTitle", "Sanded and oiled the top"); await p.locator('dialog [type="submit"]').click(); await toast(p, /Build Log saved/); await go(p, pageOf()); must(await p.evaluate(() => /Sanded and oiled the top/.test(document.getElementById("revisionTimeline").innerText)), "not shown");
    must(before === sql(`select md5(string_agg(snapshot_title || snapshot_description || version, '|' order by created_at)) from public.build_revisions where build_id = '${build[0]}'`), "the version changed");
}, ana.page);
await step("ana: the Workshop says what is next; archives, sees it archived, restores", async () => {
    const p = ana.page; await go(p, "/pages/workshop.html"); await p.waitForSelector(".workshop-continue-card"); const next = await p.evaluate(() => document.getElementById("workshopContinue").innerText); must(/Oil it/.test(next), next);
    await p.locator("[data-archive]").first().click(); await p.waitForTimeout(500); if (await p.locator('dialog [data-action="confirm"]').isVisible().catch(() => false)) await confirm(p); await p.waitForSelector("[data-restore]"); await go(bo.page, pageOf()); must(await bo.page.locator("#buildArchived").isVisible(), "a visitor does not see that it is archived");
    await p.locator("[data-restore]").first().click(); await p.waitForSelector("[data-archive]"); must(sql(`select archived_at is null from public.builds where id = '${build[0]}'`) === "t", "still archived");
}, ana.page);
await step("a visitor finds it by a tag", async () => {
    const ctx = await browser.newContext(phone ?? {}), p = await ctx.newPage(); watch(p, "visitor"); await go(p, pageOf()); await p.locator("#buildTags a").filter({ hasText: /standing desk/i }).click(); await p.waitForURL(/search\.html/); await p.waitForSelector(".blueprint-card"); must(/Walk-through/.test(await p.evaluate(() => document.getElementById("searchResults").innerText)), p.url()); await ctx.close();
});
await step("an error on a page is reported without its words", async () => {
    const p = bo.page; await go(p, "/index.html"); await p.evaluate(() => { Promise.reject("my secret words"); }); await p.waitForTimeout(1500); must(sql("select count(*) from public.client_errors where message = '[text]'") === "1" && sql("select count(*) from public.client_errors where client_errors::text like '%secret%'") === "0", sql("select coalesce(string_agg(message, ' / '), 'none') from public.client_errors"));
}, bo.page);
await step("ana: takes it offline; bo can't see it, ana can; then puts it back", async () => {
    const p = ana.page; await go(p, `/pages/build/edit.html?draft=${draft}`); await p.click("#editorUnpublishBtn"); await confirm(p); await toast(p, /unpublished/); await go(bo.page, pageOf()); await bo.page.waitForTimeout(800); const seen = await bo.page.evaluate(() => document.getElementById("main").innerText); must(!/Walk-through/.test(seen), seen.slice(0, 200));
    await go(p, pageOf()); await p.waitForFunction(() => /Walk-through/.test(document.getElementById("buildTitle").textContent)); await go(p, `/pages/build/edit.html?draft=${draft}`); await p.waitForFunction(() => /Publish Again/.test(document.getElementById("editorPublishBtn").textContent) && !document.getElementById("editorPublishBtn").disabled); await p.click("#editorPublishBtn"); await buildLog(p, ""); await toast(p, /Project published/); return `bo saw: ${seen.replace(/\s+/g, " ").slice(0, 90)}`;
}, ana.page);
await step("ana: changes her profile and picture", async () => {
    const p = ana.page; await go(p, "/pages/settings.html"); await p.waitForTimeout(700); await p.fill("#displayName", "Ana <i>Example</i>"); await p.fill("#headline", "Builds made-up desks"); await p.fill("#bio", "Line one\nLine two"); await p.setInputFiles("#avatar", { name: "me.png", mimeType: "image/png", buffer: await image(p, "#E6B35A", 900, 900) }); await p.waitForTimeout(3000); await p.click("#saveProfile"); await p.waitForTimeout(2500);
    await go(p, `/pages/profile.html?user=${ana.id}`); await p.waitForTimeout(800); const r = await p.evaluate(() => [document.getElementById("main").innerText.includes("Ana <i>Example</i>"), document.querySelector("#profileAvatar img")?.naturalWidth > 0]); must(r[0] && r[1], r);
}, ana.page);
await step("ana: finds the build in Search and Explore", async () => {
    const p = ana.page; await go(p, "/pages/search.html?q=Walk-through"); await p.waitForTimeout(1500); const found = await p.evaluate(() => document.getElementById("searchResults").innerText); must(/Walk-through/.test(found), found.slice(0, 200)); await go(p, "/pages/explore.html"); await p.fill("#exploreSearch", "Walk-through"); await p.waitForTimeout(1200); must(await p.evaluate(() => /Walk-through/.test(document.getElementById("exploreGrid").innerText)), "not in Explore"); await p.selectOption("#sortFilter", { index: 1 }); await p.waitForTimeout(600);
}, ana.page);
sql(`insert into public.profile_roles (user_id, role) values ('${mo.id}', 'staff'), ('${mo.id}', 'moderator')`);
await step("mo: handles the report and the feedback", async () => {
    const p = mo.page; await go(p, "/pages/moderation.html"); await p.waitForSelector(".report-card"); await p.locator('.report-card [data-action="resolve-report"]').first().click(); await p.waitForTimeout(500); if (await p.locator('dialog [data-action="confirm"]').isVisible().catch(() => false)) await confirm(p); await p.waitForTimeout(1200); must(sql(`select count(*) from public.content_reports where status = 'open' and reporter_id = '${bo.id}'`) === "0", "report still open"); await p.click("#moderationHistoryTab"); await p.waitForTimeout(800);
    await go(p, "/pages/feedback.html"); await p.waitForSelector(".feedback-card"); await p.locator(`.feedback-card [data-action="update-feedback-status"]`).first().click(); await p.waitForTimeout(500); if (await p.locator('dialog [data-action="confirm"]').isVisible().catch(() => false)) await confirm(p); await p.waitForTimeout(1200); return sql(`select string_agg(status, ',') from public.feedback_submissions where user_id = '${bo.id}'`);
}, mo.page);
await step("bo: hears about the report", async () => { const p = bo.page; await go(p, "/pages/notifications.html"); await p.waitForTimeout(800); return (await p.evaluate(() => document.getElementById("main").innerText)).replace(/\s+/g, " ").slice(0, 160); }, bo.page);
await step("ana: changes her password, signs out and in again", async () => {
    const p = ana.page, next = `${ana.password}2`; await go(p, "/pages/settings.html"); await p.fill("#currentPassword", ana.password); await p.fill("#newPassword", next); await p.fill("#confirmNewPassword", next); await p.click("#changePasswordSubmit"); await toast(p, /[Pp]assword (changed|updated)/); if (phone) { await p.click("#navToggle"); await p.locator(".mobile-account-link.logout-link").click(); } else { await p.click("#builderMenuButton"); await p.waitForTimeout(300); await p.locator("#builderDropdown button, #builderDropdown a").filter({ hasText: /sign out|log out/i }).click(); } await p.waitForTimeout(1500);
    await go(p, "/pages/login.html"); await p.fill("#email", ana.email); await p.fill("#password", next); await p.click("#loginSubmit"); await p.waitForURL(u => !/login/.test(u.pathname)); ana.password = next;
}, ana.page);
await step("ana: deletes the published build and keeps the draft", async () => { const p = ana.page; await go(p, `/pages/build/edit.html?draft=${draft}`); await p.waitForFunction(() => !document.getElementById("editorDangerZone").hidden); await p.click("#deletePublishedBuildBtn"); await confirm(p); await toast(p, /Project deleted/); must(sql(`select (select count(*) from public.builds where id = '${build[0]}') || '|' || (select count(*) from public.project_drafts where id = '${draft}')`) === "0|1", "rows"); }, ana.page);
await step("bo: deletes the account", async () => {
    const p = bo.page; await go(p, "/pages/settings.html"); await p.waitForTimeout(800); await p.click("#deleteAccountBtn"); await p.fill("#deleteAccountPassword", bo.password); await p.fill("#deleteAccountPhrase", "DELETE MY ACCOUNT"); await p.locator('dialog [data-action="confirm"]').click(); await p.waitForURL(/account-deleted/, { timeout: 60000 }); must(sql(`select count(*) from auth.users where id = '${bo.id}'`) === "0", "still there"); must(sql(`select count(*) from public.build_view_cooldowns where viewer_key = '${bo.id}'`) === "0", "view history left");
}, bo.page);
globalThis.people = { ana, bo, mo, tag };
// --- Every page, as a visitor, as ana and as staff, on a wide and on a narrow screen
const other = sql(`select slug from public.builds where visibility = 'public' order by created_at desc limit 1`);
const pages = ["/index.html", "/404.html", "/design-system.html", "/pages/explore.html", "/pages/search.html", "/pages/search.html?q=desk", "/pages/upload.html", "/pages/workshop.html", "/pages/profile.html", `/pages/profile.html?user=${ana.id}`, "/pages/profile.html?user=not-an-id", `/pages/followers.html?user=${ana.id}`, `/pages/following.html?user=${ana.id}`, "/pages/notifications.html", "/pages/settings.html", "/pages/feedback.html", "/pages/my-feedback.html", "/pages/moderation.html", "/pages/login.html", "/pages/signup.html", "/pages/forgotPassword.html", "/pages/updatePassword.html", "/pages/account-deleted.html", "/pages/build/build.html", "/pages/build/build.html?slug=nothing-here", ...other ? [`/pages/build/build.html?slug=${other}`] : [], "/pages/build/edit.html", `/pages/build/edit.html?draft=${draft}`, "/pages/build/edit.html?draft=00000000-0000-0000-0000-000000000000", ...["3d-printing", "arduino", "desk-setups", "home-labs", "pc-builds", "robotics"].map(c => `/pages/categories/${c}.html`), ...["privacy", "terms", "community-guidelines", "affiliate-disclosure"].map(c => `/pages/legal/${c}.html`)];
for (const [who, ctx] of [["visitor", await browser.newContext(phone ?? {})], ["ana", ana.ctx], ["mo", mo.ctx]]) {
    await step(`${who}: opens all ${pages.length} pages, wide and narrow`, async () => {
        const odd = [];
        for (const [width, height] of [[1280, 900], [360, 740]]) {
            const p = await ctx.newPage(); await p.setViewportSize({ width, height }); watch(p, `${who}/${width}`);
            for (const path of pages) {
                await p.goto(SITE + path).catch(e => note(who, path, `did not load: ${e.message.split("\n")[0]}`)); await p.waitForLoadState("networkidle").catch(() => {}); await p.waitForTimeout(250);
                const r = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth - innerWidth, text: (document.body.innerText.match(/\b(undefined|NaN|\[object Object\]|null)\b.{0,40}/) ?? [])[0], broken: [...document.images].filter(i => i.complete && i.src && !i.naturalWidth && i.offsetParent).map(i => i.src).slice(0, 3), loading: [...document.querySelectorAll('[class*="skeleton"]')].filter(e => e.offsetParent).length, h1: [...document.querySelectorAll("h1")].filter(h => h.offsetParent).length })).catch(e => ({ text: e.message.split("\n")[0] }));
                if (r.wide > 1) odd.push(`${width} ${path}: ${r.wide}px too wide`); if (r.text) odd.push(`${width} ${path}: shows "${r.text}"`); if (r.broken?.length) odd.push(`${width} ${path}: broken ${r.broken}`); if (r.loading) odd.push(`${width} ${path}: ${r.loading} placeholders still loading`);
            }
            await p.close();
        }
        return odd.length ? `ODD: ${[...new Set(odd)].join("; ")}` : "nothing odd";
    });
}
await finish(browser);
