// Run with: node --test tools/backup/test/unit.test.js
// No network, Docker or Supabase. test/rehearsal.mjs covers the whole path.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import fs, { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { brotliCompressSync } from "node:zlib";
import { pack, unpack } from "../lib/archive.js";
import { decrypt, encrypt, newCode, newKeys, readCode, signature, trustedKey } from "../lib/crypt.js";
import { checkLists, clockIsOff, differences, locate } from "../lib/database.js";
import { download, matches, upload } from "../lib/files.js";
import { confirm, copyTo, drillFolder, gather, openBackup, prune, status } from "../lib/jobs.js";
import { expired, KEEP } from "../lib/retention.js";
import { checkPlace, clearCutOff, DRILL, inspect, KIT, list, lock, nameAt, remove, removePartial, save } from "../lib/store.js";
import { HERE, hide, mask, Problem, run, SAID, sha256, supervise } from "../lib/util.js";

const DAY = 86_400_000;
const root = realpathSync(mkdtempSync(join(tmpdir(), "specbound-unit-")));
after(() => rmSync(root, { recursive: true, force: true }));
const folder = name => { const path = join(root, name); mkdirSync(path, { recursive: true }); return path; };
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const noGpg = !process.env.CI && spawnSync("gpg", ["--version"]).status !== 0 && !existsSync("C:/Program Files/Git/usr/bin/gpg.exe") && "GnuPG is not installed";

