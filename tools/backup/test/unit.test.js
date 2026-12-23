// Run with: node --test tools/backup/test/unit.test.js
// No network, Docker or Supabase. test/rehearsal.mjs covers the whole path.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pack, unpack } from "../lib/archive.js";
import { decrypt, encrypt, newCode, newKeys, readCode, signature, trustedKey } from "../lib/crypt.js";
import { differences, locate } from "../lib/database.js";
import { download, matches, upload } from "../lib/files.js";
import { prune, status } from "../lib/jobs.js";
import { expired, KEEP } from "../lib/retention.js";
import { checkPlace, inspect, KIT, list, lock, nameAt, remove, removePartial, save } from "../lib/store.js";
import { hide, mask, Problem, run, sha256 } from "../lib/util.js";

const DAY = 86_400_000;
const root = mkdtempSync(join(tmpdir(), "specbound-unit-"));
after(() => rmSync(root, { recursive: true, force: true }));
const folder = name => { const path = join(root, name); mkdirSync(path, { recursive: true }); return path; };
const { publicKey, privateKey } = generateKeyPairSync("ed25519");

// A backup as `run` leaves it, but with an archive that is not encrypted.
function add(place, time, { differences = 0, key = privateKey } = {}) {
    const id = nameAt(new Date(time)), archive = randomBytes(100);
    const manifest = Buffer.from(JSON.stringify({ id, differences, sha256: sha256(archive) }));
    save(place, id, { "backup.tar.gpg": archive, "manifest.json": manifest, "manifest.sig": signature(manifest, key) }, publicKey);
    return id;
}
function spoil(...path) {
    const file = join(...path), data = readFileSync(file);
    data[0] ^= 1;
    chmodSync(file, 0o600);
    writeFileSync(file, data);
}

test("an archive comes back exactly, whatever the sizes", () => {
    const entries = Object.fromEntries([0, 1, 511, 512, 513, 5000].map(size => [`files/${size}`, randomBytes(size)]));
    const back = unpack(pack(entries));
    assert.deepEqual(Object.keys(back), Object.keys(entries));
    for (const [name, data] of Object.entries(entries)) assert.ok(back[name].equals(data), name);
    assert.throws(() => pack({ ["x".repeat(100)]: Buffer.alloc(0) }), RangeError);
});

test("retention keeps what it promises, for more than a year of daily and of weekly backups", () => {
    for (const every of [1, 7]) {
        let kept = [];
        for (let day = 0; day < 430; day++) {
            const now = Date.UTC(2026, 0, 1, 3) + day * DAY;
            if (day % every === 0) kept.push({ id: nameAt(new Date(now)), time: now, good: true });
            const { ids, refused } = expired(kept, now);
            assert.equal(refused, undefined);
            assert.ok(ids.length <= KEEP.atOnce);
            kept = kept.filter(b => !ids.includes(b.id));
            const ages = kept.map(b => (now - b.time) / DAY).sort((a, b) => a - b), gap = limit => Math.max(0, ...ages.filter(age => age <= limit).map((age, i) => i ? age - ages[i - 1] : 0));
            assert.ok(ages.at(-1) <= KEEP.longest, `day ${day}: one is too old`);
            if (every === 1) assert.equal(ages.filter(age => age < KEEP.everyOne).length, Math.min(day + 1, KEEP.everyOne));
            assert.ok(gap(28) <= 14 && gap(90) <= 38, `day ${day}: a gap of ${gap(28)} or ${gap(90)} days`);
            if (day > 100) assert.ok(ages.at(-1) > 55, `day ${day}: the oldest is only ${ages.at(-1)} days old`);
        }
        assert.ok(kept.length <= 14 + 4 + 4, `${kept.length} kept`);
    }
});

test("retention refuses when something is wrong, and never picks a damaged backup", () => {
    const now = Date.UTC(2026, 5, 15), at = (days, more) => ({ id: `d${days}`, time: now - days * DAY, good: true, ...more });
    const old = [at(200), at(201), at(202), at(203), at(204)];
    assert.match(expired([], now).refused, /no good backup/);
    assert.match(expired([at(11), ...old], now).refused, /no good backup/);
    assert.match(expired([at(1, { good: false }), ...old], now).refused, /no good backup/);
    assert.match(expired([at(0), at(-1), ...old], now).refused, /future/);
    assert.deepEqual(expired([at(0), ...old], now), { ids: ["d204", "d203", "d202"], more: 1 }, "oldest first, three at once, and the newest two stay");
    assert.deepEqual(expired([at(9), at(300)], now).ids, [], "the second newest stays, however old it is");
    assert.deepEqual(expired([at(0), at(1), at(200, { good: false, problem: "it is damaged" }), at(15, { good: false }), at(13, { good: false })], now).ids, ["d15"]);
});

