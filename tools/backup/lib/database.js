import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { hide, Problem, rows, run, script } from "./util.js";

// Takes the dumps and hosts the restore test. Its major version must match the project's.
const IMAGE = "public.ecr.aws/supabase/postgres:17.6.1.158@sha256:99b1729aeb0bac314445024fc149fbd39306170b61dd50800ccf180327ab3459";
const LABEL = "specbound-backup";
const LIMIT = 10_800; // seconds that a container may live

// Schemas that Supabase creates and updates itself. Every other schema is Specbound's and is backed up, so a new one
// is included without a change here. From auth and storage only the rows, policies and Specbound's triggers are used.
const PLATFORM = ["information_schema", "_analytics", "_realtime", "_supavisor", "auth", "cron", "dbdev", "etl", "extensions",
    "graphql", "graphql_public", "net", "pgbouncer", "pgmq", "pgsodium", "pgsodium_masks", "pgtle", "realtime", "repack",
    "storage", "supabase_functions", "tiger", "tiger_data", "topology", "vault"];

const SKIPPED = [
    // Open sessions and one-time codes. Useless after a restore, when everyone signs in again, and a way into
    // accounts for whoever gets hold of a backup.
    ...["sessions", "refresh_tokens", "mfa_amr_claims", "mfa_challenges", "flow_state", "one_time_tokens", "saml_relay_states",
        "oauth_authorizations", "oauth_client_states", "webauthn_challenges", "audit_log_entries"].map(t => `auth.${t}`),
    // Supabase's own bookkeeping. A restored project keeps its own.
    "auth.schema_migrations", "auth.instances", "storage.migrations", "storage.buckets_vectors", "storage.vector_indexes",
    "storage.s3_multipart_uploads", "storage.s3_multipart_uploads_parts"
];

const list = names => `{${names.join(",")}}`;

export const docker = (step, args, options) => run(step, "docker", args, options);

// A scheduled run that was missed starts right after someone signs in, and Docker may take minutes to do the same.
export async function waitForDocker(say, until = Date.now() + 600_000) {
    for (let asked = 0; ; asked++) {
        try {
            return await docker("Docker", ["version"], { explain: true, timeout: 30_000 });
        } catch (error) {
            if (Date.now() > until || /could not start/.test(error.message)) throw error; // Or it is not installed at all.
            if (!asked) say("Docker is not running yet. Waiting for it, up to ten minutes");
            await new Promise(done => setTimeout(done, 5000));
        }
    }
}

// Instead of the CLI's own sign-in, which can do far more than a backup needs.
let token;
export const useToken = value => { token = hide(value); };

