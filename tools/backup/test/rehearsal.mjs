// The whole path on two DISPOSABLE local stacks, with made-up people: back up, damage, drill, restore, compare.
//
//   node test/rehearsal.mjs <source folder> <target folder>
//
// Source: a stack with every migration applied. Target: a stack of an empty folder after `supabase init`, never used.
// Takes a few minutes. Not part of CI, which has no Supabase stack.
import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync } from "node:zlib";
import { newCode, signature } from "../lib/crypt.js";
import { cli, jsonIn, testRestore } from "../lib/database.js";
import { unpack } from "../lib/archive.js";
import { decrypt } from "../lib/crypt.js";
import { drill, drillFolder, restore, run, setup, status } from "../lib/jobs.js";
import { DRILL } from "../lib/store.js";

const [source, target] = process.argv.slice(2);
const MARK = `MARK-${randomUUID()}`;
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` :: ${String(detail).slice(0, 600)}`}`); };
const refusal = async work => { try { return `accepted: ${await work()}`; } catch (error) { return error.message; } };

async function stack(folder) {
    const { API_URL: url, ANON_KEY: anon, SERVICE_ROLE_KEY: server, DB_URL } = jsonIn(await cli("Local stack", ["status", "--output-format", "json"], { cwd: folder }));
    const port = new URL(DB_URL).port, container = spawnSync("docker", ["ps", "--filter", `publish=${port}`, "--format", "{{.Names}}"]).stdout.toString().trim();
    const inside = (args, input, where = container) => { const r = spawnSync("docker", ["exec", "-i", where, ...args], { input, maxBuffer: 1e9 }); if (r.status) throw new Error(r.stderr.toString().slice(0, 500)); return r.stdout.toString().trim(); };
    const sql = (query, user = "postgres") => inside(["psql", "-U", user, "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-f", "-"], query);
    const api = (path, key = anon, init = {}) => fetch(url + path, { ...init, headers: { apikey: key === server ? server : anon, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init.headers } });
    const signIn = async ({ email, password }) => (await (await api("/auth/v1/token?grant_type=password", anon, { method: "POST", body: JSON.stringify({ email, password }) })).json()).access_token;
    const storage = (...args) => inside(args, undefined, container.replace("_db_", "_storage_"));
    return { folder, server, sql, api, signIn, storage, dump: () => inside(["pg_dump", "-U", "postgres", "-d", "postgres", "--schema-only", "--schema=public", "--schema=private", "--schema=supabase_migrations"]).replace(/^\\(un)?restrict .*$/gm, "").replace(/, pg_attver=\d+/g, "") };
}
const from = await stack(source), to = await stack(target);
if (from.sql("select max(version) from supabase_migrations.schema_migrations") === "" || to.sql("select count(*) from auth.users") !== "0") throw new Error("See the top of this file for what the two stacks must be.");

// --- Made-up people and awkward data
const WRONG = `"${"0".repeat(32)}"`; // The checksum of no file.
// Mends what the rehearsal damages at the source. One that was cut off can have left it so.
const mend = () => {
    from.storage("sh", "-c", `find /mnt/stub -name '*.lost' | while read -r file; do mv "$file" "\${file%.lost}"; done`);
    from.sql(`update storage.objects set metadata = metadata - 'eTag' where metadata->>'eTag' = '${WRONG}'; drop table if exists public.rehearsal; drop type if exists public.rehearsal_state`);
};
mend();
const image = (size = 900) => Buffer.concat([Buffer.from("ffd8ffe000104a46494600010100000100010000", "hex"), Buffer.from(MARK), randomBytes(size)]);
const text = s => `'${s.replaceAll("'", "''")}'`;
async function person(name) {
    const one = { name, email: `${name}-${randomUUID().slice(0, 8)}@example.test`, password: randomUUID(), files: {} };
    one.id = (await (await from.api("/auth/v1/admin/users", from.server, { method: "POST", body: JSON.stringify({ email: one.email, password: one.password, email_confirm: true, user_metadata: { agreed: { age_13: "2026-12-23", us_resident: "2026-12-23" } } }) })).json()).id;
    one.token = await from.signIn(one);
    from.sql(`insert into public.profiles (id, username) values ('${one.id}', '${name}_${one.id.slice(0, 8)}') on conflict (id) do nothing`);
    one.draft = from.sql(`insert into public.project_drafts (user_id, title, category) values ('${one.id}', 'Draft', 'gaming') returning id`);
    one.build = from.sql(`insert into public.builds (user_id, title, slug, category, visibility) values ('${one.id}', ${text(`${name}'s build`)}, 'b-${one.id.slice(0, 13)}', 'gaming', '${name === "bo" ? "private" : "public"}') returning id`);
    for (const path of [`avatars/${one.id}/500.jpg`, `projects/${one.draft}/${randomUUID()}.jpg`, `projects/${one.draft}/a (b), + & ' = @.jpg`]) await put(one.token, "project-images", path, one.files[path] = image(), "image/jpeg");
    return one;
}
async function put(key, bucket, path, body, type, more) {
    const r = await from.api(`/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`, key, { method: "POST", headers: { "Content-Type": type, "cache-control": "max-age=77", ...more }, body });
    if (!r.ok) throw new Error(`${path}: ${await r.text()}`);
}
async function putResumable(key, path, body, type) {
    const labels = Object.entries({ bucketName: "project-images", objectName: path, contentType: type }).map(([name, value]) => `${name} ${btoa(value)}`).join();
    const r = await from.api("/storage/v1/upload/resumable", key, { method: "POST", headers: { "Tus-Resumable": "1.0.0", "Upload-Length": body.length, "Upload-Metadata": labels, "Content-Type": "application/offset+octet-stream" }, body });
    if (r.status !== 201) throw new Error(`${path}: ${await r.text()}`);
}
const people = [await person("ana"), await person("bo"), await person("cy")], [ana, bo, cy] = people;
for (const line of ["\\.\n\\restrict x\nGRANT ALL ON SCHEMA public TO anon;", "$$ $x$ '; drop table public.builds; --", "tab\tcr\r\nend \\N \\\\", "🚀 日本語 עברית \u202e\u200b", MARK]) from.sql(`insert into public.comments (user_id, build_id, body) values ('${cy.id}', '${ana.build}', ${text(line)})`);
const bucket = `b${randomUUID().slice(0, 8)}`;
await from.api("/storage/v1/bucket", from.server, { method: "POST", body: JSON.stringify({ id: bucket, name: bucket, public: false }) });
await put(from.server, bucket, "deep/er/empty.txt", Buffer.alloc(0), "text/plain");
// Whoever uploads a file chooses its labels. This one would unpack to a million times its size.
await put(ana.token, "project-images", `projects/${ana.draft}/packed.jpg`, brotliCompressSync(Buffer.alloc(50_000_000)), "image/jpeg", { "Content-Encoding": "br" });
await putResumable(ana.token, `projects/${ana.draft}//two slashes.jpg`, image(), "image/jpeg");
// Files that are labelled as a form. When a restore sends them, Storage refuses the first and keeps only the inside of the second.
const FORM = "multipart/form-data; boundary=x", form = (type, content) => `--x\r\nContent-Disposition: form-data; name="file"; filename="a"\r\nContent-Type: ${type}\r\n\r\n${content}\r\n--x--\r\n`;
const odd = ["refused", "changed"].map(name => `projects/${ana.draft}/${name}.jpg`);
await put(ana.token, "project-images", odd[0], form("multipart/form-data", MARK), FORM);
await putResumable(ana.token, odd[1], form("image/jpeg", MARK), FORM);
// The migrations create this bucket public; production's was made private by hand.
from.sql("update storage.buckets set public = false where id = 'project-images'");
// Limits that are newer than a file, a legal hold and a pending deletion: each can stop a file from coming back.
from.sql(`update storage.buckets set file_size_limit = 5000, allowed_mime_types = '{image/jpeg}' where id = '${bucket}';
    insert into public.legal_holds (user_id, reason) values ('${bo.id}', 'rehearsal'); insert into public.account_deletion_jobs (former_user_id, state) values ('${cy.id}', 'db_prepared')`);

// Settings that no backup holds: a restore has to name them.
from.sql("drop event trigger if exists rehearsal; create or replace function private.rehearsal() returns event_trigger language plpgsql as 'begin end'; create event trigger rehearsal on ddl_command_end when tag in ('CREATE RULE') execute function private.rehearsal(); alter role authenticated set statement_timeout = '7s'");
from.sql("drop policy if exists rehearsal on realtime.messages; create policy rehearsal on realtime.messages for select to authenticated using (false); alter publication supabase_realtime set table public.builds", "supabase_admin");

// --- Back up
const work = mkdtempSync(join(tmpdir(), "specbound-rehearsal-")), home = join(work, "home"), copies = join(work, "copies"), said = [];
const say = line => said.push(line), last = () => said.splice(0).join(" | ");
const code = newCode();
await setup(home, `local:${source}`, code);
check("setup never replaces keys", /already has keys/.test(await refusal(() => setup(home, `local:${source}`, code))));
const configure = more => writeFileSync(join(home, "config.json"), JSON.stringify({ source: `local:${source}`, copies: [copies], ...more }));
configure();
check("without its second folder, the backup is still made, but the run fails", await run(home, say) === false && /the second copies in .* are not complete: the folder is not there/.test(last()));
mkdirSync(copies);
const lost = Object.keys(ana.files)[1], [lostId, version] = from.sql(`select id, version from storage.objects where name = ${text(lost)}`).split("|"), at = `/mnt/stub/stub/project-images/${lost}/${version}`;
from.storage("mv", at, `${at}.lost`);
// A row with a value that Postgres can no longer write out, as if part of the disk were damaged.
from.sql("create type public.rehearsal_state as enum ('fine'); create table public.rehearsal (state public.rehearsal_state); insert into public.rehearsal values ('fine')");
from.sql("delete from pg_enum where enumtypid = 'public.rehearsal_state'::regtype", "supabase_admin");
const flawed = await run(home, say), told = last(), [, flawedId] = readdirSync(copies).filter(name => /^\d/.test(name)).sort(), DAMAGED = "1 difference: rows public.rehearsal (unreadable, 22P03) |";
check("one lost file and one damaged table are named, and everything else is still backed up twice", flawed === false && told.includes(`the restore test found ${DAMAGED}`)
    && told.includes(`1 file could not be read as the database describes. By id in storage.objects, with Storage's answer: ${lostId} (500)`) && !/second copies/.test(told) && !!flawedId, told);
mend();
const seen = await status(home, say) === false && last(), drilled = await drill(drillFolder(home), code, say) === false && last();
check("status and drill say so too", seen && seen.includes(`${flawedId}: made with problems: 1 difference, 1 unreadable file`) && drilled && drilled.includes(`PROBLEM: ${DAMAGED}`) && /1 file missing or different/.test(drilled), `${seen} / ${drilled}`);
for (const folder of [join(home, "backups"), copies]) rmSync(join(folder, flawedId), { recursive: true });

const containers = () => spawnSync("docker", ["ps", "-aq", "--filter", "label=specbound-backup"]).stdout.toString().trim(), wait = ms => new Promise(done => setTimeout(done, ms));
const killed = spawn(process.execPath, [fileURLToPath(new URL("../backup.js", import.meta.url)), "run", "--home", home], { stdio: "ignore" });
for (let i = 0; i < 100 && !containers(); i++) await wait(300);
const started = containers();
await wait(1000);
killed.kill("SIGKILL");
for (let i = 0; i < 30 && containers(); i++) await wait(500);
check("a run that is killed leaves no container with a login or data behind", started && !containers(), `${started} / ${containers()}`);
const next = await run(home, say), heard = last();
check("the next run is complete, and says that the one before was cut off", next === false && /the run before this one was cut off/.test(heard) && / saved, /.test(heard) && heard.split("PROBLEM").length === 2, heard);
const ids = readdirSync(join(home, "backups")).filter(name => /^\d/.test(name)).sort(), id = ids.at(-1);
check("both folders hold the same backups, and what is needed to open them", [copies, join(home, "backups")].every(folder => readdirSync(folder).sort().join() === [...ids, "HOW TO RESTORE.txt", "private-key.asc", "signing-public-key.mac", "signing-public-key.pem"].sort().join()) && ids.length === 2, readdirSync(copies));
const everything = readdirSync(work, { recursive: true }).filter(name => /\.\w+$/.test(name)).map(name => readFileSync(join(work, name)));
check("nothing readable, and no recovery code, in any file", !everything.some(data => data.includes(MARK) || data.includes("example.test") || data.includes(code) || data.includes(code.replaceAll("-", ""))));
check("no container is left", containers() === "");

// --- Damage and tricks
const spoiled = (name, change) => { const folder = join(work, name); cpSync(copies, folder, { recursive: true }); for (const file of readdirSync(join(folder, id))) chmodSync(join(folder, id, file), 0o600); change(folder, join(folder, id)); return refusal(() => drill(folder, code, () => {})); };
const flip = file => { const data = readFileSync(file); data[data.length >> 1] ^= 1; writeFileSync(file, data); };
check("one changed byte is noticed", /damaged/.test(await spoiled("flipped", (_, backup) => flip(join(backup, "backup.tar.gpg")))));
check("a changed manifest is noticed", /signature is wrong/.test(await spoiled("manifest", (_, backup) => writeFileSync(join(backup, "manifest.json"), readFileSync(join(backup, "manifest.json"), "utf8").replace("\"files\"", "\"filez\"")))));
check("an old backup under a new name is noticed", /another name/.test(await spoiled("renamed", (folder, backup) => { rmSync(backup, { recursive: true }); renameSync(join(folder, ids[0]), backup); })));
check("someone else's backup with someone else's key is noticed", /does not belong/.test(await spoiled("forged", (folder, backup) => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(join(backup, "manifest.sig"), signature(readFileSync(join(backup, "manifest.json")), privateKey));
    writeFileSync(join(folder, "signing-public-key.pem"), publicKey.export({ type: "spki", format: "pem" }));
})));
check("a wrong recovery code is refused", /does not belong/.test(await refusal(() => drill(copies, newCode(), say))));
const broken = join(home, "backups", ids[0], "backup.tar.gpg"), original = readFileSync(broken); chmodSync(broken, 0o600); flip(broken);
check("status notices a damaged backup", await status(home, say) === false && /it is damaged/.test(last())); writeFileSync(broken, original);

