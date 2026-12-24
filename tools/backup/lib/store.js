import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isSigned } from "./crypt.js";
import { Problem, sha256 } from "./util.js";

// One folder for each backup, named by its time in UTC, with exactly these files.
const PARTS = ["backup.tar.gpg", "manifest.json", "manifest.sig"];
const NAME = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/;
export const nameAt = date => date.toISOString().replace(/[-:]|\.\d+/g, "");
const timeOf = id => Date.parse(id.replace(NAME, "$1-$2-$3T$4:$5:$6Z"));
const isName = name => NAME.test(name) && timeOf(name) > 0 && nameAt(new Date(timeOf(name))) === name; // A date that exists.
const isPartial = name => name.endsWith(".partial") && isName(name.slice(0, -8));

// A link (on Windows also a junction) could lead to another folder of backups, so none is followed.
const isLink = path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
export const namesIn = folder => readdirSync(folder).filter(name => isName(name) && !isLink(join(folder, name))).sort();

// Windows can refuse for a moment while a virus scanner or a sync program has a file open.
function patiently(work) {
    for (let attempt = 1; ; attempt++) {
        try {
            return work();
        } catch (error) {
            if (attempt === 10 || !["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"].includes(error.code)) throw error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
        }
    }
}

// A backup is intact if this program signed it and nothing in it has changed since. It is good if it is also complete
// and passed its restore test. `archive` is what was checked: use that, because the file could change afterwards.
export function inspect(folder, id, publicKey) {
    const read = part => readFileSync(join(folder, id, part));
    const found = { id, time: timeOf(id), good: false };
    try {
        const text = read("manifest.json");
        if (!isSigned(text, read("manifest.sig"), publicKey)) return { ...found, problem: "its signature is wrong" };
        const manifest = JSON.parse(text);
        if (manifest.id !== id) return { ...found, problem: "it belongs under another name" };
        const archive = read("backup.tar.gpg");
        if (sha256(archive) !== manifest.sha256) return { ...found, problem: "it is damaged" };
        return { ...found, archive, manifest, good: manifest.differences === 0 && manifest.unreadable === 0 };
    } catch (error) {
        return { ...found, problem: ["ENOENT", undefined].includes(error.code) ? "it is incomplete" : `it could not be read (${error.code})` };
    }
}

export function list(folder, publicKey) {
    const names = namesIn(folder);
    return {
        backups: names.map(id => ({ ...inspect(folder, id, publicKey), archive: undefined })), // Not all in memory at once.
        unknown: readdirSync(folder).filter(name => !names.includes(name) && ![...KIT, DRILL].includes(name) && (!isPartial(name) || isLink(join(folder, name))))
    };
}

export const partsOf = (folder, id) => Object.fromEntries(PARTS.map(part => [part, readFileSync(join(folder, id, part))]));

// Complete under its own name, or not there at all.
export function save(folder, id, parts, publicKey) {
    const final = join(folder, id), partial = `${final}.partial`;
    if (existsSync(final)) throw new Problem(`${id} already exists.`);
    remove(folder, `${id}.partial`);
    mkdirSync(partial);
    for (const part of PARTS) writeFileSync(join(partial, part), parts[part], { flag: "wx", mode: 0o400, flush: true });
    patiently(() => renameSync(partial, final));
    const { problem } = inspect(folder, id, publicKey);
    if (problem) throw new Problem(`${id} was written, but ${problem}. Is the disk failing?`);
}

// Deletes the three files by name and then the empty folder, so nothing else can ever be deleted with them.
export function remove(folder, id) {
    const target = join(folder, id);
    if (!existsSync(target)) return;
    if (isLink(target)) throw new Problem(`${target} is a link to another place. Nothing was deleted.`);
    for (const part of PARTS) {
        const file = join(target, part);
        if (existsSync(file)) patiently(() => { chmodSync(file, 0o600); unlinkSync(file); });
    }
    patiently(() => rmdirSync(target));
}

export const removePartial = folder => readdirSync(folder).filter(isPartial).forEach(name => remove(folder, name));

// What someone needs, besides the recovery code, to open the backups beside it. Safe to keep there: see lib/crypt.js.
export const KIT = ["private-key.asc", "signing-public-key.pem", "signing-public-key.mac", "HOW TO RESTORE.txt"];
export const DRILL = "last-drill"; // When backups from this folder last passed a drill, on whatever computer.
export function addKit(home, folder) {
    for (const name of KIT) {
        const from = readFileSync(join(home, name)), to = join(folder, name);
        if (!existsSync(to)) writeFileSync(to, from, { flag: "wx", flush: true });
        else if (!readFileSync(to).equals(from)) throw new Problem(`${to} is damaged or belongs to another computer. Each computer needs a folder of its own.`);
    }
}
export const missingFromKit = (home, folder) => KIT.filter(name => {
    try {
        return !readFileSync(join(folder, name)).equals(readFileSync(join(home, name)));
    } catch {
        return true;
    }
});

// Backups hold personal data and must never be committed.
export function checkPlace(folder) {
    for (let at = resolve(folder); ; at = dirname(at)) {
        if (existsSync(join(at, ".git"))) throw new Problem(`${folder} is inside a Git repository. Choose a folder outside it.`);
        if (dirname(at) === at) return;
    }
}

const locksIn = home => readdirSync(home).filter(name => name.startsWith("lock-"));

// Only one run at a time. Each run first leaves a file of its own and then looks for others. So of two that start
// together at least one sees the other and stops. Returns what ends the lock.
export function lock(home) {
    const own = `lock-${process.pid}-${randomBytes(4).toString("hex")}`, release = () => unlinkSync(join(home, own));
    writeFileSync(join(home, own), "", { flag: "wx" });
    if (locksIn(home).some(name => name !== own && isRunning(home, name))) {
        release();
        throw new Problem("Another run is not finished yet.");
    }
    return release;
}

// A file whose run is gone shows that the run was cut off, because every other end removes it. Removes it now, and returns
// whether there was one.
export function clearCutOff(home) {
    let found = false;
    for (const name of locksIn(home).filter(name => !isRunning(home, name))) {
        try {
            unlinkSync(join(home, name));
            found = true;
        } catch { /* That run has just ended by itself. */ }
    }
    return found;
}

function isRunning(home, name) {
    try {
        if (Date.now() - statSync(join(home, name)).mtimeMs > 3 * 3_600_000) return false; // Another program can have got its number.
        process.kill(Number(name.split("-")[1]), 0); // Sends nothing. It fails if there is no such process.
        return true;
    } catch (error) {
        return error.code === "EPERM";
    }
}