test("damage, a missing part, another signer and another name are all noticed", () => {
    const place = folder("damage"), now = Date.now();
    const [changed, badSignature, incomplete, fine] = [1, 2, 3, 4].map(days => add(place, now - days * DAY));
    spoil(place, changed, "backup.tar.gpg");
    spoil(place, badSignature, "manifest.sig");
    chmodSync(join(place, incomplete, "manifest.json"), 0o600);
    rmSync(join(place, incomplete, "manifest.json"));
    const found = Object.fromEntries(list(place, publicKey).backups.map(b => [b.id, b.problem ?? b.good]));
    assert.deepEqual(found, { [changed]: "it is damaged", [badSignature]: "its signature is wrong", [incomplete]: "it is incomplete", [fine]: true });
    const parts = Object.fromEntries(["backup.tar.gpg", "manifest.json", "manifest.sig"].map(part => [part, readFileSync(join(place, fine, part))]));
    assert.throws(() => save(place, nameAt(new Date(now)), parts, publicKey), /belongs under another name/);
    assert.throws(() => save(place, fine, parts, publicKey), /already exists/);
    assert.throws(() => add(place, now - 9 * DAY, { key: generateKeyPairSync("ed25519").privateKey }), /signature is wrong/);
    assert.equal(inspect(place, add(place, now - 5 * DAY, { differences: 2 }), publicKey).good, false, "a failed restore test does not count as good");
});

test("deleting takes the three files only, and cleans up what an interrupted run left", () => {
    const place = folder("delete"), id = add(place, Date.now());
    writeFileSync(join(place, id, "something else"), "x");
    assert.throws(() => remove(place, id));
    assert.deepEqual(readdirSync(join(place, id)), ["something else"]);
    mkdirSync(join(place, "20260101T000000Z.partial"));
    writeFileSync(join(place, "20260101T000000Z.partial", "backup.tar.gpg"), "half");
    mkdirSync(join(place, "mine.partial"));
    removePartial(place);
    assert.deepEqual(readdirSync(place).sort(), [id, "mine.partial"].sort());
    assert.deepEqual(list(folder("unknown"), publicKey), { backups: [], unknown: [] });
});

test("one run at a time, and an abandoned lock is taken over", () => {
    const place = folder("lock"), release = lock(place);
    assert.throws(() => lock(place), /not finished yet/);
    utimesSync(join(place, "lock"), new Date(), new Date(Date.now() - 4 * 3_600_000));
    lock(place)();
    writeFileSync(join(place, "lock"), String(spawnSync(process.execPath, ["-e", ""]).pid));
    lock(place)();
    assert.equal(existsSync(join(place, "lock")), false);
    assert.throws(release);
});

test("backups may not be kept inside a Git repository", () => {
    const place = folder("repo/deep/er");
    checkPlace(place);
    mkdirSync(join(root, "repo", ".git"));
    assert.throws(() => checkPlace(join(place, "not", "there", "yet")), /inside a Git repository/);
});

test("prune only lists unless told otherwise, and treats every folder by itself", async () => {
    const home = folder("home"), main = folder("home/backups"), copies = folder("copies"), now = Date.now(), said = [];
    writeFileSync(join(home, "signing-public-key.pem"), publicKey.export({ type: "spki", format: "pem" }));
    writeFileSync(join(home, "config.json"), JSON.stringify({ source: "a".repeat(20), copies: [copies, join(root, "not plugged in")] }));
    const say = line => said.push(line), left = place => readdirSync(place).length;
    for (const days of [0, 1, 100, 101]) add(main, now - days * DAY);
    for (const days of [30, 100, 101]) add(copies, now - days * DAY);
    await prune(home, say, false);
    assert.deepEqual([left(main), left(copies), said.filter(line => /would delete/.test(line)).length], [4, 3, 2]);
    assert.equal(await status(home, say), false);
    for (const expected of [/not plugged in is not there/, /no good backup from the last 8 days/, /past their time: /, /no restore drill/]) assert.ok(said.some(line => expected.test(line)), String(expected));
    await prune(home, say, true);
    assert.deepEqual([left(main), left(copies)], [2, 3], "nothing is deleted where the newest one is too old");
    writeFileSync(join(home, "config.json"), JSON.stringify({ source: "a".repeat(20), copies: [join(main, "inside")] }));
    await assert.rejects(status(home, say), /a folder of its own/);
});

test("the recovery code opens a backup, and nothing else does", { skip: spawnSync("gpg", ["--version"]).status !== 0 && !existsSync("C:/Program Files/Git/usr/bin/gpg.exe") && "GnuPG is not installed" }, async () => {
    const place = folder("keys"), code = newCode(), data = randomBytes(70_000);
    for (const [name, content] of Object.entries(await newKeys(code))) writeFileSync(join(place, name), content);
    const sealed = await encrypt(data, join(place, "public-key.asc")), open = given => decrypt(sealed, join(place, "private-key.asc"), given);
    assert.ok((await open(code)).equals(data));
    await assert.rejects(open(newCode()), Problem);
    assert.ok(KIT.every(name => name === "HOW TO RESTORE.txt" || existsSync(join(place, name))));
    assert.match(trustedKey(place, code).toString(), /BEGIN PUBLIC KEY/);
    assert.throws(() => trustedKey(place, newCode()), /does not belong/);
    writeFileSync(join(place, "signing-public-key.pem"), publicKey.export({ type: "spki", format: "pem" }));
    assert.throws(() => trustedKey(place, code), /does not belong/);
});