// --- Drill
const bystander = join(work, "bystander");
writeFileSync(bystander, "not for the drill");
linkSync(bystander, join(copies, DRILL)); // As a prepared drive could have it.
check("the drill passes, with either folder", drillFolder(home) === realpathSync(copies) && await drill(copies, code, say) === true && await drill(join(home, "backups"), code, say) === true, last()); last();
check("and then status finds nothing wrong", await status(home, say) === true, last()); last();
check("writing the drill's date changes no other file", readFileSync(bystander, "utf8") === "not for the drill");
const entries = unpack(await decrypt(readFileSync(join(copies, id, "backup.tar.gpg")), join(copies, "private-key.asc"), code));
const altered = async (file, find, replacement) => { const before = entries[file].toString(), after = before.replace(find, replacement); if (after === before) throw new Error(`${file}: nothing matched ${find}`); return (await testRestore({ ...entries, [file]: Buffer.from(after) })).join(", "); };
const noticed = await Promise.all([
    altered("data.sql", new RegExp(`^.*${bo.build}.*\n`, "m"), ""),
    altered("schema.sql", /^ALTER TABLE "public"."builds" ENABLE ROW LEVEL SECURITY;$/m, ""),
    altered("schema.sql", /^REVOKE ALL ON FUNCTION .*$/m, ""),
    altered("managed.sql", /^CREATE TRIGGER "account_deletion_guard".*$/m, "")
]);
check("the restore test notices a lost row, open table, opened function and lost guard", /^rows public\.builds \(different\)$/.test(noticed[0]) && /relation public\.builds/.test(noticed[1]) && /^grant function/.test(noticed[2]) && /^trigger .*account_deletion_guard \(missing\)$/.test(noticed[3]), JSON.stringify(noticed));

