import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isSigned } from "./crypt.js";
import { Problem, sha256 } from "./util.js";

// One folder for each backup, named by its time in UTC, with exactly these files.
const PARTS = ["backup.tar.gpg", "manifest.json", "manifest.sig"];
const NAME = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/;
export const nameAt = date => date.toISOString().replace(/[-:]|\.\d+/g, "");
const timeOf = id => Date.parse(id.replace(NAME, "$1-$2-$3T$4:$5:$6Z"));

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

// A backup counts only if this program signed it, nothing in it has changed since, and its restore test passed.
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
        return { ...found, manifest, good: manifest.differences === 0 };
    } catch {
        return { ...found, problem: "it is incomplete" };
    }
}

export function list(folder, publicKey) {
    const names = readdirSync(folder);
    return {
        backups: names.filter(name => NAME.test(name)).sort().map(id => inspect(folder, id, publicKey)),
        unknown: names.filter(name => !NAME.test(name) && !KIT.includes(name) && !/\.partial$/.test(name))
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
    for (const part of PARTS) {
        const file = join(target, part);
        if (existsSync(file)) patiently(() => { chmodSync(file, 0o600); unlinkSync(file); });
    }
    patiently(() => rmdirSync(target));
}

export const removePartial = folder => readdirSync(folder).filter(name => name.endsWith(".partial") && NAME.test(name.slice(0, -8))).forEach(name => remove(folder, name));

// What someone needs, besides the recovery code, to open the backups beside it. Safe to keep there: see lib/crypt.js.
export const KIT = ["private-key.asc", "signing-public-key.pem", "signing-public-key.mac", "HOW TO RESTORE.txt"];
export function addKit(home, folder) {
    for (const name of KIT) {
        const from = readFileSync(join(home, name)), to = join(folder, name);
        if (!existsSync(to)) writeFileSync(to, from, { flag: "wx", flush: true });
        else if (!readFileSync(to).equals(from)) throw new Problem(`${to} is not from this computer. Use a separate folder for each computer.`);
    }
}

// Backups hold personal data and must never be committed.
export function checkPlace(folder) {
    for (let at = resolve(folder); ; at = dirname(at)) {
        if (existsSync(join(at, ".git"))) throw new Problem(`${folder} is inside a Git repository. Choose a folder outside it.`);
        if (dirname(at) === at) return;
    }
}

// Only one run at a time. A lock whose owner is gone is taken over. Returns what releases it.
export function lock(home) {
    const file = join(home, "lock");
    try {
        const alive = Number(readFileSync(file, "utf8")), age = Date.now() - statSync(file).mtimeMs;
        process.kill(alive, 0);
        if (age < 3 * 3_600_000) throw new Problem("Another run is not finished yet.");
    } catch (error) {
        if (error instanceof Problem) throw error;
    }
    try {
        unlinkSync(file);
    } catch { /* There was none. */ }
    try {
        writeFileSync(file, String(process.pid), { flag: "wx" });
    } catch {
        throw new Problem("Another run has just started.");
    }
    return () => unlinkSync(file);
}
