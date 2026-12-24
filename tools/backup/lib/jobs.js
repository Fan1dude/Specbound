import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pack, unpack } from "./archive.js";
import { decrypt, encrypt, newKeys, signature, trustedKey } from "./crypt.js";
import { BY_HAND, dump, locate, restoreInto, testRestore, useToken, waitForDocker } from "./database.js";
import { download, matches, storageAccess, upload } from "./files.js";
import { expired } from "./retention.js";
import { addKit, checkPlace, clearCutOff, DRILL, inspect, KIT, list, lock, missingFromKit, nameAt, namesIn, partsOf, remove, removePartial, save } from "./store.js";
import { Problem, rows, run as command, sha256 } from "./util.js";

const DAY = 86_400_000;
const LATE = { backup: 8, drill: 100 }; // days
const CONFIRMED = "confirmed.json"; // The backup that last came back from the cloud unchanged.
const READING = 3_600_000; // milliseconds that reading the files may take in one run
const HOW_TO = `Encrypted backups of Specbound. Opening one needs the recovery code, which is kept somewhere else on purpose.

With the tool: see "Restoring" in tools/backup/README.md in the Specbound repository.

Without it, in Git Bash (it comes with Git for Windows and brings GnuPG), or in a terminal on Linux or a Mac. Not in
PowerShell: that changes the data between two programs, and the result looks like a broken backup.

    gpg --import private-key.asc
    gpg --decrypt <backup>/backup.tar.gpg | tar -x

GnuPG asks for the recovery code. Type it with its capital letters and dashes. What comes out is personal data:
unpack it only on an encrypted disk, and delete it afterwards. "files.jsonl" has one line for each uploaded file: the
first line is about "files/000001".

If it says "Bad passphrase" and the code is right, look at "gpg --version". With libgcrypt 1.12.0, which Ubuntu 26.04
has, it sometimes says that by mistake. Use another version, such as the one in Git for Windows.

This way, nothing checks who made the backup or whether someone has changed it. The tool does check that.
`;

const backupsIn = home => join(home, "backups");
const nameOf = index => `files/${String(index + 1).padStart(6, "0")}`;
const some = (count, thing) => `${count} ${thing}${count === 1 ? "" : "s"}`;
const idsWhere = (files, test) => files.filter(test).map(file => file.id);
const shorten = names => names.slice(0, 20).join(", ") + (names.length > 20 ? `, and ${names.length - 20} more` : "");
// The files that a backup lacks, or holds differently from how the database described them.
const spoiled = (files, contents) => idsWhere(files, (file, index) => !contents[index] || !matches(file, contents[index]));

const within = (outer, inner) => { const way = relative(outer, inner); return !way.startsWith("..") && !isAbsolute(way); };

