// End-to-end account-deletion security tests over real local HTTP: Auth,
// PostgREST, Storage and both Edge Functions. The SQL tests cannot show that
// Storage itself keeps another user's file, or that a trigger really stops
// an Auth or Storage API call; these do.
//
// Needs a DISPOSABLE local stack with every migration applied, functions
// served, and ACCOUNT_DELETION_RECOVERY_SECRET in supabase/functions/.env.
// It creates only synthetic users. It refuses any non-loopback URL.
//
//   node supabase/tests/integration/account_deletion.integration.mjs \
//        <project dir> <database container> [section,section...]

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [dir, container, only] = process.argv.slice(2);
const isWindows = process.platform === "win32";
const statusText = execFileSync(
    isWindows ? process.env.ComSpec : "npx",
    [...(isWindows ? ["/d", "/s", "/c", "npx.cmd"] : []), "supabase", "status", "-o", "json"],
    { cwd: dir, stdio: ["ignore", "pipe", "ignore"] }
).toString();
const env = JSON.parse(statusText.slice(statusText.indexOf("{")));
const API = env.API_URL;
if (new URL(API).hostname !== "127.0.0.1") throw new Error("Refusing to run against a non-loopback API.");
const RECOVERY_SECRET = readFileSync(`${dir}/supabase/functions/.env`, "utf8")
    .match(/^ACCOUNT_DELETION_RECOVERY_SECRET=(.+)$/m)[1].trim();

