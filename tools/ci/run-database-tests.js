// Runs the tests that need a database, on the local Supabase stack (Docker and
// the Supabase CLI):
//
//   node tools/ci/run-database-tests.js current
//       every supabase/tests/*.test.sql, then every supabase/tests/integration
//       test, on a new database with every migration
//   node tools/ci/run-database-tests.js upgrades
//       the *_legacy_upgrade tests, each on an older database that already
//       holds data when the later migrations arrive
//
// It ERASES that stack and everything in it. Every checkout and worktree of this
// repository on a computer shares one, so outside GitHub Actions this wants
// ERASE_LOCAL_STACK=yes. It never contacts a hosted project.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TESTS = join(ROOT, "supabase", "tests");
const PROJECT = readFileSync(join(ROOT, "supabase", "config.toml"), "utf8").match(/^project_id = "(.+)"/m)[1];
const DATABASE = `supabase_db_${PROJECT}`;

// The migration each upgrade test starts after, and the data it expects there.
const UPGRADES = {
    "migration_0020_0033_legacy_upgrade.test.sql": ["0019", "legacy_catalog_fixture.sql"],
    "migration_0042_legacy_upgrade.test.sql": ["0041", "legacy_build_status_fixture.sql"],
    "migration_0044_legacy_upgrade.test.sql": ["0043", "production_shaped_user_deletion_fks_fixture.sql"],
    "migration_0054_legacy_upgrade.test.sql": ["0053", "pre_0054_account_deletion_fixture.sql"],
    "migration_0056_legacy_upgrade.test.sql": ["0055", "pre_0056_draft_links_fixture.sql"],
    "migration_0057_legacy_upgrade.test.sql": ["0056", "pre_0057_view_history_fixture.sql"],
    "migration_0059_legacy_upgrade.test.sql": ["0058", "pre_0059_ownerless_profile_fixture.sql"],
    "migration_0067_legacy_upgrade.test.sql": ["0066", "pre_0067_production_columns_fixture.sql"]
};

function stop(message) {
    console.error(message);
    process.exit(1);
}

// The CLI would take a project's name or folder from this computer's settings or from a .env file, and then erase that
// project's stack instead. What it is told here counts for more.
const env = { ...process.env, SUPABASE_PROJECT_ID: PROJECT, SUPABASE_WORKDIR: ROOT };

function run(command, args, input) {
    const result = spawnSync(command, args, { cwd: ROOT, env, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ?? ""}` };
}

function supabase(...args) {
    console.log(`supabase ${args.join(" ")}`);
    const windows = process.platform === "win32";
    const { ok, output } = run(windows ? process.env.ComSpec : "npx", [...(windows ? ["/d", "/s", "/c", "npx.cmd"] : []), "supabase", ...args]);
    if (!ok) stop(`${output.split("\n").slice(-40).join("\n")}\nThis command failed, so the tests did not run.`);
}

const sql = file => run("docker", ["exec", "-i", DATABASE, "psql", "-U", "postgres", "-d", "postgres", "-Xq", "-v", "ON_ERROR_STOP=1", "-f", "-"], readFileSync(file));

// Some SQL tests report a failed check as a warning and carry on, so a file has
// passed only if it ended well, said PASS, and never said FAIL.
let failures = 0;
function judge(name, { ok, output }) {
    const checks = output.match(/(^|(NOTICE|INFO): +)PASS\b/gm)?.length ?? 0;
    const passed = ok && checks > 0 && !/(^|(NOTICE|INFO|WARNING|ERROR): +)FAIL/m.test(output);
    if (!passed) failures++;
    console.log(passed ? `pass  ${name} (${checks} checks)` : `FAIL  ${name}\n${output}`);
}

const [part] = process.argv.slice(2);
if (!["current", "upgrades"].includes(part)) stop("Say which tests to run: current or upgrades.");
if (!process.env.GITHUB_ACTIONS && process.env.ERASE_LOCAL_STACK !== "yes") {
    stop(`This erases the local Supabase stack "${PROJECT}" and everything in it. To go ahead, set ERASE_LOCAL_STACK=yes.`);
}

const files = readdirSync(TESTS).filter(name => name.endsWith(".test.sql")).sort();
const upgrades = files.filter(name => name.includes("_legacy_upgrade"));

if (part === "current") {
    // The functions get a throwaway secret and nothing else. A real setting,
    // such as an address for alerts, would let a test reach the outside world.
    const settings = join(ROOT, "supabase", "functions", ".env");
    if (!existsSync(settings)) writeFileSync(settings, `ACCOUNT_DELETION_RECOVERY_SECRET=${randomBytes(32).toString("hex")}\n`);
    if (!/^ACCOUNT_DELETION_RECOVERY_SECRET=\S+\s*$/.test(readFileSync(settings, "utf8"))) {
        stop("supabase/functions/.env may hold nothing but ACCOUNT_DELETION_RECOVERY_SECRET here. Move it away first.");
    }

    supabase("stop", "--no-backup");
    supabase("start", "-x", "realtime,imgproxy,mailpit,postgres-meta,studio,logflare,vector,supavisor");
    for (const name of files.filter(name => !upgrades.includes(name))) judge(name, sql(join(TESTS, name)));
    for (const name of readdirSync(join(TESTS, "integration")).filter(name => name.endsWith(".integration.mjs")).sort()) {
        judge(name, run(process.execPath, [join(TESTS, "integration", name), ROOT, DATABASE]));
    }
} else {
    supabase("stop", "--no-backup");
    supabase("db", "start");
    for (const name of upgrades) {
        if (!UPGRADES[name]) stop(`${name} is missing from the list in ${process.argv[1]}.`);
        const [version, fixture] = UPGRADES[name];
        supabase("db", "reset", "--local", "--no-seed", "--version", version);
        const loaded = sql(join(TESTS, "fixtures", fixture));
        if (!loaded.ok) stop(`${fixture} did not load:\n${loaded.output}`);
        supabase("migration", "up", "--local");
        judge(name, sql(join(TESTS, name)));
    }
}

console.log(failures ? `\n${failures} test file(s) failed.` : "\nAll test files passed.");
process.exitCode = failures ? 1 : 0;