export function cli(step, args, options = {}) {
    const suffix = { win32: "windows", darwin: "darwin", linux: "linux" }[process.platform];
    let binary;
    try {
        const packed = createRequire(import.meta.url).resolve(`@supabase/cli-${suffix}-${process.arch}/package.json`);
        binary = join(dirname(packed), "bin", process.platform === "win32" ? "supabase.exe" : "supabase");
    } catch {
        throw new Problem("The Supabase CLI is not installed here. Run `npm ci` in this folder first.");
    }
    return run(step, binary, [...args, "--agent", "no"], { explain: "json", ...options, env: { SUPABASE_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1", ...token && { SUPABASE_ACCESS_TOKEN: token }, ...options.env } });
}

export function jsonIn(output) {
    const text = output.toString();
    return JSON.parse(text.slice(text.search(/[[{]/)));
}

// How to reach the project. `source` is a project ref, or local:<full path> for a stack on this computer.
export function locate(source) {
    if (/^[a-z]{20}$/.test(source)) return { ref: source, flags: [`--remote=${source}`], url: `https://${source}.supabase.co` };
    const folder = source?.startsWith("local:") ? source.slice(6) : "";
    if (isAbsolute(folder) && existsSync(join(folder, "supabase"))) return { local: true, flags: [], cwd: folder };
    throw new Problem("The project must be given as its ref, or as local:<full path> of a local stack.");
}

// A dry run signs in with the CLI's saved login, gets a temporary database login and prints it without dumping
// anything. The CLI's own dump is not used: its container keeps a log, which would put the data on disk unencrypted.
async function connection(place) {
    const printed = (await cli("Database login", ["db", "dump", "--dry-run", "--data-only", ...place.flags], { cwd: place.cwd })).toString();
    const env = {};
    for (const key of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"]) {
        env[key] = printed.match(new RegExp(`^export ${key}="([\\w.:/+=~-]+)"$`, "m"))?.[1];
        if (!env[key]) throw new Problem(`Database login: the Supabase CLI did not print a usable ${key}.`);
    }
    hide(env.PGPASSWORD);
    // Never talk to a server that cannot prove it is Supabase's.
    return { ...env, PGCONNECT_TIMEOUT: "20", ...place.local ? { PGSSLMODE: "disable" } : { PGSSLMODE: "verify-full", PGSSLROOTCERT: "/work/ca.pem" } };
}

// A container that exists only for one piece of work, with no log and no disk. It ends when its input closes, and that
// happens as soon as this program ends, even if it was killed. So nothing readable stays behind.
async function withContainer(args, first, work) {
    const name = `${LABEL}-${randomBytes(6).toString("hex")}`;
    if (!(await docker("Docker", ["image", "ls", "--quiet", IMAGE.split("@")[0]], { explain: true })).length) {
        await docker("Download of the Postgres image", ["pull", "--quiet", IMAGE], { explain: true, timeout: 1_800_000 });
    }
    const life = await docker("Container start", ["run", "--interactive", "--rm", "--name", name, "--label", LABEL, "--log-driver", "none", "--no-healthcheck",
        "--tmpfs", "/work:mode=0700", "--tmpfs", "/tmp", ...args, "--entrypoint", "sh", IMAGE, "-c", `${first} echo ready; exec timeout ${LIMIT} cat`], { explain: true, stay: true });
    try {
        return await work({
            write: (file, data) => docker(`Writing ${file}`, ["exec", "-i", name, "sh", "-c", `umask 077; cat > /work/${file}`], { input: data }),
            read: file => docker(`Reading ${file}`, ["exec", name, "cat", `/work/${file}`]),
            exec: (step, line, options) => docker(step, ["exec", "-i", name, ...line], options)
        });
    } finally {
        life.stdin.end();
        await docker("Container removal", ["rm", "--force", name]).catch(() => {});
    }
}

const AUTHORITY = new URL("../supabase-ca.pem", import.meta.url);
// The CLI's own container uses the host network too, so whatever the CLI can reach, this can.
const REMOTE = ["--network", "host"];
const settings = env => Object.entries(env).map(([key, value]) => `export ${key}='${value}'\n`).join("");
const LISTS = { PLATFORM: list(PLATFORM), SKIPPED: list(SKIPPED) };
// Right before it is needed, because the login expires within minutes.
const signIn = async (box, place) => box.write("env", settings({ ...await connection(place), ...LISTS }));

// The server gave its time at some moment between the other two. A dump can take many minutes.
export const clockIsOff = (server, before, after) => server < before - 600_000 || server > after + 600_000;

// These lists come through a pipe. If part of one got lost there, nothing would notice before a real restore needs it.
export function checkLists(files, count) {
    for (const [name, lines] of [["files.jsonl", count], ["buckets.json", 1], ["again.json", 1]]) {
        if (rows(files[name]).length !== lines) throw new Problem(`Reading ${name}: part of it is missing`);
    }
}

// Reads the whole database at one moment. Returns the SQL files and what is needed to check them.
export function dump(place, ca = AUTHORITY) {
    return withContainer(REMOTE, "", async box => {
        await box.write("ca.pem", readFileSync(ca));
        for (const file of ["fingerprint.sql", "before-schema.sql"]) await box.write(file, script(file));
        await signIn(box, place);
        const before = Date.now();
        await box.exec("Database dump", ["bash", "-s"], { input: script("dump.sh"), explain: true, timeout: 900_000 });
        const files = {};
        for (const file of ["schema.sql", "data.sql", "managed.sql", "platform.sql", "fingerprint.json", "files.jsonl", "buckets.json", "again.json", "time"]) files[file] = await box.read(file);
        const [seconds, migration, count] = files.time.toString().trim().split("|");
        checkLists(files, Number(count));
        if (clockIsOff(seconds * 1000, before, Date.now())) throw new Problem("This computer's clock is more than ten minutes off. Correct it first: backups are kept and deleted by date.");
        return { files, migration, time: new Date(seconds * 1000) };
    });
}

// How fingerprint.sql marks what is not in a backup.
export const BY_HAND = /^by hand: /;

// What differs between two fingerprints, as readable names. A table that could not be read is not in the backup.
export function differences(source, copy) {
    const unread = key => /^unreadable/.test(source[key]);
    return [...new Set([...Object.keys(source), ...Object.keys(copy)])].filter(key => source[key] !== copy[key] || unread(key)).sort()
        .map(key => `${key} (${unread(key) ? source[key] : !(key in copy) ? "missing" : key in source ? "different" : "extra"})`);
}

// Rebuilds the database from a backup's own files and returns every difference from what was recorded at the source.
export function testRestore(files) {
    const password = randomBytes(16).toString("hex"); // Postgres wants one, but nothing can connect to it.
    return withContainer(["--network", "none", "--tmpfs", "/var/lib/postgresql/data", "--env", `POSTGRES_PASSWORD=${password}`],
        "docker-entrypoint.sh postgres -D /etc/postgresql > /dev/null 2>&1 &", async box => {
        await box.write("env", settings(LISTS));
        await box.write("fingerprint.sql", script("fingerprint.sql"));
        for (const file of ["platform.sql", "schema.sql", "data.sql", "managed.sql"]) await box.write(file, files[file]);
        // It listens on TCP only once its first setup is over.
        await box.exec("Start of the test database", ["sh", "-c", "for i in $(seq 90); do pg_isready -q -h 127.0.0.1 && exit; sleep 1; done; exit 1"]);
        await box.exec("Restore test", ["bash", "-s"], { input: script("restore-test.sh"), explain: true, timeout: 900_000 });
        return differences(JSON.parse(files["fingerprint.json"]), JSON.parse(await box.read("restored.json"))).filter(name => !BY_HAND.test(name));
    });
}

// Fills a new, empty project. `upload` runs in between, because the files need their buckets first and change their
// rows. Returns every difference from the source, but not what only the newer project has of Supabase's own.
export function restoreInto(place, files, upload, ca = AUTHORITY) {
    return withContainer(REMOTE, "", async box => {
        await box.write("ca.pem", readFileSync(ca));
        await box.write("fingerprint.sql", script("fingerprint.sql"));
        for (const file of ["schema.sql", "data.sql", "managed.sql", "files.jsonl", "buckets.json"]) await box.write(file, files[file]);
        const step = (name, part) => box.exec(name, ["bash", "-s", part], { input: script("restore.sh"), explain: true, timeout: 900_000 });
        await signIn(box, place);
        await step("Restore of the database", "database"); // All of it, or nothing.
        try {
            await upload();
            await signIn(box, place);
            await step("Restore of the file records", "files");
        } catch (error) {
            if (!(error instanceof Problem)) throw error;
            throw new Problem(`${error.message}. The new project is now half filled. Delete it and start again with another one.`);
        }
        return differences(JSON.parse(files["fingerprint.json"]), JSON.parse(await box.read("restored.json")))
            .filter(name => !/^(extension|(rows|row security) (auth|storage)\.).* \(extra\)$/.test(name));
    });
}
