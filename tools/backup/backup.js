#!/usr/bin/env node
// Encrypted backups of the Specbound database and Storage. See README.md.
import { appendFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { newCode, readCode } from "./lib/crypt.js";
import { checkNew, drill, prune, restore, run, setup, status } from "./lib/jobs.js";
import { mask, Problem } from "./lib/util.js";

const USAGE = `Usage: node backup.js <command>

  setup <project ref>                          create the keys, once
  run                                          make a backup, test it and copy it
  status                                       check all backups
  prune [--yes]                                list the ones past their time, or delete them
  drill [--from <folder>]                      open the newest one with the recovery code and rebuild it
  restore --from <backup> --to <project ref>   fill a new, empty project

--home <folder> uses another folder than the usual one.`;

let home;
function say(text) {
    const line = mask(text);
    console.log(line);
    if (existsSync(join(home, "config.json"))) appendFileSync(join(home, "log.txt"), `${new Date().toISOString()} ${line}\n`);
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

const commands = {
    async setup([source]) {
        needPerson();
        checkNew(home, source);
        const code = newCode();
        console.log(`\nThis is the recovery code. It is shown once and saved nowhere:\n\n    ${code}\n\n`
            + "Whoever has it can read every backup. Without it, nobody can.\n"
            + "Save it now in the adult owner's password manager, and on paper in a safe place.\n");
        if (readCode(await ask("Then type it here, from the saved copy: ")) !== code) throw new Problem("That is not the same code. Nothing was set up; start again.");
        console.clear();
        await setup(home, source, code);
        say(`Set up in ${home}. Next: "Second copy" in README.md`);
        return true;
    },
    run: () => run(home, say),
    status: () => status(home, say),
    prune: (_, { yes }) => prune(home, say, yes === true),
    async drill(_, { from }) {
        needPerson();
        return drill(home, from, readCode(await ask("Recovery code: ")), say);
    },
    async restore(_, { from, to }) {
        needPerson();
        if (!from || !to) throw new Problem(USAGE);
        if (await ask(`This fills the project ${to}, which must be new and empty. Type its ref again to go on: `) !== to) throw new Problem("Nothing was changed.");
        return restore(from, to, readCode(await ask("Recovery code: ")), say);
    }
};

try {
    const { values, positionals: [name, ...rest] } = parseArgs({
        allowPositionals: true, options: { home: { type: "string" }, from: { type: "string" }, to: { type: "string" }, yes: { type: "boolean" } }
    });
    home = resolve(values.home ?? join(process.env.LOCALAPPDATA ?? join(homedir(), ".local", "share"), "Specbound", "backup"));
    if (!Object.hasOwn(commands, name ?? "")) throw new Problem(USAGE);
    process.exitCode = await commands[name](rest, values) ? 0 : 1;
} catch (error) {
    // Only our own messages are known to be free of personal data.
    const text = error instanceof Problem ? error.message : `Unexpected: ${error.code ?? error.name} ${error.stack?.match(/^ +at .*$/m)?.[0].trim() ?? ""}`;
    if (home) say(text); else console.log(text);
    process.exitCode = 1;
}
