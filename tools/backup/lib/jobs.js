import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pack, unpack } from "./archive.js";
import { decrypt, encrypt, newKeys, signature, trustedKey } from "./crypt.js";
import { dump, locate, restoreInto, testRestore, useToken } from "./database.js";
import { download, matches, storageAccess, upload } from "./files.js";
import { expired } from "./retention.js";
import { addKit, checkPlace, inspect, list, lock, nameAt, partsOf, remove, removePartial, save } from "./store.js";
import { Problem, run as command, sha256 } from "./util.js";

const DAY = 86_400_000;
const LATE = { backup: 8, drill: 100 }; // days
const HOW_TO = `Encrypted backups of Specbound. Opening one needs the recovery code, which is kept somewhere else on purpose.

With the tool: see "Restoring" in tools/backup/README.md in the Specbound repository.

Without it, in any terminal with GnuPG (Git for Windows brings one, "Git Bash"):

    gpg --import private-key.asc
    gpg --decrypt <backup>/backup.tar.gpg | tar -x

GnuPG asks for the recovery code. Type it with its capital letters and dashes. What comes out is personal data:
unpack it only on an encrypted disk, and delete it afterwards.
`;

const backupsIn = home => join(home, "backups");
const nameOf = index => `files/${String(index + 1).padStart(6, "0")}`;
const some = (count, thing) => `${count} ${thing}${count === 1 ? "" : "s"}`;
const shorten = names => names.slice(0, 20).join(", ") + (names.length > 20 ? `, and ${names.length - 20} more` : "");

const within = (outer, inner) => { const way = relative(outer, inner); return !way.startsWith("..") && !isAbsolute(way); };

function open(home) {
    if (!existsSync(join(home, "config.json"))) throw new Problem(`Nothing is set up in ${home}. Run "setup" first.`);
    const { source, copies = [], deleteOld = false } = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
    if (!Array.isArray(copies)) throw new Problem("config.json: \"copies\" must be a list of folders.");
    const [main, ...others] = [backupsIn(home), ...copies].map(folder => resolve(folder));
    for (const folder of others) {
        if (within(main, folder) || within(folder, main)) throw new Problem("config.json: a second copy needs a folder of its own.");
    }
    [main, ...others].forEach(checkPlace);
    return { source, main, others, deleteOld: deleteOld === true, publicKey: readFileSync(join(home, "signing-public-key.pem")) };
}

// Keys are never replaced: without the old ones, the old backups could not be opened.
export function checkNew(home, source) {
    checkPlace(home);
    locate(source);
    if (existsSync(join(home, "public-key.asc"))) throw new Problem(`${home} already has keys. They are never replaced.`);
}

export async function setup(home, source, code) {
    checkNew(home, source);
    const files = { ...await newKeys(code), "HOW TO RESTORE.txt": HOW_TO, "config.json": `${JSON.stringify({ source, copies: [], deleteOld: false }, null, 4)}\n` };
    mkdirSync(backupsIn(home), { recursive: true });
    for (const [name, data] of Object.entries(files)) writeFileSync(join(home, name), data, { flag: "wx", mode: 0o600, flush: true });
    const check = Buffer.from("A round trip with the keys as they were saved.");
    if (!(await decrypt(await encrypt(check, join(home, "public-key.asc")), join(home, "private-key.asc"), code)).equals(check)) throw new Problem("The new keys do not work.");
    trustedKey(home, code);
}

async function useSavedToken(home) {
    const file = join(home, "token.xml");
    if (process.platform !== "win32" || !existsSync(file)) return;
    // Only this Windows user can decrypt it. The README shows how it is saved.
    const read = "[Net.NetworkCredential]::new('', (Import-Clixml -LiteralPath $env:TOKEN_FILE)).Password";
    useToken((await command("Saved access token", "powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", read], { env: { TOKEN_FILE: file } })).toString().trim());
}

// Makes one backup. Returns false if anything needs a person.
export async function run(home, say) {
    const settings = open(home), release = lock(home);
    try {
        return await backUp(home, settings, say);
    } finally {
        release();
    }
}