test("a recovery code may be typed loosely, but not wrongly", () => {
    const code = newCode();
    assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.equal(readCode(` ${code.toLowerCase().replaceAll("-", " ")} `), code);
    assert.equal(readCode("oOiI-lL00-0000-0000-0000-0000-0000-0000"), "0011-1100-0000-0000-0000-0000-0000-0000");
    for (const wrong of ["", code.slice(1), `${code}A`, code.replace(/.$/, "U"), code.replace(/^./, "é")]) assert.throws(() => readCode(wrong), Problem);
});

test("messages show no secret, and another program's words only where they are harmless", async () => {
    const secret = hide("a very secret value");
    assert.equal(mask(`x ${secret} sb_secret_abc.def eyJhbGciOi.x.y sbp_0123`), "x *** sb_secret_*** eyJ*** sbp_***");
    const fail = options => run("Step", process.execPath, ["-e", `console.error("personal data, ${secret}"); process.exit(3)`], options).catch(error => error.message);
    assert.equal(await fail(), "Step: failed (exit 3)");
    assert.equal(await fail({ explain: true }), "Step: failed (exit 3): personal data, ***");
    assert.equal(await run("Step", process.execPath, ["-e", "console.log('{\"error\":{\"message\":\"Sign in first\"}}'); process.exit(1)"], { explain: true }).catch(error => error.message), "Step: failed (exit 1): Sign in first");
    await assert.rejects(run("Step", "no-such-program-here", []), /Step: could not start/);
    await assert.rejects(run("Step", process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { timeout: 300 }), /took too long/);
});

test("differences name what is missing, extra or changed", () => {
    assert.deepEqual(differences({ same: "1", changed: "1", missing: "1" }, { same: "1", changed: "2", extra: "1" }), ["changed (different)", "extra (extra)", "missing (missing)"]);
    for (const wrong of [undefined, "", "short", `${"a".repeat(20)}/..`, "local:", "local:/no/such/folder"]) assert.throws(() => locate(wrong), Problem);
    assert.equal(locate("a".repeat(20)).url, `https://${"a".repeat(20)}.supabase.co`);
});

test("files: checked against the database's record, and keys are sent the way each kind needs", async t => {
    const data = Buffer.from("content"), etag = `"${createHash("md5").update(data).digest("hex")}"`, file = { bucket: "b", name: "a b/ü?#.jpg", size: 7, etag, type: "image/jpeg", cache: "max-age=5" };
    assert.ok(matches(file, data) && matches({ size: 7, etag: "\"abc-2\"" }, data) && matches({ size: null, etag: null }, data));
    assert.ok(!matches({ ...file, size: 8 }, data) && !matches(file, Buffer.from("Content")));
    const seen = [], server = createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        seen.push({ method: request.method, url: request.url, ...request.headers, body: Buffer.concat(chunks).toString() });
        const refusals = { gone: "{\"statusCode\":\"404\",\"error\":\"not_found\",\"code\":\"NoSuchKey\"}", odd: "{\"statusCode\":\"400\",\"error\":\"InvalidKey\",\"code\":\"InvalidKey\"}", bad: "{\"statusCode\":\"400\",\"error\":\"Unauthorized\"}" };
        const refusal = refusals[request.url.split("/").at(-1)];
        response.writeHead(refusal ? 400 : request.url.endsWith("down") ? 503 : 200).end(refusal ?? data);
    });
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}`, modern = { url, key: "sb_secret_x" };
    const [body, ...none] = await download(modern, [file, { bucket: "b", name: "gone" }, { bucket: "b", name: "odd" }]);
    assert.ok(body.equals(data));
    assert.deepEqual(none, [null, null]);
    assert.deepEqual([seen[0].url, seen[0].apikey, seen[0].authorization], ["/storage/v1/object/authenticated/b/a%20b/%C3%BC%3F%23.jpg", "sb_secret_x", undefined]);
    await assert.rejects(download(modern, [{ bucket: "b", name: "down" }]), /could not be read \(503\)/);
    await assert.rejects(download(modern, [{ bucket: "b", name: "bad" }]), /could not be read \(400\)/);
    seen.length = 0;
    await upload({ url, key: "eyJold" }, [file, file], [data, undefined]);
    assert.equal(seen.length, 1);
    assert.deepEqual(["method", "authorization", "apikey", "x-upsert", "content-type", "cache-control", "body"].map(name => seen[0][name]), ["POST", "Bearer eyJold", "eyJold", "true", "image/jpeg", "max-age=5", "content"]);
    await assert.rejects(upload(modern, [{ bucket: "b", name: "down" }], [data]), /could not be written \(503\)/);
});