function open(home) {
    const file = join(home, "config.json"), hint = "Every backslash in it must be doubled, as in \"D:\\\\Specbound backups\".";
    if (!existsSync(file)) throw new Problem(`Nothing is set up in ${home}. Run "setup" first.`);
    let settings;
    try {
        settings = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch {
        throw new Problem(`${file} is not valid JSON. ${hint}`);
    }
    const { source, copies = [], cloud, deleteOld = false } = settings;
    // "D:\backups" is valid JSON, but \b in it is a control character.
    if (!Array.isArray(copies) || copies.some(folder => typeof folder !== "string" || !isAbsolute(folder) || /[\0-\x1f]/.test(folder))) {
        throw new Problem(`${file}: "copies" must be a list of full paths. ${hint}`);
    }
    if (cloud !== undefined && !copies.includes(cloud)) throw new Problem(`${file}: "cloud" must be one of the folders in "copies", written the same way.`);
    const [main, ...others] = [backupsIn(home), ...copies].map(folder => existsSync(folder) ? realpathSync(folder) : resolve(folder));
    for (const folder of others) {
        if (within(main, folder) || within(folder, main)) throw new Problem("config.json: a second copy needs a folder of its own.");
    }
    [main, ...others].forEach(checkPlace);
    return { source, main, others, cloud: others[copies.indexOf(cloud)], deleteOld: deleteOld === true, publicKey: readFileSync(join(home, "signing-public-key.pem")) };
}

// Keys are never replaced: without the old ones, the old backups could not be opened.
export function checkNew(home, source) {
    checkPlace(home);
    locate(source);
    if (existsSync(join(home, "public-key.asc"))) throw new Problem(`${home} already has keys. They are never replaced.`);
}

export async function setup(home, source, code) {
    checkNew(home, source);
    const files = { ...await newKeys(code), "HOW TO RESTORE.txt": HOW_TO };
    const write = (name, data) => writeFileSync(join(home, name), data, { flag: "wx", mode: 0o600, flush: true });
    mkdirSync(backupsIn(home), { recursive: true });
    for (const [name, data] of Object.entries(files)) write(name, data);
    const check = Buffer.from("A round trip with the keys as they were saved.");
    if (!(await decrypt(await encrypt(check, join(home, "public-key.asc")), join(home, "private-key.asc"), code)).equals(check)) throw new Problem("The new keys do not work.");
    trustedKey(home, code);
    write("config.json", `${JSON.stringify({ source, copies: [], deleteOld: false }, null, 4)}\n`); // Last: with it, backups can be made.
}

async function useSavedToken(home) {
    const file = join(home, "token.xml");
    if (process.platform !== "win32" || !existsSync(file)) return;
    // Only this Windows user can decrypt it. The README shows how it is saved.
    const read = "[Net.NetworkCredential]::new('', (Import-Clixml -LiteralPath $env:TOKEN_FILE)).Password";
    useToken((await command("Saved access token", "powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", read], { env: { TOKEN_FILE: file } })).toString().trim());
}

// If a run was cut off, for example because its window was closed, nobody may have heard of it. So the next one says so.
export function noticeCutOff(home, say) {
    const cutOff = clearCutOff(home);
    if (cutOff) say("PROBLEM: the run before this one was cut off, so a backup may be missing");
    return cutOff;
}

// Does something that only one run at a time may do. It is not fine if the run before was cut off.
async function alone(home, say, work) {
    const release = lock(home);
    try {
        const cutOff = noticeCutOff(home, say);
        return await work() && !cutOff;
    } finally {
        release();
    }
}

// Makes one backup. Returns false if anything needs a person.
export async function run(home, say) {
    const settings = open(home);
    return alone(home, say, () => backUp(home, settings, say));
}

// Reads the database, then its files. Someone may upload or delete meanwhile, so if a file is not as the database says,
// both are read again. A file that was read once stays read: only the others are asked for again.
export async function gather(takeDump, access, until, say) {
    const had = new Map();
    let best;
    for (let attempt = 1; attempt <= 3; attempt++) {
        let database;
        try {
            database = await takeDump();
        } catch (error) {
            if (!best || !(error instanceof Problem)) throw error;
            say(`Reading it all again failed, so this backup is from the try before: ${error.message}`);
            break;
        }
        const files = rows(database.files["files.jsonl"]), keys = files.map(file => JSON.stringify(file));
        const answers = await download(access, files, until, keys.map(key => had.get(key)));
        const wrong = files.flatMap((file, index) => {
            const { status, data } = answers[index];
            if (!data || !matches(file, data)) return [`${file.id} (${data ? "different" : status})`];
            had.set(keys[index], data);
            return [];
        });
        best = { database, answers, wrong };
        if (!wrong.length || Date.now() > until) break;
    }
    return best;
}