async function backUp(home, { source, main, others, deleteOld, publicKey }, say) {
    removePartial(main);
    await useSavedToken(home);
    const place = locate(source), access = await storageAccess(place);

    let database, contents, wrong;
    for (let attempt = 1; attempt <= 3; attempt++) { // Someone may upload or delete while this reads.
        database = await dump(place);
        const { files } = JSON.parse(database.files["files.json"]);
        contents = await download(access, files);
        wrong = files.filter((file, index) => !contents[index] || !matches(file, contents[index])).length;
        if (!wrong) break;
    }

    // The proof that it can be restored comes from the same bytes that are sealed next. A backup that fails the test is
    // still kept, because someone may be able to repair it.
    const found = await testRestore(database.files).catch(error => {
        if (!(error instanceof Problem)) throw error;
        return [error.message];
    });
    const archive = pack({ ...database.files, ...Object.fromEntries(contents.flatMap((data, index) => data ? [[nameOf(index), data]] : [])) });
    const id = nameAt(database.time), sealed = await encrypt(archive, join(home, "public-key.asc"));
    const manifest = Buffer.from(`${JSON.stringify({ id, source, migration: database.migration, files: contents.length, differences: found.length + wrong, size: sealed.length, sha256: sha256(sealed) }, null, 4)}\n`);
    save(main, id, { "backup.tar.gpg": sealed, "manifest.json": manifest, "manifest.sig": signature(manifest, readFileSync(join(home, "signing-key.pem"))) }, publicKey);
    say(`${id}: saved, ${some(contents.length, "file")}, ${Math.ceil(sealed.length / 1e6)} MB`);
    if (found.length) say(`${id}: PROBLEM: the restore test found ${some(found.length, "difference")}: ${shorten(found)}`);
    if (wrong) say(`${id}: PROBLEM: ${some(wrong, "file")} could not be read as the database describes. files.json in the backup lists all of them`);
    let fine = !found.length && !wrong;

    for (const folder of others) {
        try {
            copyTo(home, main, folder, publicKey);
        } catch (error) {
            if (!(error instanceof Problem) && !error.code) throw error;
            say(`PROBLEM: no second copy in ${folder}: ${error instanceof Problem ? error.message : error.code}`);
            fine = false;
        }
    }
    if (deleteOld) tidy([main, ...others], publicKey, say, true);
    return fine;
}

// Every good backup that is newer than what the folder has, so that a drive that was away catches up.
function copyTo(home, main, folder, publicKey) {
    if (!existsSync(folder)) throw new Problem("the folder is not there");
    addKit(home, folder);
    removePartial(folder);
    const newest = Math.max(0, ...list(folder, publicKey).backups.map(b => b.time));
    for (const { id, time, good } of list(main, publicKey).backups) if (good && time > newest) save(folder, id, partsOf(main, id), publicKey);
}

export async function prune(home, say, really) {
    const { main, others, publicKey } = open(home), release = lock(home);
    try {
        tidy([main, ...others], publicKey, say, really);
        return true;
    } finally {
        release();
    }
}

function tidy(folders, publicKey, say, really) {
    for (const folder of folders.filter(existsSync)) {
        const { ids, more, refused } = expired(list(folder, publicKey).backups);
        if (refused) say(`${folder}: nothing deleted, because ${refused}`);
        for (const id of ids) {
            if (really) remove(folder, id);
            say(`${folder}: ${really ? "deleted" : "would delete"} ${id}`);
        }
        if (more) say(`${folder}: ${more} more will be due next time`);
        if (!really && !ids.length && !refused) say(`${folder}: nothing is past its time`);
    }
}

