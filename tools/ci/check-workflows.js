// Keeps the safety rules for .github/workflows (docs/CI.md §2): a job runs only
// code whose exact version is fixed here, can only read this repository, and gets
// neither a secret nor text that a stranger can choose.
//
// The same thing can be written in many ways, so this does not look for what is
// wrong: every line has to be of a kind that is listed here.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS = join(SCRIPT_DIR, "..", "..", ".github", "workflows");
const problems = [];

// When it runs, and with which rights. The same for every workflow.
const TOP = `
on:
  push:
    branches: [main, master]
  pull_request:

permissions:
  contents: read

jobs:
`;

const COMMANDS = [
    /node tools\/ci\/[\w-]+\.js(?: \$\{\{ matrix\.part \}\})?/,
    /node --test tools\/(?:backup\/test\/unit|email\/check-dns)\.test\.js/,
    /npm ci --ignore-scripts/,
    /npm install --global --ignore-scripts [\w@/-]+@\d+\.\d+\.\d+/,
    /npx --no playwright install --with-deps (?:chromium|firefox webkit)/, // Without --no, npx downloads what is not installed.
    /deno (?:test|check) --no-lock (?:--allow-net=127\.0\.0\.1 )?[\w*./ ]+/ // No network but this machine.
];

const LINES = [
    /(?: *#[^\x00-\x1f\x7f-\x9f\u2028\u2029]*)?/, // YAML can see a new line in some of these characters.
    /name: [\w .,/*()+-]+/,
    /  [\w-]+:/, // A job.
    /    name: [\w .,/*()+-]+(?:\$\{\{ matrix\.part \}\}\))?/,
    /    runs-on: (?:ubuntu|windows)-latest/,
    /    timeout-minutes: \d+/,
    /    strategy:/,
    /      fail-fast: false/,
    /      matrix:/,
    /        part: \[[\w, ]+\]/,
    /    steps:/,
    /      - name: [\w .,/*()+-]+/,
    /      (?:-| ) working-directory: [\w/-]+/,
    // An action by its full commit, then its version. A tag alone can be moved to other code.
    /      (?:-| ) uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+/,
    /        with:/,
    /          node-version: \d+/,
    new RegExp(`      (?:-| ) run: (?:${COMMANDS.map(command => command.source).join("|")})`)
].map(line => new RegExp(`^(?:${line.source})$`));

const workflows = readdirSync(WORKFLOWS).map(name => [name, readFileSync(join(WORKFLOWS, name), "utf8").replaceAll("\r\n", "\n")]);

for (const [name, text] of workflows) {
    const [title] = text.split("\n", 1);
    if (!text.startsWith(`${title}\n${TOP}`)) {
        problems.push(`${name}: its first lines must be a name and then the ones in check-workflows.js, which say when it runs and that it can only read.`);
        continue;
    }
    [title, ...text.slice(title.length + 1 + TOP.length).split("\n")].forEach(line => {
        if (!LINES.some(known => known.test(line))) {
            problems.push(`${name}: ${line.trim()}\n  check-workflows.js does not know this kind of line. Add it there only if it follows the rules in docs/CI.md §2.`);
        }
    });
}

// Two pull requests that change the same place in a workflow can lose one of these.
for (const name of readdirSync(SCRIPT_DIR).filter(name => /^(?:check|run)-.*\.js$/.test(name))) {
    const step = new RegExp(`^ +(?:- )?run: node tools/ci/${name}\\b`, "m");
    if (!workflows.some(([, text]) => step.test(text))) problems.push(`tools/ci/${name}: no workflow runs it.`);
}

for (const folder of readdirSync(join(SCRIPT_DIR, ".."))) {
    const lock = join(SCRIPT_DIR, "..", folder, "package-lock.json");
    if (!existsSync(lock)) continue;
    for (const [path, { resolved, integrity }] of Object.entries(JSON.parse(readFileSync(lock, "utf8")).packages)) {
        const address = `https://registry.npmjs.org/${path.split("node_modules/").at(-1)}/-/`;
        if (path && !(integrity && resolved?.startsWith(address))) problems.push(`tools/${folder}/package-lock.json: ${path} needs a checksum ("integrity") and an address that begins with ${address}`);
    }
}

for (const problem of problems) console.error(`✗ ${problem}`);
console.log(problems.length ? `\n${problems.length} problem(s).` : "Workflows run only fixed versions, with read access and no secrets.");
process.exitCode = problems.length ? 1 : 0;