async function backUp(home, { source, main, others, deleteOld, publicKey }, say) {
    addKit(home, main);
    removePartial(main);
    await waitForDocker(say);
    await useSavedToken(home);
    const place = locate(source), access = await storageAccess(place);

    // If Storage never answers, the database still has to be saved, and within the time that a scheduled run has.
    const { database, answers, wrong } = await gather(() => dump(place), access, Date.now() + READING, say);

    // The proof that it can be restored comes from the same bytes that are sealed next. A backup that fails the test is
    // still kept, because someone may be able to repair it.
    const found = await testRestore(database.files).catch(error => {
        if (!(error instanceof Problem)) throw error;
        return [error.message];
    });
    const archive = pack({ ...database.files, ...Object.fromEntries(answers.flatMap(({ data }, index) => data ? [[nameOf(index), data]] : [])) });
    const id = nameAt(database.time), sealed = await encrypt(archive, join(home, "public-key.asc"));
    const manifest = Buffer.from(`${JSON.stringify({ id, source, migration: database.migration, files: answers.length, differences: found.length, unreadable: wrong.length, size: sealed.length, sha256: sha256(sealed) }, null, 4)}\n`);
    save(main, id, { "backup.tar.gpg": sealed, "manifest.json": manifest, "manifest.sig": signature(manifest, readFileSync(join(home, "signing-key.pem"))) }, publicKey);
    say(`${id}: saved, ${some(answers.filter(({ data }) => data).length, "file")}, ${Math.ceil(sealed.length / 1e6)} MB`);
    if (found.length) say(`${id}: PROBLEM: the restore test found ${some(found.length, "difference")}: ${found.join(", ")}`);
    if (wrong.length) say(`${id}: PROBLEM: ${some(wrong.length, "file")} could not be read as the database describes. By id in storage.objects, with Storage's answer: ${wrong.join(", ")}`);
    let fine = !found.length && !wrong.length;

    for (const folder of others) {
        try {
            copyTo(home, main, folder, publicKey, id);
        } catch (error) {
            if (!(error instanceof Problem) && !error.code) throw error;
            say(`PROBLEM: the second copies in ${folder} are not complete: ${error instanceof Problem ? error.message : error.code}`);
            fine = false;
        }
    }
    if (deleteOld) fine = tidy([main, ...others].filter(existsSync), publicKey, say, true) && fine;
    return fine;
}

// Every intact backup that the folder lacks, so that a drive that was away catches up. The newest goes first, because the
// folder can be full. One with a known problem is copied too, because it can still be the best there is.
export function copyTo(home, main, folder, publicKey, newest) {
    if (!existsSync(folder)) throw new Problem("the folder is not there");
    addKit(home, folder);
    removePartial(folder);
    const intact = place => list(place, publicKey).backups.filter(b => !b.problem);
    for (const { id } of intact(main).reverse()) {
        if (!existsSync(join(folder, id))) save(folder, id, partsOf(main, id), publicKey);
    }
    if (!intact(folder).some(b => b.id === newest)) throw new Problem(`${newest} did not arrive. Is something else there under its name?`);
}

// A folder that a program keeps in step with the cloud looks complete here long before everything has arrived there, and also
// if nothing ever does. Only what comes back from there proves it. So a person downloads the folder, and this compares it.
export function confirm(home, from, say) {
    const { main, others, cloud, publicKey } = open(home);
    if (!cloud) throw new Problem("config.json names no \"cloud\" folder, so there is nothing to confirm.");
    if (!existsSync(from)) throw new Problem(`${from} is not there.`);
    const place = realpathSync(from);
    if ([main, ...others].some(folder => within(folder, place) || within(place, folder))) throw new Problem("That is a folder of backups on this computer. Download it from the cloud, in a browser.");
    const newest = list(main, publicKey).backups.filter(b => b.good).at(-1);
    if (!newest) throw new Problem(`There is no good backup in ${main}.`);
    const { problem, manifest } = inspect(place, newest.id, publicKey), keys = missingFromKit(home, place);
    const wrong = [problem ?? (manifest.sha256 === newest.manifest.sha256 ? "" : "it is another backup of the same name"), keys.length && `missing, or not the same as here: ${keys.join(", ")}`].filter(Boolean);
    if (wrong.length) {
        say(`PROBLEM: the download of ${newest.id} is not what this computer sent: ${wrong.join("; ")}`);
        return false;
    }
    writeFileSync(join(home, CONFIRMED), JSON.stringify({ id: newest.id, sha256: manifest.sha256, at: new Date().toISOString() }), { flush: true });
    say(`${newest.id}: came back from the cloud unchanged. SHA-256 ${manifest.sha256}`);
    return true;
}