// Checks every backup and says what needs a person. Returns true only if there is nothing.
export async function status(home, say) {
    const { main, others, publicKey, deleteOld } = open(home), now = Date.now();
    let fine = true;
    const problem = text => { fine = false; say(`PROBLEM: ${text}`); };
    const days = time => Math.floor((now - time) / DAY);
    for (const folder of [main, ...others]) {
        if (!existsSync(folder)) { problem(`${folder} is not there`); continue; }
        const { backups, unknown } = list(folder, publicKey), good = backups.filter(b => b.good).at(-1);
        say(`${folder}: ${some(backups.length, "backup")}, newest good one: ${good ? `${good.id}, ${some(days(good.time), "day")} old` : "none"}`);
        if (!good || days(good.time) >= LATE.backup) problem(`${folder} has no good backup from the last ${LATE.backup} days`);
        for (const { id, problem: why, manifest } of backups.filter(b => !b.good)) problem(`${folder}: ${id}: ${why ?? `its restore test found ${some(manifest.differences, "difference")}`}`);
        if (unknown.length) problem(`${folder} also contains: ${shorten(unknown)}`);
        const { ids, refused } = expired(backups);
        if (refused && good) problem(`${folder}: ${refused}`);
        if (ids.length && !deleteOld) problem(`${folder}: past their time: ${ids.join(", ")}. Delete them with "prune --yes", or turn on "deleteOld"`);
    }
    if (!others.length) problem("there is no second copy. If this computer is lost, so are the backups");
    const drill = existsSync(join(home, "last-drill")) ? Date.parse(readFileSync(join(home, "last-drill"), "utf8")) : NaN;
    if (!(days(drill) < LATE.drill)) problem(`no restore drill in the last ${LATE.drill} days`);
    if (fine) say("Everything is in order");
    return fine;
}

// Decrypts one backup, if it is unchanged and was made with these keys.
async function openBackup(folder, id, code) {
    const { problem, manifest } = inspect(folder, id, trustedKey(folder, code));
    if (problem) throw new Problem(`${id}: ${problem}`);
    const entries = unpack(await decrypt(readFileSync(join(folder, id, "backup.tar.gpg")), join(folder, "private-key.asc"), code));
    const { files } = JSON.parse(entries["files.json"]);
    return { manifest, entries, files, contents: files.map((_, index) => entries[nameOf(index)]) };
}

// Opens the newest backup with the recovery code, as a real restore would, and rebuilds it without a network.
export async function drill(home, from, code, say) {
    const configured = existsSync(join(home, "config.json")) ? open(home) : null;
    const folder = resolve(from ?? configured?.others.find(existsSync) ?? configured?.main ?? ".");
    const id = readdirSync(folder).filter(name => /^\d{8}T\d{6}Z$/.test(name)).sort().at(-1);
    if (!id) throw new Problem(`There is no backup in ${folder}.`);
    say(`Drill with ${id} from ${folder}`);
    const { entries, files, contents } = await openBackup(folder, id, code);
    const found = await testRestore(entries), wrong = files.filter((file, index) => !contents[index] || !matches(file, contents[index])).length;
    if (found.length) say(`PROBLEM: ${some(found.length, "difference")}: ${shorten(found)}`);
    if (wrong) say(`PROBLEM: ${some(wrong, "file")} missing or different`);
    const fine = !found.length && !wrong;
    if (fine && configured) writeFileSync(join(home, "last-drill"), new Date().toISOString());
    if (fine) say(`The drill passed: the database and ${some(files.length, "file")} came back complete`);
    return fine;
}

// Puts one backup into a new, empty project.
export async function restore(from, to, code, say) {
    const target = locate(to), id = resolve(from).split(/[\\/]/).at(-1);
    const { manifest, entries, files, contents } = await openBackup(dirname(resolve(from)), id, code);
    if (to === manifest.source) throw new Problem("That is the project the backup came from. Restore into a new, empty one.");
    const access = await storageAccess(target);
    const found = await restoreInto(target, entries, () => upload(access, files, contents));
    const missing = contents.filter(data => !data).length;
    if (found.length) say(`PROBLEM: ${some(found.length, "difference")}: ${shorten(found)}`);
    if (missing) say(`PROBLEM: ${some(missing, "file")} not in the backup`);
    say(`Restored ${id}: the database and ${some(files.length - missing, "file")}. Not finished yet: see "Restoring" in README.md. To set up again:`);
    for (const [what, names] of Object.entries(JSON.parse(entries["again.json"]))) say(`  ${what}: ${names.join(", ") || "none"}`);
    return !found.length && !missing;
}