// --- Restore into the empty project. The backup is one in which a file is not what the database said.
const mine = `where name = ${text(Object.keys(ana.files)[2])}`, [differentId, tag] = from.sql(`select id, metadata->>'eTag' from storage.objects ${mine}`).split("|");
const setTag = value => from.sql(`update storage.objects set metadata = jsonb_set(metadata, '{eTag}', to_jsonb(${text(value)}::text)) ${mine}`);
setTag(WRONG);
check("a file that is not what the database says is named", await run(home, say) === false && last().includes(`${differentId} (different)`));
setTag(tag);
const newest = readdirSync(copies).filter(name => /^\d/.test(name)).sort().at(-1);
check("it refuses to restore into the project the backup came from", /came from/.test(await refusal(() => restore(join(copies, newest), `local:${source}`, code, say))));
const restored = await restore(join(copies, newest), `local:${target}`, code, say), report = last(), named = /PROBLEM: \d+ files not taken by Storage\. By id, with its answer: (.*?) \|/.exec(report)?.[1].split(", ").sort() ?? [];
const [refusedId, changedId] = odd.map(name => from.sql(`select id from storage.objects where name = ${text(name)}`)), FORMS = "metadata->>'mimetype' like 'multipart/form-data%'";
check("files that Storage does not take back as they were are named, and the restore finishes", restored === false && named.includes(`${refusedId} (400)`) && named.includes(`${changedId} (kept differently)`)
    && named.map(one => one.slice(0, 36)).join() === from.sql(`select id from storage.objects where ${FORMS} order by id::text collate "C"`).replaceAll("\n", ","), report);