function isConfirmed(home, { id, manifest }) {
    try {
        const last = JSON.parse(readFileSync(join(home, CONFIRMED), "utf8"));
        return last.id === id && last.sha256 === manifest.sha256;
    } catch {
        return false;
    }
}

export async function prune(home, say, really) {
    const { main, others, publicKey } = open(home);
    return alone(home, say, () => tidy([main, ...others], publicKey, say, really === true));
}

// Returns false if a folder could not be tidied.
function tidy(folders, publicKey, say, really) {
    let fine = true;
    for (const folder of folders) {
        const { ids, more, refused } = existsSync(folder) ? expired(list(folder, publicKey).backups) : { ids: [], refused: "it is not there" };
        if (refused) {
            fine = false;
            say(`PROBLEM: ${folder}: nothing deleted, because ${refused}`);
        }
        for (const id of ids) {
            if (really) remove(folder, id);
            say(`${folder}: ${really ? "deleted" : "would delete"} ${id}`);
        }
        if (more) say(`${folder}: ${more} more will be due next time`);
        if (!really && !ids.length && !refused) say(`${folder}: nothing is past its time`);
    }
    return fine;
}

// Checks every backup and says what needs a person. Returns true only if there is nothing.
export async function status(home, say) {
    const { main, others, cloud, publicKey, deleteOld } = open(home), now = Date.now();
    let fine = true, newest;
    const problem = text => { fine = false; say(`PROBLEM: ${text}`); };
    const days = time => Math.floor((now - time) / DAY);
    for (const folder of [main, ...others]) {
        if (!existsSync(folder)) { problem(`${folder} is not there`); continue; }
        const { backups, unknown } = list(folder, publicKey), good = backups.filter(b => b.good).at(-1);
        say(`${folder}: ${some(backups.length, "backup")}, newest good one: ${good ? `${good.id}, ${some(days(good.time), "day")} old` : "none"}`);
        if (!good || days(good.time) >= LATE.backup) problem(`${folder} has no good backup from the last ${LATE.backup} days`);
        for (const { id, problem: why, manifest } of backups.filter(b => !b.good)) {
            problem(`${folder}: ${id}: ${why ?? `made with problems: ${some(manifest.differences, "difference")}, ${some(manifest.unreadable, "unreadable file")}`}`);
        }
        if (folder === main) newest = good;
        if (folder === cloud && newest && !backups.some(b => b.good && b.id === newest.id)) problem(`${folder}: ${newest.id} has no good copy in it, so there is none in the cloud either`);
        else if (folder === cloud && newest && !isConfirmed(home, newest)) problem(`${folder}: nothing shows that ${newest.id} has arrived in the cloud. Download it from there and run "confirm"`);
        if (unknown.length) problem(`${folder} also contains: ${shorten(unknown)}`);
        const keys = missingFromKit(home, folder);
        if (keys.length) problem(`${folder}: missing, or not the same as in ${home}: ${keys.join(", ")}`);
        const { ids, refused } = expired(backups);
        if (refused && good) problem(`${folder}: ${refused}`);
        if (ids.length && !deleteOld) problem(`${folder}: past their time: ${ids.join(", ")}. Delete them with "prune --yes", or turn on "deleteOld"`);
    }
    if (!others.length) problem("there is no second copy. If this computer is lost, so are the backups");
    const drills = [main, ...others].map(folder => join(folder, DRILL)).filter(existsSync).map(file => days(Date.parse(readFileSync(file, "utf8"))));
    // Up to a day ahead can be another computer's clock. A date after that says nothing.
    if (!drills.some(age => age >= -1 && age < LATE.drill)) problem(`no restore drill in the last ${LATE.drill} days`);
    if (fine) say("Everything is in order");
    return fine;
}

