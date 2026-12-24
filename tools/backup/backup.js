#!/usr/bin/env node
// Encrypted backups of the Specbound database and Storage. See README.md.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { newCode, readCode } from "./lib/crypt.js";
import { checkNew, confirm, drill, drillFolder, noticeCutOff, prune, restore, run, setup, status } from "./lib/jobs.js";
import { HERE, mask, Problem, SAID, supervise } from "./lib/util.js";

const USAGE = `Usage: node backup.js <command>

  setup <project ref>                          create the keys, once
  run                                          make a backup, test it and copy it
  status                                       check all backups
  confirm --from <downloaded folder>           check that the newest one has reached the cloud
  prune [--yes]                                list the ones past their time, or delete them
  drill [--from <folder>]                      open the newest one with the recovery code and rebuild it
  restore --from <backup> --to <project ref>   fill a new, empty project

--home <folder> uses another folder than the usual one.
--window opens a window if anything needs a person. For scheduled runs on Windows, which nobody watches.`;

let home, options = {};
const said = [];
function say(text) {
    const line = mask(text);
    console.log(line);
    said.push(line);
    try {
        if (existsSync(join(home, "config.json"))) appendFileSync(join(home, "log.txt"), `${new Date().toISOString()} ${line}\n`);
    } catch { /* On a full disk, for example. The window has to open all the same. */ }
}

// It stays open after this program has ended, until someone closes it. The problems come first, and then the last line, which
// says why a run stopped: a long list of deleted backups can stand between them.
function openWindow() {
    const lines = [...new Set([...said.filter(line => line.includes("PROBLEM")), said.at(-1), ...said])].slice(0, 8);
    const show = "Add-Type -AssemblyName System.Windows.Forms; $front = New-Object Windows.Forms.Form -Property @{ TopMost = $true }; [void][Windows.Forms.MessageBox]::Show($front, $env:TEXT, 'Specbound backup', 'OK', 'Warning')";
    const env = { ...process.env, TEXT: `The Specbound backup needs a person.\n\n${lines.map(line => line.length > 250 ? `${line.slice(0, 250)} ...` : line).join("\n\n")}\n\nMore: ${join(home, "log.txt")}` };
    spawnSync("cmd.exe", ["/d", "/c", "start", "", "/min", "powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", Buffer.from(show, "utf16le").toString("base64")], { cwd: HERE, env, stdio: "ignore", windowsHide: true });
}

async function ask(question) {
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
        return (await terminal.question(question)).trim();
    } finally {
        terminal.close();
    }
}

// The recovery code belongs to a person. Refusing a pipe keeps it out of scripts, logs and chats.
function needPerson() {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Problem("Run this yourself, in a terminal window.");
}

async function askCode(question = "Recovery code: ") {
    const typed = await ask(question);
    console.clear(); // It should not stay on the screen.
    return readCode(typed);
}

const commands = {
    async setup([source]) {
        needPerson();
        checkNew(home, source);
        const code = newCode();
        console.log(`\nThis is the recovery code. It is shown once and saved nowhere:\n\n    ${code}\n\n`
            + "Whoever has it can read every backup. Without it, nobody can.\n"
            + "Save it now in the adult owner's password manager, and on paper in a safe place.\n");
        if (await askCode("Then type it here, from the saved copy: ") !== code) throw new Problem("That is not the same code. Nothing was set up; start again.");
        await setup(home, source, code);
        say(`Set up in ${home}. Next: step 5 of "Setting it up" in README.md`);
        return true;
    },
    run: () => run(home, say),
    status: () => status(home, say),
    async confirm(_, { from }) {
        if (!from) throw new Problem(USAGE);
        return confirm(home, resolve(from), say);
    },
    prune: (_, { yes }) => prune(home, say, yes === true),
    async drill(_, { from }) {
        needPerson();
        const folder = drillFolder(home, from);
        return drill(folder, await askCode(), say);
    },
    async restore(_, { from, to }) {
        needPerson();
        if (!from || !to) throw new Problem(USAGE);
        const code = await askCode();
        if (to.startsWith("local:")) console.log("\nA local stack keeps everything on this computer's disk, NOT ENCRYPTED. Delete it when you are done, in its folder:\n\n    supabase stop --no-backup\n");
        if (await ask(`This fills ${to}, which must be new and empty. Type that again to go on: `) !== to) throw new Problem("Nothing was changed.");
        return restore(from, to, code, say);
    }
};

// Nobody watches a scheduled run, so another program does the work and this one only waits for the result. It gives up
// before Windows would, which ends a scheduled task after three hours. If the run before was cut off, a window says so at
// once: this run could be cut off as well, and so could every one after it.
function runWatched() {
    if (existsSync(join(home, "config.json")) && noticeCutOff(home, say)) openWindow();
    const { lines, fine, cut } = supervise([fileURLToPath(import.meta.url), ...process.argv.slice(2).filter(word => word !== "--window")], 9_000_000);
    for (const line of lines) { console.log(line); said.push(line); }
    if (cut) say(`PROBLEM: the run was cut off (${cut}), so there may be no new backup`);
    return fine;
}

try {
    const { values, positionals: [name, ...rest] } = parseArgs({
        allowPositionals: true, options: { home: { type: "string" }, from: { type: "string" }, to: { type: "string" }, yes: { type: "boolean" }, window: { type: "boolean" } }
    });
    options = values;
    home = resolve(values.home ?? join(process.env.LOCALAPPDATA ?? join(homedir(), ".local", "share"), "Specbound", "backup"));
    if (!Object.hasOwn(commands, name ?? "")) throw new Problem(USAGE);
    process.exitCode = (values.window ? runWatched() : await commands[name](rest, values)) ? 0 : SAID;
} catch (error) {
    // Only our own messages are known to be free of personal data.
    const text = error instanceof Problem ? error.message : `Unexpected: ${error.code ?? error.name} ${error.stack?.match(/^ +at .*$/m)?.[0].trim() ?? ""}`;
    if (home) say(text); else console.log(text);
    process.exitCode = SAID;
}
if (options.window && process.exitCode && process.platform === "win32") openWindow();