// A backup as `run` leaves it, but with an archive that is not encrypted.
function add(place, time, { differences = 0, unreadable = 0, key = privateKey, archive = randomBytes(100) } = {}) {
    const id = nameAt(new Date(time));
    const manifest = Buffer.from(JSON.stringify({ id, differences, unreadable, sha256: sha256(archive) }));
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

test("nothing gets older than 90 days or goes before day 80, with weekly runs up to three days late and some extra ones", () => {
    for (let round = 0; round < 300; round++) {
        let kept = [], oldest = 0;
        for (let week = 0; week < 70; week++) {
            const now = Date.UTC(2026, 0, 1 + round) + (week * 7 + Math.random() * 3) * DAY;
            oldest = Math.max(oldest, ...kept.map(b => (now - b.time) / DAY)); // Right before anything is deleted.
            for (let extra = Math.random() < 0.2 ? 9 : 0; extra >= 0; extra--) kept.push({ id: nameAt(new Date(now - extra * 60_000)), time: now - extra * 60_000, good: Math.random() < 0.9 || !extra });
            const { ids, refused } = expired(kept, now), gone = kept.filter(b => ids.includes(b.id));
            assert.equal(refused, undefined);
            assert.ok(ids.length <= KEEP.atOnce && gone.every(b => now - b.time > 80 * DAY));
            kept = kept.filter(b => !gone.includes(b));
        }
        assert.ok(oldest <= 90, `${oldest} days`);
    }
});

test("retention refuses when something is wrong, and never picks a damaged backup", () => {
    const now = Date.UTC(2026, 5, 15), at = (days, more) => ({ id: `d${days}`, time: now - days * DAY, good: true, ...more });
    const old = Array.from({ length: 12 }, (_, i) => at(200 + i));
    assert.match(expired([], now).refused, /no good backup/);
    assert.match(expired([at(11), ...old], now).refused, /no good backup/);
    assert.match(expired([at(1, { good: false }), ...old], now).refused, /no good backup/);
    assert.match(expired([at(0), at(-1), ...old], now).refused, /future/);
    assert.deepEqual(expired([at(0), ...old], now), { ids: old.slice(2).reverse().map(b => b.id), more: 1 }, "oldest first, ten at once, and the newest two stay");
    assert.deepEqual(expired([at(9), at(300)], now).ids, [], "the second newest stays, however old it is");
    assert.deepEqual(expired([at(0), at(1), at(200, { good: false, problem: "it is damaged" }), at(81, { good: false }), at(79, { good: false }), at(79.5)], now).ids, ["d81"]);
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
    assert.equal(inspect(place, add(place, now - 6 * DAY, { unreadable: 1 }), publicKey).good, false, "nor does one that lacks a file");
});

test("what is opened is what was checked, even if the file changes in between", { skip: noGpg }, async t => {
    const place = folder("swapped"), code = newCode();
    for (const [name, content] of Object.entries(await newKeys(code))) writeFileSync(join(place, name), content);
    const [real, forged] = await Promise.all(["real", "forged"].map(text => encrypt(pack({ "files.jsonl": Buffer.from(`${JSON.stringify({ text })}\n`) }), join(place, "public-key.asc"))));
    const manifest = id => Buffer.from(JSON.stringify({ id, differences: 0, unreadable: 0, sha256: sha256(real) })), id = nameAt(new Date());
    save(place, id, { "backup.tar.gpg": real, "manifest.json": manifest(id), "manifest.sig": signature(manifest(id), readFileSync(join(place, "signing-key.pem"))) }, readFileSync(join(place, "signing-public-key.pem")));
    const read = fs.readFileSync;
    let reads = 0;
    t.mock.method(fs, "readFileSync", (...args) => String(args[0]).endsWith("backup.tar.gpg") && ++reads > 1 ? forged : read(...args));
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    syncBuiltinESMExports();
    assert.deepEqual((await openBackup(place, id, code)).files, [{ text: "real" }]);
    assert.equal(reads, 1);
});

test("only real dates and real folders count as backups, and no link is followed", () => {
    const main = folder("links/main"), other = folder("links/other"), id = add(main, Date.now()), link = `${nameAt(new Date(0))}.partial`;
    mkdirSync(join(other, "20269999T999999Z"));
    mkdirSync(join(other, "20260231T000000Z"));
    symlinkSync(join(main, id), join(other, id), "junction");
    assert.deepEqual(list(other, publicKey), { backups: [], unknown: ["20260231T000000Z", "20269999T999999Z", id].sort() });
    assert.throws(() => remove(other, id), /is a link/);
    symlinkSync(join(main, id), join(other, "20260101T000000Z.partial"), "junction");
    symlinkSync(join(main, id), join(other, link), "junction");
    assert.throws(() => removePartial(other), /is a link/);
    assert.ok(list(other, publicKey).unknown.includes("20260101T000000Z.partial"), "status names it");
    assert.equal(inspect(main, id, publicKey).good, true, "the backup that the links lead to is untouched");
});

test("a second folder gets every new backup, or the run says that it did not", async () => {
    const home = folder("two"), main = folder("two/backups"), other = folder("two-copies"), now = Date.now(), said = [];
    for (const name of KIT) writeFileSync(join(home, name), name === "signing-public-key.pem" ? publicKey.export({ type: "spki", format: "pem" }) : name);
    writeFileSync(join(home, "config.json"), JSON.stringify({ source: "a".repeat(20), copies: [other] }));
    const copy = newest => copyTo(home, main, other, publicKey, newest), backups = () => list(other, publicKey).backups.filter(b => !b.problem).map(b => b.id);
    const first = add(main, now - 14 * DAY), lacksFile = add(main, now - 7 * DAY, { unreadable: 1 });
    for (const odd of ["20990101T000000Z", "20269999T999999Z"]) mkdirSync(join(other, odd));
    copy(lacksFile);
    assert.deepEqual(backups(), [first, lacksFile], "later or impossible dates do not matter, and one that lacks a file is copied too");
    spoil(other, lacksFile, "backup.tar.gpg");
    const next = add(main, now - DAY);
    copy(next);
    assert.deepEqual(backups(), [first, next], "a damaged copy does not stop the next one");
    remove(other, first);
    copy(next);
    assert.deepEqual(backups(), [first, next], "an older copy that got lost comes back");
    const full = folder("two-full"), { writeFileSync: write } = fs;
    let parts = 0;
    fs.writeFileSync = (path, ...rest) => { if (/\.partial/.test(path) && ++parts > 3) throw Object.assign(new Error(), { code: "ENOSPC" }); return write(path, ...rest); };
    syncBuiltinESMExports();
    try {
        assert.throws(() => copyTo(home, main, full, publicKey, next), { code: "ENOSPC" });
    } finally {
        fs.writeFileSync = write;
        syncBuiltinESMExports();
    }
    assert.deepEqual(list(full, publicKey).backups.map(b => b.id), [next], "with room for only one, that is the newest");
    const last = add(main, now);
    mkdirSync(join(other, last));
    assert.throws(() => copy(last), /did not arrive/);

    const keys = async () => { said.length = 0; await status(home, line => said.push(line)); return said.find(line => line.includes(other) && line.includes("not the same")); };
    for (const name of KIT) writeFileSync(join(main, name), readFileSync(join(home, name)));
    assert.equal(await keys(), undefined);
    rmSync(join(other, "private-key.asc"));
    spoil(other, "signing-public-key.mac");
    assert.match(await keys(), /: private-key\.asc, signing-public-key\.mac$/, "status compares the key files");
    assert.throws(() => copy(next), /signing-public-key\.mac is damaged/);
    assert.ok(existsSync(join(other, "private-key.asc")), "a missing one is put back");
    await assert.rejects(openBackup(folder("two/empty"), next, newCode()), /^Error: Not in .*private-key\.asc/);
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

test("one run at a time, and one that was cut off does not stop the next, but is noticed", () => {
    const place = folder("lock"), release = lock(place), [held] = readdirSync(place);
    assert.throws(() => lock(place), /not finished yet/);
    assert.equal(clearCutOff(place), false, "one that goes on was not cut off");
    assert.deepEqual(readdirSync(place), [held], "the one that was refused leaves nothing");
    release();
    const next = () => { lock(place)(); return clearCutOff(place); };
    const leave = { gone: `lock-${spawnSync(process.execPath, ["-e", ""]).pid}-gone`, old: `lock-${process.pid}-old` };
    assert.equal(next(), false);
    writeFileSync(join(place, leave.gone), "");
    assert.deepEqual([next(), next()], [true, false], "once");
    writeFileSync(join(place, leave.old), "");
    utimesSync(join(place, leave.old), new Date(), new Date(Date.now() - 4 * 3_600_000));
    assert.deepEqual([next(), next()], [true, false], "also if another program has its number by now");
    assert.deepEqual(readdirSync(place), []);
});

test("two runs never hold the lock together, however close they start", async () => {
    const place = folder("race"), program = join(root, "race.mjs");
    writeFileSync(program, `
        import { rmdirSync, mkdirSync, writeFileSync } from "node:fs";
        import { lock } from ${JSON.stringify(new URL("../lib/store.js", import.meta.url).href)};
        const [place, inside] = process.argv.slice(2);
        let held = 0;
        for (const end = Date.now() + 45_000; held < 20 && Date.now() < end; ) { // Until each had its turns, however slow the computer is.
            if (Math.random() < 0.2) try { writeFileSync(place + "/lock-999999-" + Math.random(), ""); } catch {} // One that was left behind.
            let release;
            try { release = lock(place); } catch (error) { if (error.message !== "Another run is not finished yet.") throw error; continue; }
            mkdirSync(inside); // Fails if another one is inside.
            for (const wait = Date.now() + 2; Date.now() < wait; );
            rmdirSync(inside);
            release();
            held++;
        }
        console.log(held);`);
    const counts = await Promise.all(Array.from({ length: 5 }, () => run("Race", process.execPath, [program, place, join(root, "inside")], { explain: true })));
    assert.deepEqual(counts.map(Number), [20, 20, 20, 20, 20]);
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
    assert.equal(await prune(home, say, false), false, "a folder that is away or refused is a failure");
    assert.deepEqual([left(main), left(copies), said.filter(line => /would delete/.test(line)).length], [4, 3, 2]);
    assert.equal(await status(home, say), false);
    for (const expected of [/not plugged in is not there/, /no good backup from the last 8 days/, /past their time: /, /no restore drill/]) assert.ok(said.some(line => expected.test(line)), String(expected));
    writeFileSync(join(copies, DRILL), new Date().toISOString());
    said.length = 0;
    assert.equal(await status(home, say), false);
    assert.ok(!said.some(line => /drill|also contains/.test(line)), "a drill counts wherever it was, even on another computer");
    writeFileSync(join(copies, DRILL), new Date(now + 3 * DAY).toISOString());
    await status(home, say);
    assert.ok(said.some(line => /no restore drill/.test(line)), "but not one from the future");
    rmSync(join(copies, DRILL));
    assert.equal(await prune(home, say, true), false);
    assert.deepEqual([left(main), left(copies)], [2, 3], "nothing is deleted where the newest one is too old");
    assert.equal(drillFolder(home), copies);
    assert.throws(() => drillFolder(folder("not set up")), /say where the backups are/);
    const configure = text => writeFileSync(join(home, "config.json"), text);
    configure("{ \"copies\": [] }");
    writeFileSync(join(home, "lock-999999-left"), "");
    said.length = 0;
    assert.deepEqual([await prune(home, say, true), /cut off/.test(said[0]), await prune(home, say, true)], [false, true, true], "what cut off the run before is said once");
    symlinkSync(main, join(root, "the same place"), "junction");
    for (const same of [join(main, "inside"), join(root, "the same place")]) {
        configure(JSON.stringify({ copies: [same] }));
        await assert.rejects(status(home, say), /a folder of its own/);
    }
    for (const text of ["{ \"copies\": [\"D:\\Specbound\"] }", "{ \"copies\": [\"D:\\backups\"] }", "{ \"copies\": [\"backups\"] }", "{ \"copies\": \"D:/x\" }"]) {
        configure(text);
        await assert.rejects(status(home, say), /backslash in it must be doubled/, text);
    }
});

test("a copy in the cloud counts only once a download of it is the same as here", async () => {
    const home = folder("cloud"), main = folder("cloud/backups"), synced = folder("cloud drive"), now = Date.now(), said = [];
    const say = line => said.push(line), configure = more => writeFileSync(join(home, "config.json"), JSON.stringify({ copies: [synced], ...more }));
    writeFileSync(join(home, "signing-public-key.pem"), publicKey.export({ type: "spki", format: "pem" }));
    for (const name of KIT) for (const place of [home, main]) if (!existsSync(join(place, name))) writeFileSync(join(place, name), name === "signing-public-key.pem" ? readFileSync(join(home, name)) : name);
    const unproven = async () => { said.length = 0; assert.equal(await status(home, say), false); return said.find(line => /has arrived in the cloud/.test(line)); };
    const refused = (from, expected) => { said.length = 0; assert.equal(confirm(home, from, say), false); assert.match(said[0], expected); };
    let round = 0;
    const back = () => { const place = join(root, `download ${++round}`); cpSync(synced, place, { recursive: true }); return place; };
    const send = (time, more) => { const id = add(main, time, more); copyTo(home, main, synced, publicKey, id); return id; };

    configure({});
    assert.throws(() => confirm(home, synced, say), /names no "cloud" folder/);
    configure({ cloud: "D:/elsewhere" });
    await assert.rejects(status(home, say), /"cloud" must be one of/);
    configure({ cloud: synced });
    assert.throws(() => confirm(home, folder("nothing here"), say), /no good backup/);

    const old = send(now - 5 * 60_000), before = back(), id = send(now - 60_000);
    assert.match(await unproven(), new RegExp(id), "a complete folder on this computer proves nothing");
    for (const here of [synced, main, home, join(synced, id)]) assert.throws(() => confirm(home, here, say), /on this computer/);
    assert.throws(() => confirm(home, join(root, "never downloaded"), say), /is not there/);
    refused(before, /it is incomplete/);

    const damaged = back();
    spoil(damaged, id, "backup.tar.gpg");
    refused(damaged, /it is damaged/);
    const keyless = back();
    spoil(keyless, "private-key.asc");
    refused(keyless, /not the same as here: private-key\.asc/);
    const other = back();
    remove(other, id);
    add(other, now - 60_000);
    refused(other, /another backup of the same name/);
    assert.ok(await unproven(), "none of those counts");

    said.length = 0;
    assert.equal(confirm(home, back(), say), true);
    assert.ok(said[0].includes(id) && said[0].includes(sha256(readFileSync(join(main, id, "backup.tar.gpg")))));
    assert.equal(await unproven(), undefined);
    remove(synced, id);
    assert.equal(await status(home, say), false);
    assert.ok(said.some(line => line.includes(`${id} has no good copy in it`)), "a copy that was deleted in the cloud later is missed");
    copyTo(home, main, synced, publicKey, id);
    writeFileSync(join(home, "confirmed.json"), JSON.stringify({ id, sha256: sha256("other") }));
    assert.ok(await unproven());
    confirm(home, back(), say);
    const next = add(main, now);
    await unproven();
    assert.ok(said.some(line => line.includes(`${next} has no good copy in it`)), "one that was never copied is missed");
    copyTo(home, main, synced, publicKey, next);
    assert.match(await unproven(), new RegExp(next), "each backup needs its own proof");
    assert.ok(existsSync(join(synced, old)));
});

test("the guide believes only a download from Google that is the same as what was sent", { skip: process.platform !== "win32" ? "only Windows has it" : noGpg, timeout: 180_000 }, async () => {
    const google = "[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://drive.usercontent.google.com/download?id=x\r\n";
    const mark = (file, name, text) => writeFileSync(`${file}:${name}`, text);
    // Does what Google Drive and a person with a browser would do.
    const practise = async (name, { origins, damage = false, more = false, old = false, wait = 60 }) => {
        const drive = folder(`${name}/drive`), downloads = folder(`${name}/downloads`), data = folder(`${name}/data`);
        if (old) mark(join(downloads, "old.zip"), "Zone.Identifier", google);
        let shown = "";
        const guide = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "guide.ps1"), "-Practice", "-NoBrowser", "-Drive", drive, "-Downloads", downloads, "-Wait", String(wait)], { env: { ...process.env, LOCALAPPDATA: data }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        for (const stream of [guide.stdout, guide.stderr]) stream.on("data", chunk => { shown += chunk; });
        const ended = new Promise(done => guide.on("close", done));
        const until = async expected => {
            for (let i = 0; i < 1200 && guide.exitCode === null && !expected.test(shown); i++) await new Promise(done => setTimeout(done, 50));
            assert.match(shown, expected);
        };
        await until(/Uploading/);
        const [made] = readdirSync(drive), sent = join(drive, made);
        assert.ok(!/has arrived/.test(shown));
        mark(sent, "user.drive.id", "f".repeat(33));
        for (const file of readdirSync(sent, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))) {
            chmodSync(file, 0o600);
            mark(file, "user.drive.id", "i".repeat(33));
            mark(file, "user.drive.md5", createHash("md5").update(readFileSync(file)).digest("hex"));
        }
        await until(/This window waits/);
        assert.match(shown, /everything has arrived[^]*folders\/f{33}/);
        const copy = folder(`${name}/browser`);
        cpSync(sent, join(copy, made), { recursive: true });
        if (more) writeFileSync(join(folder(`${name}/browser/Family photos`), "holiday.jpg"), "x");
        if (damage) spoil(copy, made, readdirSync(join(copy, made)).find(entry => /Z$/.test(entry)), "backup.tar.gpg");
        for (const [index, origin] of origins.entries()) {
            const zip = join(root, name, `${index}.zip`);
            assert.equal(spawnSync("C:/Windows/System32/tar.exe", ["-a", "-cf", zip, "-C", copy, ...readdirSync(copy)]).status, 0);
            if (origin) mark(zip, "Zone.Identifier", origin);
            fs.renameSync(zip, join(downloads, `${index}.zip`));
        }
        const code = await ended;
        assert.deepEqual([readdirSync(drive), readdirSync(data + "/Specbound").filter(entry => entry !== "practice-passed.txt")], [[], []], "nothing made up is left");
        return { code, shown, passed: existsSync(join(data, "Specbound", "practice-passed.txt")), left: readdirSync(downloads) };
    };
    const [good, damaged, foreign, mixed] = await Promise.all([
        practise("guide good", { origins: [google] }),
        practise("guide damaged", { origins: [google], damage: true }),
        practise("guide foreign", { origins: ["", google.replace("google.com", "google.com.example.org")], old: true, wait: 10 }),
        practise("guide mixed", { origins: [google], more: true })
    ]);
    assert.deepEqual([good.code, good.passed, good.left], [0, true, []], good.shown);
    assert.match(good.shown, /came back from the cloud unchanged[^]*PASSED/);
    assert.deepEqual([damaged.code, damaged.passed, damaged.left], [1, false, ["0.zip"]], damaged.shown);
    assert.match(damaged.shown, /it is damaged/);
    assert.deepEqual([foreign.code, foreign.passed, foreign.left], [1, false, ["0.zip", "1.zip", "old.zip"]], foreign.shown);
    assert.match(foreign.shown, /No zip file from Google has come/);
    assert.deepEqual([mixed.code, mixed.passed, mixed.left], [1, false, ["0.zip"]], mixed.shown);
    assert.match(mixed.shown, /holds something else too[^]*still there: .*0\.zip/);
});

test("the guide says what is wrong with Google Drive or the settings, and never calls keys unused that were used", { skip: process.platform !== "win32" && "only Windows has it", timeout: 180_000 }, async () => {
    // A repository of its own, so that it counts as the reviewed version whatever is being changed here.
    const tool = folder("messages/tool"), project = "b".repeat(20);
    copyFileSync(join(HERE, "guide.ps1"), join(tool, "guide.ps1"));
    const git = (...words) => { const { status, stdout, stderr } = spawnSync("git", ["-C", tool, "-c", "user.name=test", "-c", "user.email=test@example.test", "-c", "core.autocrlf=false", ...words], { encoding: "utf8" }); assert.equal(status, 0, stderr); return stdout.trim(); };
    git("init", "-q"); git("add", "."); git("commit", "-qm", "test");
    const commit = git("rev-parse", "HEAD");
    const ask = (name, { drive = true, files = {}, words = [] }) => new Promise(done => {
        const data = folder(`messages/${name}/data`), home = folder(`messages/${name}/data/Specbound/backup`), place = join(root, "messages", name, "drive");
        if (drive) mkdirSync(place);
        for (const [file, text] of Object.entries(files)) { mkdirSync(join(home, file, ".."), { recursive: true }); writeFileSync(join(home, file), typeof text === "function" ? text(place) : text); }
        const before = readdirSync(home, { recursive: true }).sort();
        let shown = "";
        const guide = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(tool, "guide.ps1"), "-Commit", commit, "-Project", project, "-NoBrowser", "-Drive", place, ...words], { env: { ...process.env, LOCALAPPDATA: data }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        for (const stream of [guide.stdout, guide.stderr]) stream.on("data", chunk => { shown += chunk; });
        guide.on("close", code => done({ code, shown: shown.replace(/\s+/g, " "), same: JSON.stringify(before) === JSON.stringify(readdirSync(home, { recursive: true }).sort()), sent: drive ? readdirSync(place) : [] }));
    });
    const config = place => JSON.stringify({ source: project, copies: [join(place, "Specbound backups")], cloud: join(place, "Specbound backups") });
    const other = join(root, "messages", "usb disk"), keys = { "public-key.asc": "x" };
    const cases = {
        off: [{ drive: false, files: { ...keys, "config.json": config } }, /Google Drive is not running, or not signed in\. Start it/, /Plug it in|take it out|Do that first/],
        "other account": [{ files: { ...keys, "config.json": config } }, /signed in with the account that you chose/, /Plug it in|take it out/],
        unplugged: [{ files: { ...keys, "config.json": JSON.stringify({ source: project, copies: [other] }) } }, /usb disk is not there\. Plug it in/, /signed in with/],
        "cut off": [{ files: keys }, /keys were never used\. Rename the folder/, /Do not rename/],
        "lost, with a log": [{ files: { ...keys, "log.txt": "x" } }, /config\.json is missing.*Do not rename.*make no new keys/, /never used|Rename the folder/],
        "lost, with a backup": [{ files: { ...keys, "backups/20260101T000000Z/manifest.json": "x" } }, /config\.json is missing.*Do not rename/, /never used|Rename the folder/],
        "lost, only looked": [{ files: { ...keys, "log.txt": "x" }, words: ["-CheckOnly"] }, /Keys: there, but config\.json is missing.*Only looked/, /not made yet/],
        new: [{}, /Keys: not made yet.*Do the practice with made-up data first/, /config\.json is missing/]
    };
    const results = await Promise.all(Object.entries(cases).map(async ([name, [given, says, never]]) => [name, says, never, await ask(name, given)]));
    for (const [name, says, never, { code, shown, same, sent }] of results) {
        assert.match(shown, says, name);
        assert.doesNotMatch(shown, never, name);
        assert.deepEqual([code, same, sent], [name.endsWith("only looked") ? 0 : 1, true, []], `${name}: it changed something, or ended wrongly. ${shown}`);
    }
});

test("the recovery code opens a backup, and nothing else does", { skip: noGpg }, async () => {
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

test("keys and backups work where a folder has an umlaut in its name", { skip: noGpg }, async () => {
    const place = folder("Jürgen"), code = newCode(), data = randomBytes(1000);
    const names = ["TEMP", "TMP", "TMPDIR"], before = names.map(name => process.env[name]);
    for (const name of names) process.env[name] = place; // GnuPG's own folder is made in there.
    try {
        for (const [name, content] of Object.entries(await newKeys(code))) writeFileSync(join(place, name), content);
        const sealed = await encrypt(data, join(place, "public-key.asc"));
        assert.ok((await decrypt(sealed, join(place, "private-key.asc"), code)).equals(data));
    } finally {
        names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
    }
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
    const printed = explain => run("Step", process.execPath, ["-e", "console.log('{\"error\":{\"message\":\"Sign in first\"}}'); process.exit(1)"], { explain }).catch(error => error.message);
    assert.deepEqual([await printed("json"), await printed(true)], ["Step: failed (exit 1): Sign in first", "Step: failed (exit 1)"], "what a program prints can be the data itself");
    await assert.rejects(run("Step", "no-such-program-here", []), /Step: could not start/);
    await assert.rejects(run("Step", process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { timeout: 300 }), /took too long/);
});

test("a scheduled run that dies without a word is noticed, and so is one that never ends", () => {
    const after = code => supervise(["-e", `console.log("one\\ntwo"); ${code}`], 5000);
    assert.deepEqual(after(""), { lines: ["one", "two"], fine: true, cut: "" });
    assert.deepEqual(after(`process.exitCode = ${SAID}`), { lines: ["one", "two"], fine: false, cut: "" });
    for (const [code, cut] of [["process.exitCode = 1", /^exit 1$/], ["process.abort()", /^(exit \d+|SIGABRT)$/], ["setInterval(() => {}, 1000)", /^ETIMEDOUT$/]]) {
        const { fine, cut: how } = after(code);
        assert.equal(fine, false);
        assert.match(how, cut);
    }
    assert.equal(supervise(["-e", "console.log('x\\n'.repeat(1e6))"], 20_000).lines.length, 1e6, "nor does it end because it says a lot");
    const { status, stdout } = spawnSync(process.execPath, [join(HERE, "backup.js"), "status", "--home", folder("nothing here")], { encoding: "utf8" });
    assert.match(stdout, /^Nothing is set up/);
    assert.equal(status, SAID, "a run that has said what is wrong ends in a way of its own");
});

test("a window opens at once if the run before was cut off, and later ones show the problems first", { skip: process.platform !== "win32" && "only Windows has it" }, () => {
    const home = folder("window"), main = folder("window/backups"), copies = folder("window-copies"), stand = folder("window-stand-in"), now = Date.now();
    writeFileSync(join(home, "signing-public-key.pem"), publicKey.export({ type: "spki", format: "pem" }));
    writeFileSync(join(home, "config.json"), JSON.stringify({ source: "a".repeat(20), copies: [copies] }));
    for (let i = 0; i < 25; i++) add(copies, now - (i && 100 + i) * DAY);
    // Stands in for the program that opens the window, and writes down what that would say.
    copyFileSync(process.execPath, join(stand, "cmd.exe"));
    writeFileSync(join(stand, "note.cjs"), "if (/cmd\\.exe$/i.test(process.execPath)) { require('node:fs').appendFileSync(process.env.SHOWN, JSON.stringify(process.env.TEXT) + '\\n'); process.exit(); }");
    const windows = (home, left = "lock-999999-left") => {
        writeFileSync(join(home, left), "");
        const shown = join(stand, "shown"), env = { ...process.env, SHOWN: shown, PATH: `${stand};${process.env.PATH}`, NODE_OPTIONS: `--require "${join(stand, "note.cjs").replaceAll("\\", "/")}"` };
        writeFileSync(shown, "");
        const { status } = spawnSync(process.execPath, [join(HERE, "backup.js"), "prune", "--yes", "--window", "--home", home], { env });
        return { status, texts: readFileSync(shown, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line).split("\n\n").slice(1, -1)) };
    };
    const refused = windows(home), CUT = "PROBLEM: the run before this one was cut off, so a backup may be missing";
    assert.deepEqual([refused.status, refused.texts.length, refused.texts[0]], [SAID, 2, [CUT]], "before this run does anything, because it could be cut off too");
    assert.match(refused.texts[1].slice(0, 3).join(), /cut off.*,PROBLEM: .*nothing deleted, because .*,[^,]* more will be due next time$/, "a list of what was deleted hides nothing");
    assert.equal(refused.texts[1].length, 8);
    add(main, now);
    assert.deepEqual(windows(home), { status: 0, texts: [[CUT]] }, "and none later, if this run is fine");
    const other = folder("window-other");
    assert.match(windows(other, "lock-screen.txt").texts.join(), /^Nothing is set up/);
    assert.deepEqual(readdirSync(other), ["lock-screen.txt"], "a wrong --home changes nothing there");
});

test("a list that arrives cut short is noticed", () => {
    const files = { "files.jsonl": Buffer.from("{\"a\":1}\n{\"a\":2}\n"), "buckets.json": Buffer.from("[]\n"), "again.json": Buffer.from("{}\n") };
    checkLists(files, 2);
    checkLists({ ...files, "files.jsonl": Buffer.alloc(0) }, 0);
    for (const count of [0, 1, 3, NaN]) assert.throws(() => checkLists(files, count), /files\.jsonl: part of it is missing/);
    for (const [name, data] of Object.entries(files)) for (const left of [0, data.length - 1]) assert.throws(() => checkLists({ ...files, [name]: data.subarray(0, left) }, 2), Problem, name);
});

test("a dump that takes long does not make the clock look wrong", () => {
    const start = Date.now(), end = start + 1_800_000;
    assert.deepEqual([start - 660_000, start - 540_000, start + 1000, end + 540_000, end + 660_000].map(server => clockIsOff(server, start, end)), [true, false, false, false, true]);
});

test("a program that lies in the current folder is not started", { skip: process.platform !== "win32" && "only Windows looks there" }, async () => {
    const before = process.cwd(), place = folder("planted"), { NoDefaultCurrentDirectoryInExePath: setting } = process.env;
    copyFileSync("C:/Windows/System32/hostname.exe", join(place, "docker-of-someone-else.exe"));
    delete process.env.NoDefaultCurrentDirectoryInExePath; // Where it is set, Windows never looks there.
    process.chdir(place);
    try {
        await assert.rejects(run("Step", "docker-of-someone-else", []), /could not start \(ENOENT\)/);
    } finally {
        process.chdir(before);
        if (setting) process.env.NoDefaultCurrentDirectoryInExePath = setting;
    }
});

test("differences name what is missing, extra or changed", () => {
    assert.deepEqual(differences({ same: "1", changed: "1", missing: "1" }, { same: "1", changed: "2", extra: "1" }), ["changed (different)", "extra (extra)", "missing (missing)"]);
    assert.deepEqual(differences({ rows: "unreadable, XX001" }, { rows: "unreadable, XX001" }), ["rows (unreadable, XX001)"], "what could not be read is never the same");
    assert.equal(locate("a".repeat(20)).url, `https://${"a".repeat(20)}.supabase.co`);
    const before = process.cwd(), stack = folder("stack");
    mkdirSync(join(stack, "supabase"));
    process.chdir(stack); // As in the repository itself, which has such a folder too.
    try {
        for (const wrong of [undefined, "", "short", `${"a".repeat(20)}/..`, "local:", "local:.", "local:../stack", "local:/no/such/folder"]) assert.throws(() => locate(wrong), Problem, String(wrong));
        assert.equal(locate(`local:${stack}`).cwd, stack);
    } finally {
        process.chdir(before);
    }
});

// Stands in for Storage. Returns how to reach it and the requests that it got.
async function storage(t, answer) {
    const seen = [], server = createServer(async (request, response) => {
        const chunks = [], { method, url, headers } = request;
        for await (const chunk of request) chunks.push(chunk);
        seen.push({ method, url, ...headers, body: Buffer.concat(chunks).toString() });
        answer({ request, response, name: url.split("/").at(-1), asked: seen.filter(r => r.method === method && r.url === url).length });
    });
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return { seen, url: `http://127.0.0.1:${server.address().port}`, key: "sb_secret_x" };
}

test("files: checked against the database's record, and keys are sent the way each kind needs", async t => {
    const data = Buffer.from("content"), etag = `"${createHash("md5").update(data).digest("hex")}"`, file = { bucket: "b", name: "a b/ü?#.jpg", size: 7, etag, type: "image/jpeg", cache: "max-age=5" };
    assert.ok(matches(file, data) && matches({ size: 7, etag: "\"abc-2\"" }, data) && matches({ size: null, etag: null }, data));
    assert.ok(!matches({ ...file, size: 8 }, data) && !matches(file, Buffer.from("Content")));
    const modern = await storage(t, ({ request, response, name, asked }) => {
        if (name === "dead" || (name === "cut" && asked === 1)) return request.socket.destroy();
        response.writeHead(name === "gone" ? 400 : name === "lost" || (name === "busy" && asked < 3) ? 500 : 200).end(data);
    }), { seen, url } = modern;
    const named = name => ({ bucket: "b", name }), [dead, ...answers] = await download(modern, [named("dead"), file, ...["gone", "lost", "busy", "cut"].map(named)]);
    assert.deepEqual(answers, [{ status: 200, data }, { status: 400, data: null }, { status: 500, data: null }, { status: 200, data }, { status: 200, data }], "one lost file does not stop the others");
    assert.ok(dead.data === null && /^[A-Z_]+$/.test(dead.status), `nor does one that never answers: ${dead.status}`);
    const one = seen.find(r => r.url === "/storage/v1/object/authenticated/b/a%20b%2F%C3%BC%3F%23.jpg");
    assert.deepEqual([one.apikey, one.authorization], ["sb_secret_x", undefined]);
    seen.length = 0;
    await upload({ url, key: "eyJold" }, [file, file], [data, undefined]);
    assert.deepEqual(seen.map(r => r.method), ["POST", "GET"], "what was uploaded is read again");
    assert.deepEqual(["method", "authorization", "apikey", "x-upsert", "content-type", "cache-control", "body"].map(name => seen[0][name]), ["POST", "Bearer eyJold", "eyJold", "true", "image/jpeg", "max-age=5", "content"]);
    const taken = await upload(modern, ["gone", "busy", "dead", "cut", "lost"].map(named).concat({ ...file, type: "no header 🚀" }), Array(6).fill(data));
    assert.deepEqual(taken.map(answer => answer.status), [400, 200, "ECONNRESET", 200, 500, "ERR_INVALID_CHAR"], "one that Storage refuses does not stop the others here either");
});

test("files: no label, name, size or delay stops a backup or changes a file unnoticed", async t => {
    const packed = brotliCompressSync(Buffer.alloc(5_000_000));
    let sent = 0;
    const access = await storage(t, ({ response, name }) => {
        if (name === "silent") return;
        if (name === "packed") return response.writeHead(200, { "content-encoding": "br" }).end(packed);
        if (name !== "endless") return response.end("short");
        const more = () => { while (!response.destroyed && response.write(Buffer.alloc(65_536))) sent += 65_536; };
        response.on("drain", more);
        more();
    });
    const file = (name, size, more) => ({ bucket: "b", name, size, ...more }), started = Date.now();
    const answers = await download(access, [file("packed", packed.length, { encoding: "br" }), file("x//y///z", 5), file("endless", 10), file("silent", 5), file("huge", 2e9), file("mine/../theirs", 5)], started + 1500);
    assert.ok(answers[0].data.equals(packed), "it arrives as it is stored, not unpacked");
    assert.deepEqual(answers.map(answer => answer.status), [200, 200, "longer than recorded", "no answer in time", "too much to read at once", 200]);
    assert.deepEqual(answers.map(answer => answer.data?.length), [packed.length, 5, undefined, undefined, undefined, 5]);
    assert.ok(sent < 20_000_000 && Date.now() - started < 10_000, `${sent} bytes in ${Date.now() - started} ms`);
    const asked = name => access.seen.find(r => r.url === `/storage/v1/object/authenticated/b/${name}`)?.["accept-encoding"];
    assert.deepEqual(["packed", "x%2F%2Fy%2F%2F%2Fz", "mine%2F..%2Ftheirs"].map(asked), ["br", "identity", "identity"], "a name never leads to another file");
    assert.deepEqual((await download(access, [file("large", 9e8), file("small", 2e8)])).map(answer => answer.status), ["too much to read at once", 200], "the smallest come first");
    assert.deepEqual(await upload(access, [file("packed", 0, { encoding: "br" }), file("form", 0), file("absent", 0)], [packed, Buffer.from("a form around: short"), undefined]), [{ status: 200 }, { status: "kept differently" }, {}]);
    assert.equal(access.seen.find(r => r.method === "POST" && r.url.endsWith("/packed"))["content-encoding"], "br");
});

test("a file that was read once stays read, also if reading everything again fails", async t => {
    const access = await storage(t, ({ response, name, asked }) => response.writeHead(name === "late" && asked === 1 ? 404 : 200).end("short"));
    const record = (id, size = 5) => ({ id, bucket: "b", name: id, size }), said = [];
    const reads = (...rounds) => gather(async () => {
        const next = rounds.shift();
        if (next instanceof Error) throw next;
        return { files: { "files.jsonl": Buffer.from(next.map(file => `${JSON.stringify(file)}\n`).join("")) }, round: next };
    }, access, Date.now() + 60_000, line => said.push(line));
    const first = [record("good"), record("late"), record("changed", 4)], second = [record("late"), record("changed"), record("good")];
    const { database, answers, wrong } = await reads(first, second);
    assert.deepEqual([database.round, wrong, answers.map(answer => answer.data?.toString())], [second, [], ["short", "short", "short"]]);
    assert.deepEqual(access.seen.map(r => r.url.split("/").at(-1)).sort(), ["changed", "changed", "good", "late", "late"], "only the others are asked for again");
    access.seen.length = 0;
    const kept = await reads(first, new Problem("the connection broke"));
    assert.deepEqual([kept.wrong, kept.answers[0].data.toString(), said.length], [["late (404)", "changed (longer than recorded)"], "short", 1]);
    await assert.rejects(reads(new Problem("no connection")), /no connection/);
    await assert.rejects(reads(first, new TypeError("a mistake in the tool")), TypeError);
});
