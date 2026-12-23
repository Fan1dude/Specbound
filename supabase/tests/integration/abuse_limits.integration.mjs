// The limits of 0060 over real local HTTP: what the API and Storage answer, and
// that they hold when requests arrive together.
//
// Needs a DISPOSABLE local stack with every migration applied. It creates only
// synthetic users. It refuses any non-loopback URL.
//
//   node supabase/tests/integration/abuse_limits.integration.mjs \
//        <project dir> <database container>

import { execFileSync, spawnSync } from "node:child_process";

const [dir, container] = process.argv.slice(2);
const isWindows = process.platform === "win32";
const statusText = execFileSync(
    isWindows ? process.env.ComSpec : "npx",
    [...(isWindows ? ["/d", "/s", "/c", "npx.cmd"] : []), "supabase", "status", "-o", "json"],
    { cwd: dir, stdio: ["ignore", "pipe", "ignore"] }
).toString();
const { API_URL: API, ANON_KEY } = JSON.parse(statusText.slice(statusText.indexOf("{")));
if (new URL(API).hostname !== "127.0.0.1") throw new Error("Refusing to run against a non-loopback API.");

let failures = 0;
function check(name, ok, detail = "") {
    if (!ok) failures++;
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` :: ${detail}`}`);
}
function sql(query) {
    const run = spawnSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: query });
    if (run.status !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString().trim();
}
async function http(path, token, body, headers = {}, method = "POST") {
    const response = await fetch(API + path, {
        method,
        headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": Buffer.isBuffer(body) ? "image/jpeg" : "application/json", ...headers },
        body: Buffer.isBuffer(body) ? body : JSON.stringify(body)
    });
    const text = await response.text();
    return { status: response.status, ok: response.ok, json: JSON.parse(text), text };
}
async function newUser() {
    const { json } = await http("/auth/v1/signup", ANON_KEY, { email: `limits-${crypto.randomUUID()}@example.test`, password: "Synthetic-Test-1!", data: { agreed: { age_13: "2026-12-23", us_resident: "2026-12-23" } } });
    const { access_token: token, user: { id } } = json;
    const draft = (await http("/rest/v1/project_drafts", token, { user_id: id, title: "Synthetic", category: "workstation" }, { prefer: "return=representation" })).json[0].id;
    return {
        id,
        draft: changes => http(`/rest/v1/project_drafts?id=eq.${draft}`, token, changes, { prefer: "return=representation" }, "PATCH"),
        details: data => http("/auth/v1/user", token, { data }, {}, "PUT"),
        rpc: (name, args) => http(`/rest/v1/rpc/${name}`, token, args),
        add: (size, headers) => http(`/storage/v1/object/project-images/projects/${draft}/${crypto.randomUUID()}.jpg`, token, Buffer.alloc(size, 1), headers),
        avatar: size => http(`/storage/v1/object/project-images/avatars/${id}/500.jpg`, token, Buffer.alloc(size, 1), { "x-upsert": "true" })
    };
}
// Records of files that this person is supposed to have already.
const plant = (user, count, size) => sql(`set session_replication_role = replica;
    insert into storage.objects (bucket_id, name, owner_id, version, metadata)
    select 'project-images', 'projects/${crypto.randomUUID()}/' || n, '${user.id}', gen_random_uuid()::text, '{"size": ${size}}' from generate_series(1, ${count}) as n`);
const files = user => sql(`select count(*) from storage.objects where owner_id = '${user.id}'`);
const NO_ROOM = "You have no room for more pictures. Remove some from your drafts. A picture in a published version goes only when you delete that build too.";
const refused = answers => answers.filter(answer => !answer.ok);

// --- Number of files
const many = await newUser();
check("a picture can be uploaded, and replaced by a larger one", (await many.avatar(100)).ok && (await many.avatar(200)).ok && files(many) === "1");
plant(many, 1997, 10);
const together = await Promise.all(Array.from({ length: 6 }, () => many.add(100)));
check("of six uploads at the same time, the two that fit are kept", refused(together).length === 4 && files(many) === "2000", `${files(many)} files, ${together.map(a => a.text)}`);
check("and the others are told why", refused(together).every(a => a.status < 500 && a.json.message === NO_ROOM), refused(together)[0]?.text);
check("with no room left, a picture can still be replaced by a larger one", (await many.avatar(300)).ok && files(many) === "2000");

// --- Their size
const large = await newUser();
plant(large, 1, 199_999_000);
const first = await large.add(800), second = await large.add(800);
check("200 MB are the most", first.ok && !second.ok && second.json.message === NO_ROOM, `${first.text} ${second.text}`);
check("and somebody else has their own room", (await (await newUser()).add(800)).ok);

// --- The details of a file and of an account
const labelled = await newUser(), details = size => ({ "x-metadata": btoa(JSON.stringify({ note: "x".repeat(size) })) });
check("a file can have a note", (await labelled.add(10, details(100))).ok);
const long = await labelled.add(10, details(3000));
check("but not a long one, and is then not kept", long.status < 500 && long.json.message === "The details of this file are too long." && files(labelled) === "1", long.text);
check("nor can an account", (await labelled.details({ note: "x".repeat(100) })).ok && !(await labelled.details({ note: "x".repeat(10_000) })).ok);

// --- Rows
const tooLong = await labelled.draft({ description: "x".repeat(200_000) });
check("a draft that is too long gets \"too large\" and the reason", tooLong.status === 413 && tooLong.json.message === "This is too long to save. Please shorten it.", tooLong.text);
check("and can still be saved when it is shorter", (await labelled.draft({ description: "x".repeat(190_000) })).ok);
const build = crypto.randomUUID(), writer = await newUser();
sql(`insert into public.builds (id, user_id, title, slug, description, category, visibility) values ('${build}', '${many.id}', 'Synthetic', '${build}', 'd', 'workstation', 'public');
    insert into public.write_counts (user_id, kind, since, writes) values ('${writer.id}', 'comments', now(), 55)`);
const comments = await Promise.all(Array.from({ length: 10 }, (_, n) => writer.rpc("create_comment", { p_build_id: build, p_body: `Comment ${n}` })));
check("of ten comments at the same time, the five up to the limit are kept",
    refused(comments).length === 5 && sql(`select count(*) from public.comments where user_id = '${writer.id}'`) === "5", comments.map(c => c.status).join());
check("and the others get \"too many requests\" and the reason",
    refused(comments).every(c => c.status === 429 && c.json.message === "That was a lot in a short time. Please try again later."), refused(comments)[0]?.text);

console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exitCode = failures ? 1 : 0;