let failures = 0;
function check(name, ok, detail = "") {
    if (!ok) failures++;
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === "" ? "" : ` :: ${detail}`}`);
}

const psqlArgs = ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-f", "-"];
function sql(query) {
    const run = spawnSync("docker", psqlArgs, { input: query });
    if (run.status !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString().trim();
}
function sqlAsync(query) {
    return new Promise(resolve => {
        const child = spawn("docker", psqlArgs);
        let out = "", err = "";
        child.stdout.on("data", chunk => out += chunk);
        child.stderr.on("data", chunk => err += chunk);
        child.on("close", code => resolve({ ok: code === 0, out: out.trim(), err }));
        child.stdin.end(query);
    });
}

const FILE = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z", "base64");
const serviceHeaders = { apikey: env.SERVICE_ROLE_KEY, authorization: `Bearer ${env.SERVICE_ROLE_KEY}` };
const PASSWORD = "Synthetic-Test-1!";

async function http(method, path, headers, body) {
    const raw = Buffer.isBuffer(body);
    const response = await fetch(API + path, {
        method,
        headers: { ...headers, ...(body === undefined ? {} : { "content-type": raw ? "image/jpeg" : "application/json" }) },
        body: body === undefined || raw ? body : JSON.stringify(body)
    });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* a file */ }
    return { status: response.status, ok: response.ok, json, text };
}

async function newUser(label) {
    const email = `${label}-${crypto.randomUUID()}@example.test`;
    const { json, status } = await http("POST", "/auth/v1/signup", { apikey: env.ANON_KEY }, { email, password: PASSWORD, data: { agreed: { age_13: "2026-12-23", us_resident: "2026-12-23" } } });
    if (!json?.access_token) throw new Error(`signup failed: ${status}`);
    const headers = { apikey: env.ANON_KEY, authorization: `Bearer ${json.access_token}` };
    return {
        id: json.user.id, email, headers,
        rpc: (name, args = {}) => http("POST", `/rest/v1/rpc/${name}`, headers, args),
        insert: (table, row) => http("POST", `/rest/v1/${table}`, { ...headers, prefer: "return=representation" }, row),
        upload: (path, extra = {}) => http("POST", `/storage/v1/object/project-images/${path}`, { ...headers, ...extra }, FILE)
    };
}

async function newDraft(user, files = 1) {
    const draft = (await user.insert("project_drafts", {
        user_id: user.id, title: "Synthetic build", category: "workstation",
        description: "A synthetic description long enough to publish."
    })).json[0];
    draft.paths = [];
    for (let i = 0; i < files; i++) {
        const mediaId = crypto.randomUUID(), path = `projects/${draft.id}/${mediaId}.jpg`;
        const uploaded = await user.upload(path);
        if (!uploaded.ok) throw new Error(`upload failed: ${uploaded.text}`);
        await user.insert("project_media", { id: mediaId, draft_id: draft.id, storage_path: path });
        draft.paths.push(path);
        draft.cover ??= mediaId;
    }
    if (draft.cover) await setCover(user, draft.id, draft.cover);
    return draft;
}
const setCover = (user, draftId, mediaId) =>
    http("PATCH", `/rest/v1/project_drafts?id=eq.${draftId}`, user.headers, { cover_media_id: mediaId });
const publish = (user, draftId) => user.rpc("publish_draft", { p_draft_id: draftId });

async function uploadAvatar(user) {
    const paths = [500, 200, 64, 32].map(size => `avatars/${user.id}/${size}.jpg`);
    for (const path of paths) await user.upload(path, { "x-upsert": "true" });
    return paths;
}

const download = path => http("GET", `/storage/v1/object/project-images/${path}`, serviceHeaders);
const allExist = async paths => (await Promise.all(paths.map(download))).every(file => file.ok);
// Storage says so explicitly; any other error is not proof of absence.
const noneExist = async paths => (await Promise.all(paths.map(download)))
    .every(file => !file.ok && /not.?found/i.test(file.text));

const deleteAccount = user => http("POST", "/functions/v1/delete-account", user.headers, {});
const deleteAuthUser = id => http("DELETE", `/auth/v1/admin/users/${id}`, serviceHeaders, {});
async function prepareOnly(user) {
    const token = (await user.rpc("request_account_deletion_challenge")).json;
    return user.rpc("self_delete_account", { p_challenge_token: token });
}
async function recover() {
    return http("POST", "/functions/v1/account-deletion-recovery", { "x-recovery-secret": RECOVERY_SECRET }, {});
}
// Forged references, planted without triggers: rows like these may already
// exist, even once the API refuses to create them.
const plantMedia = (draftId, paths) => sql(`set session_replication_role = replica;
    insert into public.project_media (draft_id, storage_path)
    select '${draftId}', p from unnest(array['${paths.join("','")}']) p;`);
const makeDue = user => sql(`update public.account_deletion_jobs set next_attempt_at = now() where former_user_id = '${user.id}'`);
const job = user => {
    const row = sql(`select to_jsonb(j) from public.account_deletion_jobs j where former_user_id = '${user.id}'`);
    return row ? JSON.parse(row) : null;
};
const authExists = user => sql(`select count(*) from auth.users where id = '${user.id}'`) === "1";

let staff;
async function asStaff(name, args) {
    if (!staff) {
        staff = await newUser("staff");
        sql(`insert into public.profile_roles (user_id, role) values ('${staff.id}', 'staff')`);
    }
    return staff.rpc(name, args);
}
const hold = user => asStaff("place_legal_hold", { p_user_id: user.id, p_reason: "Synthetic test hold" });
const release = user => asStaff("release_legal_hold", { p_user_id: user.id });

const sections = {
    // The review's blocker, through both paths that hold the service role.
    async isolation() {
        for (const path of ["delete-account", "recovery"]) {
            const victim = await newUser("victim"), attacker = await newUser("attacker");
            const victimAvatar = await uploadAvatar(victim);
            const victimDraft = await newDraft(victim, 2);
            const victimFiles = [...victimAvatar, ...victimDraft.paths];
            const own = await newDraft(attacker), ownAvatar = await uploadAvatar(attacker);
            plantMedia(own.id, victimFiles);
            await publish(attacker, own.id);

            if (path === "delete-account") {
                const result = await deleteAccount(attacker);
                check(`isolation/${path}: attacker's own deletion succeeds`, result.json?.success === true, result.text);
            } else {
                await prepareOnly(attacker);
                if (job(attacker).next_attempt_at) makeDue(attacker);
                for (let run = 0; run < 3 && job(attacker).state !== "storage_cleaned"; run++) await recover();
            }
            check(`isolation/${path}: every victim file is still served by Storage`, await allExist(victimFiles));
            check(`isolation/${path}: attacker's own files are gone`, await noneExist([...own.paths, ...ownAvatar]));
            check(`isolation/${path}: job completes and counts the foreign paths`,
                job(attacker).state === "storage_cleaned" && job(attacker).foreign_path_count === victimFiles.length,
                JSON.stringify(job(attacker)));
            check(`isolation/${path}: victim's account and rows are untouched`,
                authExists(victim) && sql(`select count(*) from public.project_media where draft_id = '${victimDraft.id}'`) === "2");
        }
    },

    async ownership() {
        // A file another account references is kept until that is resolved.
        const owner = await newUser("owner"), other = await newUser("other");
        const draft = await newDraft(owner, 2), otherDraft = await newDraft(other);
        plantMedia(otherDraft.id, [draft.paths[0]]);
        const result = await deleteAccount(owner);
        check("shared file: the account itself is deleted", result.json?.success === true && !authExists(owner), result.text);
        check("shared file: kept, while the unshared one is removed",
            await allExist([draft.paths[0]]) && await noneExist([draft.paths[1]]));
        check("shared file: job stops for review",
            job(owner).state === "failed" && job(owner).last_error_code === "storage_review_required"
            && job(owner).review_paths.join() === draft.paths[0], JSON.stringify(job(owner)));
        const health = (await http("POST", "/rest/v1/rpc/account_deletion_health", serviceHeaders, {})).json[0];
        check("shared file: health asks for attention", health.needs_attention && health.review_required >= 1, JSON.stringify(health));

        sql(`delete from public.project_media where draft_id = '${otherDraft.id}' and storage_path = '${draft.paths[0]}'`);
        await http("POST", "/rest/v1/rpc/requeue_account_deletion_job", serviceHeaders, { p_job_id: job(owner).id });
        await recover();
        check("shared file: finishes once the reference is gone",
            job(owner).state === "storage_cleaned" && await noneExist(draft.paths), JSON.stringify(job(owner)));
        check("shared file: the other account's own file is untouched", await allExist(otherDraft.paths));

        // A file with no recorded owner is never assumed to be the user's,
        // even inside their own folder.
        const legacy = await newUser("legacy");
        const [ownerless, owned] = await uploadAvatar(legacy);
        sql(`update storage.objects set owner_id = null, owner = null where name = '${ownerless}'`);
        await deleteAccount(legacy);
        check("ownerless file: kept for review, owned ones removed",
            await allExist([ownerless]) && await noneExist([owned])
            && job(legacy).state === "failed" && job(legacy).review_paths.join() === ownerless, JSON.stringify(job(legacy)));
        await http("DELETE", "/storage/v1/object/project-images", serviceHeaders, { prefixes: [ownerless] });
        await http("POST", "/rest/v1/rpc/requeue_account_deletion_job", serviceHeaders, { p_job_id: job(legacy).id });
        await recover();
        check("ownerless file: job completes after an operator removes it", job(legacy).state === "storage_cleaned");

        // Files no row points at any more still belong to the account.
        const orphaned = await newUser("orphaned"), orphan = await newDraft(orphaned);
        sql(`delete from public.project_drafts where id = '${orphan.id}'`);
        await deleteAccount(orphaned);
        check("unreferenced file the account owns is removed too",
            await noneExist(orphan.paths) && job(orphaned).state === "storage_cleaned");
    },

    // Two places the account used to be left in (0057).
    async leftovers() {
        const user = await newUser("moderator"), other = await newUser("other"), draft = await newDraft(other);
        await publish(other, draft.id);
        const build = sql(`select id from public.builds where user_id = '${other.id}'`);
        await user.rpc("record_build_view", { p_build_id: build });
        sql(`insert into public.catalog_moderators (user_id) values ('${user.id}')`);
        await http("POST", "/rest/v1/component_submissions", other.headers,
            { technology_id: "synthetic", field_key: "synthetic", submitted_name: "Synthetic part", submitted_by: other.id });
        const submission = sql(`select id from public.component_submissions where submitted_by = '${other.id}'`);
        await user.rpc("reject_component_submission", { p_submission_id: submission });
        const traces = () => sql(`select (select count(*) from public.build_view_cooldowns where viewer_key = 'user:${user.id}')
            || ' ' || (select status || ' ' || (moderator_id is not null) from public.component_submissions where id = '${submission}')`);
        check("leftovers: the account has viewed a build and reviewed a submission", traces() === "1 rejected true", traces());
        const result = await deleteAccount(user);
        check("leftovers: a moderator's account can be deleted", result.json?.success === true && !authExists(user), result.text);
        check("leftovers: its view history is gone, and the review no longer names it", traces() === "0 rejected false", traces());
    },

    // What a stranger can do through the API must not hold up a deletion.
    async interference() {
        const user = await newUser("target"), stranger = await newUser("stranger");
        const files = await uploadAvatar(user), draft = await newDraft(user);
        await http("PATCH", `/rest/v1/profiles?id=eq.${stranger.id}`, stranger.headers, { avatar_path: files[0] });
        const strangersDraft = await newDraft(stranger), flooded = crypto.randomUUID();
        // Planted for speed; the API accepts the same rows until 0055.
        sql(`set session_replication_role = replica;
            insert into public.project_media (draft_id, storage_path)
            select '${strangersDraft.id}', case when g % 2 = 0 then '${files[1]}' else 'junk/' || g end from generate_series(1, 120000) g;
            insert into storage.objects (bucket_id, name, owner_id, version, metadata)
            select 'project-images', 'projects/${draft.id}/' || g || '.jpg', '${user.id}', gen_random_uuid()::text, '{}' from generate_series(1, 1500) g;
            insert into public.project_media (draft_id, storage_path)
            select '${draft.id}', 'projects/${draft.id}/' || g || '.jpg' from generate_series(1, 1500) g;
            insert into public.project_drafts (user_id, title, category) select '${stranger.id}', 'flood', 'workstation' from generate_series(1, 200000);
            insert into public.builds (id, user_id, title, slug, description, category) values ('${flooded}', '${user.id}', 'Flooded', '${flooded}', 'd', 'workstation');
            insert into public.comments (build_id, user_id, body) select '${flooded}', '${stranger.id}', 'x' from generate_series(1, 150000);
            insert into public.notifications (recipient_id, actor_id, type, build_id, comment_id) select '${user.id}', '${stranger.id}', 'comment', build_id, id from public.comments where build_id = '${flooded}';
            insert into public.build_view_cooldowns (build_id, viewer_key) select '${flooded}', 'anon:' || g from generate_series(1, 150000) g;`);
        const image = sql(`select id from public.project_media where draft_id = '${draft.id}' limit 1`);
        const forged = await http("POST", "/rest/v1/project_drafts", stranger.headers, { user_id: stranger.id, title: "x", category: "workstation", cover_media_id: image });
        check("interference: a stranger cannot use someone's image as a cover", !forged.ok, forged.text);
        const started = Date.now(), result = await deleteAccount(user);
        for (let run = 0; run < 3 && job(user).state === "auth_deleted"; run++) { makeDue(user); await recover(); }
        check(`interference: finishes despite 120,000 junk references, 200,000 drafts, 150,000 comments and views, and a forged avatar (${Date.now() - started} ms)`,
            result.json?.success === true && job(user).state === "storage_cleaned" && await noneExist([...files, ...draft.paths]),
            JSON.stringify({ ...job(user), storage_paths: job(user).storage_paths.length }));
        sql(`delete from public.project_drafts where user_id = '${stranger.id}'`);
    },

    async holds() {
        const before = await newUser("held-before");
        await hold(before);
        const refused = await deleteAccount(before);
        check("hold before deletion: refused generically, nothing prepared",
            refused.status === 500 && refused.json.error === "db_prep_failed" && job(before) === null, refused.text);

        const user = await newUser("held-after"), files = await uploadAvatar(user);
        await prepareOnly(user);
        makeDue(user);
        const placed = await hold(user);
        check("hold after preparation: accepted", placed.ok, placed.text);
        await recover();
        check("hold after preparation: recovery leaves the account alone", authExists(user) && job(user).state === "db_prepared");
        check("hold after preparation: no attempt is used up", job(user).recovery_attempts === 0);
        const direct = await deleteAuthUser(user.id);
        check("hold after preparation: even a direct Auth Admin deletion is refused", !direct.ok && authExists(user), direct.text);
        check("hold after preparation: that refusal does not say why", !/hold/i.test(direct.text), direct.text);

        await release(user);
        sql(`update public.account_deletion_jobs set claimed_at = clock_timestamp(), claimed_by = 'probe' where former_user_id = '${user.id}'`);
        check("released: Auth deletion is possible again", (await deleteAuthUser(user.id)).ok && !authExists(user));
        check("hold after Auth deletion: still accepted", (await hold(user)).ok);
        sql(`update public.account_deletion_jobs set claimed_at = null, claimed_by = null, state = 'auth_deleted', next_attempt_at = now() where former_user_id = '${user.id}'`);
        await recover();
        const removal = await http("DELETE", "/storage/v1/object/project-images", serviceHeaders, { prefixes: files });
        check("hold after Auth deletion: recovery and the service role both leave the files",
            await allExist(files) && job(user).state === "auth_deleted", removal.text);
        check("hold record outlives the account", sql(`select count(*) from public.legal_holds where user_id = '${user.id}'`) === "1");
        await release(user);
        await recover();
        check("released: cleanup finishes", await noneExist(files) && job(user).state === "storage_cleaned", JSON.stringify(job(user)));

        const nobody = await asStaff("place_legal_hold", { p_user_id: crypto.randomUUID(), p_reason: "Synthetic" });
        check("hold on an unknown account is refused", !nobody.ok);
    },

    // Whatever the interleaving, nothing may disappear once a hold commits.
    // The hold's own transaction reports what still exists: it owns the
    // account lock by then, so that reading cannot be out of date.
    async holdRace() {
        const rounds = 16, seen = {};
        let broken = 0;
        await asStaff("is_platform_staff", { p_user_id: crypto.randomUUID() });
        const counts = user => `select (select count(*) from auth.users where id = '${user.id}') || '/' ||
            (select count(*) from storage.objects where owner_id = '${user.id}')`;
        // The hold starts slowly, through Docker and psql, and on a busy
        // computer far more slowly. So it gets that measured time as a head
        // start, then more after losing a round and less after winning one
        // (below zero, recovery starts first): in smaller steps when the
        // winner changes and in larger ones when not, until both arrive at
        // about the same moment.
        const before = performance.now();
        await sqlAsync("select 1");
        const startUp = performance.now() - before;
        let headStart = startUp, step = startUp / 2, holdWon;
        const wait = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
        for (let round = 0; round < rounds; round++) {
            const user = await newUser("race");
            await uploadAvatar(user);
            await prepareOnly(user);
            makeDue(user);
            const [held] = await Promise.all([
                wait(-headStart).then(() => sqlAsync(`begin;
                    set local role authenticated;
                    set local request.jwt.claims = '{"sub":"${staff.id}","role":"authenticated"}';
                    select 'x' || public.place_legal_hold('${user.id}', 'Synthetic race');
                    reset role;
                    ${counts(user)};
                    commit;`)),
                wait(headStart).then(recover)
            ]);
            makeDue(user);
            await recover();
            const atHold = held.out.split("\n").pop(), final = sql(counts(user));
            seen[final] = (seen[final] ?? 0) + 1;
            const last = holdWon;
            holdWon = final.startsWith("1");
            if (last !== undefined) step = Math.max(startUp / 16, step * (holdWon === last ? 1.5 : 0.5));
            headStart += holdWon ? -step : step;
            if (!held.ok || atHold !== final) { broken++; console.log("     ", held.err, atHold, final); }
        }
        check(`hold race: nothing is deleted once a hold commits (${rounds} rounds, users/files left: ${JSON.stringify(seen)})`, broken === 0);
        const first = who => Object.keys(seen).some(left => left.startsWith(who));
        check("hold race: each side came first at least once", first("1") && first("0"), JSON.stringify(seen));
    },

    async pendingWrites() {
        const user = await newUser("pending"), draft = await newDraft(user);
        const bystander = await newUser("bystander"), theirs = await newDraft(bystander);
        const build = (await publish(bystander, theirs.id)).json;
        await prepareOnly(user);
        const attempts = {
            "create a draft": () => user.insert("project_drafts", { user_id: user.id, title: "x", category: "workstation" }),
            publish: () => publish(user, draft.id),
            comment: () => user.rpc("create_comment", { p_build_id: build.id, p_body: "Synthetic" }),
            like: () => user.rpc("set_build_like", { p_build_id: build.id, p_liked: true }),
            "upload a file": () => user.upload(`avatars/${user.id}/500.jpg`)
        };
        for (const [name, attempt] of Object.entries(attempts)) {
            const result = await attempt();
            check(`pending deletion: cannot ${name}`, !result.ok, `${result.status} ${result.text}`);
        }
        check("pending deletion: other users are unaffected", (await publish(bystander, theirs.id)).ok);
        makeDue(user);
        await recover();
        check("pending deletion: completes", job(user).state === "storage_cleaned" && !authExists(user), JSON.stringify(job(user)));
        // The access token stays valid until it expires; the account does not.
        const late = await user.upload(`avatars/${user.id}/500.jpg`);
        check("old access token cannot upload after deletion", !late.ok && await noneExist([`avatars/${user.id}/500.jpg`]), late.text);

        let leftovers = 0;
        for (let round = 0; round < 8; round++) {
            const racer = await newUser("racer"), raceDraft = await newDraft(racer);
            const token = (await racer.rpc("request_account_deletion_challenge")).json;
            const remove = () => racer.rpc("self_delete_account", { p_challenge_token: token });
            const [, , deletion] = await Promise.all([
                publish(racer, raceDraft.id), publish(racer, raceDraft.id), remove(), publish(racer, raceDraft.id)
            ]);
            // Publishing and deleting can block each other. Postgres then
            // cancels one. If it is the deletion, nothing may be gone, and
            // asking again must work.
            if (deletion.json?.code === "40P01") {
                check(`publish race ${round + 1}: a cancelled deletion removes nothing`, !job(racer)
                    && sql(`select count(*) from public.project_drafts where id = '${raceDraft.id}'`) === "1");
                await remove();
            }
            leftovers += Number(sql(`select (select count(*) from public.builds where user_id = '${racer.id}')
                + (select count(*) from public.build_revisions where user_id = '${racer.id}')`));
            check(`publish race ${round + 1}: prepared`, job(racer)?.state === "db_prepared");
        }
        check("publish race: nothing survives that would block Auth deletion", leftovers === 0, String(leftovers));
        sql("update public.account_deletion_jobs set next_attempt_at = now() where state = 'db_prepared'");
        await recover();
    },

    async queue() {
        const big = await newUser("big"), small = await newUser("small");
        const real = await uploadAvatar(big), smallFiles = await uploadAvatar(small);
        // Many files, created as rows only: enough to outlast several slices, and
        // more than one person can add since 0060.
        sql(`set session_replication_role = replica;
             insert into storage.objects (bucket_id, name, owner_id, version, metadata)
             select 'project-images', 'projects/${crypto.randomUUID()}/' || g || '.jpg', '${big.id}', gen_random_uuid()::text, '{}'
             from generate_series(1, 4000) g`);
        await prepareOnly(big);
        await prepareOnly(small);
        sql(`update public.account_deletion_jobs set next_attempt_at = now() - interval '2 hours' where former_user_id = '${big.id}'`);
        makeDue(small);
        const first = await recover();
        check("queue: a small job finishes in the same run as a large one queued ahead of it",
            job(small).state === "storage_cleaned" && await noneExist(smallFiles), first.text);
        let runs = 1;
        while (job(big).state === "auth_deleted" && runs < 6) { await recover(); runs++; }
        check(`queue: the large job finishes (${runs} run(s))`, job(big).state === "storage_cleaned" && await noneExist(real), JSON.stringify({ ...job(big), storage_paths: job(big).storage_paths.length }));
        check("queue: nothing it owned is left", sql(`select count(*) from storage.objects where owner_id = '${big.id}'`) === "0");

        // Two workers at once.
        const users = await Promise.all(Array.from({ length: 6 }, () => newUser("many")));
        for (const user of users) { await uploadAvatar(user); await prepareOnly(user); makeDue(user); }
        const runsAtOnce = await Promise.all([recover(), recover(), recover()]);
        const claimed = runsAtOnce.flatMap(run => run.json.results.map(result => result.jobId));
        check("queue: concurrent workers finish every job, each claimed once",
            users.every(user => job(user).state === "storage_cleaned") && new Set(claimed).size === claimed.length,
            JSON.stringify(runsAtOnce.map(run => run.json)));

        // The Auth user can vanish outside this flow; that is still success.
        const gone = await newUser("gone"), goneFiles = await uploadAvatar(gone);
        await prepareOnly(gone);
        await deleteAuthUser(gone.id);
        makeDue(gone);
        await recover();
        check("queue: an Auth user removed elsewhere is recognised from the database",
            job(gone).state === "storage_cleaned" && await noneExist(goneFiles));
    },

    async access() {
        const user = await newUser("access");
        const calls = {
            claim_account_deletion_job: { p_worker_id: "x" },
            begin_account_deletion_auth: { p_job_id: crypto.randomUUID(), p_worker_id: "x" },
            finish_account_deletion_auth: { p_job_id: crypto.randomUUID(), p_worker_id: "x" },
            next_account_deletion_storage_batch: { p_job_id: crypto.randomUUID(), p_worker_id: "x" },
            release_account_deletion_job: { p_job_id: crypto.randomUUID(), p_worker_id: "x" },
            requeue_account_deletion_job: { p_job_id: crypto.randomUUID() },
            account_deletion_health: {},
            account_deletion_work_due: {},
            capture_account_files: { p_user_id: user.id },
            clear_account_engagement: { p_user_id: user.id },
            delete_account_content: { p_user_id: user.id },
            has_active_legal_hold: { p_user_id: user.id }
        };
        const missing = Object.keys(calls).filter(name => sql(`select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = '${name}'`) !== "1");
        check("every function tested here exists", missing.length === 0, missing.join());
        const open = [];
        for (const [name, args] of Object.entries(calls)) {
            for (const headers of [user.headers, { apikey: env.ANON_KEY }]) {
                const { status } = await http("POST", `/rest/v1/rpc/${name}`, headers, args);
                if (![401, 403, 404].includes(status)) open.push(`${name}:${status}`);
            }
        }
        check("internal functions are closed to signed-in and anonymous callers", open.length === 0, open.join());
        for (const table of ["account_deletion_jobs", "account_deletion_challenges", "legal_holds"]) {
            const { json } = await http("GET", `/rest/v1/${table}?select=*`, user.headers);
            check(`${table} shows nothing to a signed-in user`, !Array.isArray(json) || json.length === 0);
        }
        const recoveryUrl = "/functions/v1/account-deletion-recovery";
        const statuses = [
            await http("POST", recoveryUrl, {}, {}),
            await http("POST", recoveryUrl, { "x-recovery-secret": "x".repeat(64) }, {}),
            await http("POST", recoveryUrl, user.headers, {}),
            await http("POST", "/functions/v1/delete-account", {}, {})
        ].map(result => result.status);
        check("Edge Functions reject missing, wrong and unrelated credentials", statuses.every(status => status === 401), statuses.join());
        const twice = await deleteAccount(user);
        check("a plain deletion still works", twice.json?.success === true && job(user).state === "storage_cleaned", twice.text);
        check("a deleted user cannot sign in",
            !(await http("POST", "/auth/v1/token?grant_type=password", { apikey: env.ANON_KEY }, { email: user.email, password: PASSWORD })).ok);
    }
};

for (const name of only ? only.split(",") : Object.keys(sections)) {
    try {
        await sections[name]();
    } catch (error) {
        check(`${name}: ran to the end`, false, error.stack);
    }
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exitCode = failures ? 1 : 0;