// Decrypts one backup, if it is unchanged and was made with these keys.
export async function openBackup(folder, id, code) {
    const gone = [id, ...KIT].filter(name => !name.endsWith(".txt") && !existsSync(join(folder, name)));
    if (gone.length) throw new Problem(`Not in ${folder}: ${gone.join(", ")}`);
    const { problem, manifest, archive } = inspect(folder, id, trustedKey(folder, code));
    if (problem) throw new Problem(`${id}: ${problem}`);
    const entries = unpack(await decrypt(archive, join(folder, "private-key.asc"), code));
    const files = rows(entries["files.jsonl"]);
    return { manifest, entries, files, contents: files.map((_, index) => entries[nameOf(index)]) };
}

// The folder that a drill uses unless told otherwise: a second copy, because that is what a real restore would need.
export function drillFolder(home, from) {
    if (from) return resolve(from);
    if (!existsSync(join(home, "config.json"))) throw new Problem("Nothing is set up on this computer, so say where the backups are: drill --from <folder>");
    const { main, others } = open(home);
    return others.find(existsSync) ?? main;
}

// Opens the newest backup with the recovery code, as a real restore would, and rebuilds its database without a network.
export async function drill(folder, code, say) {
    const id = existsSync(folder) && namesIn(folder).at(-1);
    if (!id) throw new Problem(`There is no backup in ${folder}.`);
    say(`Drill with ${id} from ${folder}`);
    const { entries, files, contents } = await openBackup(folder, id, code);
    const found = await testRestore(entries), wrong = spoiled(files, contents);
    if (found.length) say(`PROBLEM: ${some(found.length, "difference")}: ${found.join(", ")}`);
    if (wrong.length) say(`PROBLEM: ${some(wrong.length, "file")} missing or different. By id in storage.objects: ${wrong.join(", ")}`);
    if (found.length || wrong.length) return false;
    say(`The drill passed: the database and ${some(files.length, "file")} came back complete`);
    rmSync(join(folder, DRILL), { force: true }); // On a drive, it could be a link to some other file.
    writeFileSync(join(folder, DRILL), new Date().toISOString(), { flag: "wx" });
    return true;
}

// Puts one backup into a new, empty project.
export async function restore(from, to, code, say) {
    const target = locate(to), id = resolve(from).split(/[\\/]/).at(-1);
    const { manifest, entries, files, contents } = await openBackup(dirname(resolve(from)), id, code);
    if (to === manifest.source) throw new Problem("That is the project the backup came from. Restore into a new, empty one.");
    const access = await storageAccess(target);
    let answers;
    const found = await restoreInto(target, entries, async () => { answers = await upload(access, files, contents); });
    const bad = spoiled(files, contents), wrong = found.filter(name => !BY_HAND.test(name)), back = answers.filter(answer => answer.status === 200).length;
    const refused = files.flatMap(({ id }, index) => contents[index] && answers[index].status !== 200 ? [`${id} (${answers[index].status})`] : []);
    if (wrong.length) say(`PROBLEM: ${some(wrong.length, "difference")}: ${wrong.join(", ")}`);
    if (bad.length) say(`PROBLEM: ${some(bad.length, "file")} missing or different in the backup already. By id in storage.objects: ${bad.join(", ")}`);
    if (refused.length) say(`PROBLEM: ${some(refused.length, "file")} not taken by Storage. By id, with its answer: ${refused.join(", ")}`);
    say(`Restored ${id}: the database and ${some(back, "file")}. Not finished yet: see "Restoring" in README.md. To set up again:`);
    const again = { ...JSON.parse(entries["again.json"]), "not the same as in the old project": found.filter(name => BY_HAND.test(name)).map(name => name.replace(BY_HAND, "")) };
    for (const [what, names] of Object.entries(again)) say(`  ${what}: ${names.join(", ") || "none"}`);
    return !wrong.length && !bad.length && !refused.length;
}