check("so is the one that was wrong in the backup, and nothing else is wrong", report.split("PROBLEM").length === 4 && report.includes("PROBLEM: 1 difference: rows storage.objects (different) |")
    && report.includes(`PROBLEM: 1 file missing or different in the backup already. By id in storage.objects: ${differentId} |`), report);
check("and says what is left to do", ["scheduled jobs: ", "Vault secrets: ", "roles: ", "event trigger rehearsal (missing)", "published table supabase_realtime public.builds (missing)", "policy realtime.messages rehearsal (missing)", "setting of role authenticated statement_timeout (different)"].every(what => report.includes(what)), report);
check("it refuses a project that is not empty", /not an empty project/.test(await refusal(() => restore(join(copies, id), `local:${target}`, code, say))));

// --- The same questions asked in other ways, without the tool's own comparison
check("pg_dump describes both databases the same way", from.dump().replaceAll(/ALTER TABLE ONLY \S+ ALTER COLUMN \S+ SET \(pg_attver=\d+\);\n/g, "") === to.dump().replaceAll(/ALTER TABLE ONLY \S+ ALTER COLUMN \S+ SET \(pg_attver=\d+\);\n/g, ""));
const tokens = await Promise.all(people.map(to.signIn));
check("everyone can sign in with their old password", tokens.every(token => typeof token === "string"), tokens.map(token => typeof token));
const read = async (key, path, where = "project-images") => { const r = await to.api(`/storage/v1/object/authenticated/${where}/${path.split("/").map(encodeURIComponent).join("/")}`, key); return r.ok ? createHash("sha256").update(Buffer.from(await r.arrayBuffer())).digest("hex") : null; };
const same = await Promise.all(people.flatMap((one, i) => Object.entries(one.files).map(async ([path, data]) => await read(tokens[i], path) === createHash("sha256").update(data).digest("hex"))));
check("and reads their own files, byte for byte", same.length === 9 && same.every(Boolean), same);
const records = `select id, bucket_id, name, metadata->>'size', metadata->>'eTag', metadata->>'mimetype', metadata->>'contentEncoding' from storage.objects where id not in (${from.sql(`select string_agg(quote_literal(id), ',') from storage.objects where ${FORMS}`)}) order by id`;
check("Storage itself gives every other file the same size, checksum and labels", from.sql(records) === to.sql(records) && /two slashes/.test(to.sql(records)) && /packed\.jpg.*\|br$/m.test(to.sql(records)));
check("but not another person's draft files", (await Promise.all(Object.keys(bo.files).filter(path => path.startsWith("projects/")).map(path => read(tokens[0], path)))).every(hash => hash === null));
const visible = async key => (await (await to.api("/rest/v1/builds?select=id", key)).json()).map(b => b.id);
const [asAnyone, asBo] = await Promise.all([visible(), visible(tokens[1])]);
check("a private build is still private", asAnyone.includes(ana.build) && !asAnyone.includes(bo.build) && asBo.includes(bo.build));
const held = await to.api(`/storage/v1/object/project-images/avatars/${bo.id}/500.jpg`, tokens[1], { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: image() });
const limits = to.sql(`select file_size_limit, allowed_mime_types from storage.buckets where id = '${bucket}'`);
check("the bucket's limits and the pending deletion's guard are back", limits === "5000|{image/jpeg}" && !(await to.api(`/storage/v1/object/project-images/avatars/${cy.id}/500.jpg`, tokens[2], { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: image() })).ok, `${limits} ${held.status}`);
const opened = to.sql("begin; create table public.zz_new (a int); create function public.zz_new() returns int language sql as 'select 1'; select has_table_privilege('anon', 'public.zz_new', 'select'), has_function_privilege('anon', 'public.zz_new()', 'execute'); rollback");
check("new tables and functions get the same access as at the source", opened === from.sql("begin; create table public.zz_new (a int); create function public.zz_new() returns int language sql as 'select 1'; select has_table_privilege('anon', 'public.zz_new', 'select'), has_function_privilege('anon', 'public.zz_new()', 'execute'); rollback"), opened);

rmSync(work, { recursive: true, force: true });
check("no temporary folder is left", !existsSync(work) && !readdirSync(tmpdir()).some(name => name.startsWith("sb-")));
console.log(failed ? `${failed} FAILED` : "ALL PASSED");
process.exitCode = failed ? 1 : 0;
