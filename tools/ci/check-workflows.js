// Keeps the safety rules for .github/workflows (docs/CI.md §2): a job runs only
// code whose exact version is fixed here, can only read this repository, and gets
// neither a secret nor text that a stranger can choose.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS = join(SCRIPT_DIR, "..", "..", ".github", "workflows");
const problems = [];

for (const name of readdirSync(WORKFLOWS)) {
    const text = readFileSync(join(WORKFLOWS, name), "utf8").replaceAll("\r\n", "\n");
    const refuse = (pattern, reason) => {
        for (const [match] of text.matchAll(pattern)) problems.push(`${name}: ${match.trim()}\n  ${reason}`);
    };

    refuse(/\buses:(?! [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$).*$/gm,
        "Name the action's full commit, then its version: owner/name@<commit> # v1.2.3. A tag can be moved to other code.");
    refuse(/\bnpm (?:i|install|exec)\b(?! --global --ignore-scripts [\w@/-]+@\d+\.\d+\.\d+$).*$/gm,
        "Use `npm ci --ignore-scripts`, or `npm install --global --ignore-scripts <name>@<exact version>`.");
    refuse(/\bnpm ci\b(?! --ignore-scripts$).*$/gm, "Use `npm ci --ignore-scripts`.");
    refuse(/\bnpx\b(?! --no ).*$/gm, "Use `npx --no <name>`. Without it, npx downloads the newest version of what is not installed.");
    refuse(/\$\{\{(?! matrix\.\w+ \}\}).*?\}\}/g, "Only values of the matrix, no secrets and nothing from the event.");
    refuse(/\b(?:pull_request_target|workflow_run)\b/g, "This would run code from a stranger's pull request with this repository's rights.");

    if (text.match(/\bpermissions:/g)?.length !== 1 || !/^permissions:\n  contents: read\n\n/m.test(text)) {
        problems.push(`${name}: it must say "permissions: contents: read" once, at the top, and nothing else about permissions.`);
    }
}

const { packages } = JSON.parse(readFileSync(join(SCRIPT_DIR, "package-lock.json"), "utf8"));
for (const [path, { resolved, integrity }] of Object.entries(packages)) {
    const address = `https://registry.npmjs.org/${path.split("node_modules/").at(-1)}/-/`;
    if (path && !(integrity && resolved?.startsWith(address))) problems.push(`package-lock.json: ${path} needs a checksum ("integrity") and an address that begins with ${address}`);
}

for (const problem of problems) console.error(`✗ ${problem}`);
console.log(problems.length ? `\n${problems.length} problem(s).` : "Workflows run only fixed versions, with read access and no secrets.");
process.exitCode = problems.length ? 1 : 0;
