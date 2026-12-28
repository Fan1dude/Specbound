// 0062 over real local HTTP: nobody gets an account without what is required,
// and what they agreed to is kept.
//
// Needs a DISPOSABLE local stack with every migration applied. It creates only
// synthetic users. It refuses any non-loopback URL.
//
//   node supabase/tests/integration/sign_up_agreements.integration.mjs \
//        <project dir> <database container>

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, container] = process.argv.slice(2);
const isWindows = process.platform === "win32";
const statusText = execFileSync(
    isWindows ? process.env.ComSpec : "npx",
    [...(isWindows ? ["/d", "/s", "/c", "npx.cmd"] : []), "supabase", "status", "-o", "json"],
    { cwd: dir, stdio: ["ignore", "pipe", "ignore"] }
).toString();
const { API_URL: API, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(statusText.slice(statusText.indexOf("{")));
if (new URL(API).hostname !== "127.0.0.1") throw new Error("Refusing to run against a non-loopback API.");

let failures = 0;
function check(name, ok, detail = "") {
    if (!ok) failures++;
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` :: ${detail}`}`);
}
function sql(query) {
    const run = spawnSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: query });
    if (run.status !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString().trim();
}
async function http(path, token, body, method = "POST") {
    const response = await fetch(API + path, {
        method,
        headers: { apikey: token === SERVICE_ROLE_KEY ? token : ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: body && JSON.stringify(body)
    });
    const text = await response.text();
    return { status: response.status, ok: response.ok, json: text ? JSON.parse(text) : null, text };
}
const address = () => `agree-${crypto.randomUUID()}@example.test`;
const signUp = (data, email = address()) => http("/auth/v1/signup", ANON_KEY, { email, password: "Synthetic-Test-1!", data });
const exists = email => sql(`select count(*) from auth.users where email = '${email}'`) !== "0";

// What the website sends has to be what the database asks for.
const config = readFileSync(join(dir, "js", "config", "agreements.js"), "utf8");
const { SIGN_UP_STATEMENTS: ALL } = await import(`data:text/javascript,${encodeURIComponent(config)}`);
check("the website and the database name the same versions",
    sql("select jsonb_object_agg(document, version) = '" + JSON.stringify(ALL) + "' from public.required_agreements") === "t", JSON.stringify(ALL));

for (const [name, data] of [
    ["no answers at all", undefined],
    ["no answer about the age", { agreed: { us_resident: ALL.us_resident } }],
    ["no answer about the country", { agreed: { age_13: ALL.age_13 } }],
    ["an older version", { agreed: { ...ALL, age_13: "2020-01-01" } }],
    ["yes instead of a version", { agreed: { age_13: true, us_resident: true } }],
    ["a list", { agreed: Object.values(ALL) }],
    ["a text", { agreed: "everything" }]
]) {
    const email = address();
    const answer = await signUp(data, email);
    check(`${name}: no account`, !answer.ok && !exists(email), answer.text);
}
check("a day that never existed is no version", sql(`select string_agg(version, ',') from public.valid_agreements('{"age_13": "2026-13-01", "us_resident": "2026-02-31", "terms": "2026-02-31", "privacy": "2026-02-28"}')`) === "2026-02-28");
check("nor can one be required: nobody could sign up", sql(`do $$ begin
    insert into public.required_agreements values ('terms', '2026-02-31');
    raise exception 'accepted';
exception when check_violation then null; end $$; select 'refused'`) === "refused");
const invited = address();
const admin = await http("/auth/v1/admin/users", SERVICE_ROLE_KEY, { email: invited, password: "Synthetic-Test-1!", email_confirm: true });
check("the server's own key does not get around it either", !admin.ok && !exists(invited), admin.text);

const person = (await signUp({ agreed: { ...ALL, terms: "9999-01-01", other: "2026-01-01" } })).json;
const own = token => http("/rest/v1/agreements?select=document,version,agreed_at&order=document", token, undefined, "GET");
let kept = (await own(person.access_token)).json;
check("with every answer there is an account", Boolean(person.access_token));
check("what was agreed to is kept, and nothing that cannot be", kept.map(row => `${row.document} ${row.version}`).join() ===
    Object.entries(ALL).sort().map(entry => entry.join(" ")).join(), JSON.stringify(kept));
check("and when", kept.every(row => Math.abs(new Date(row.agreed_at) - Date.now()) < 600_000));

const other = (await signUp({ agreed: ALL })).json;
check("nobody sees what somebody else agreed to",
    (await http(`/rest/v1/agreements?user_id=eq.${person.user.id}`, other.access_token, undefined, "GET")).json.length === 0);
check("it cannot be written or removed directly",
    !(await http("/rest/v1/agreements", person.access_token, { user_id: person.user.id, document: "terms", version: "2026-01-01" })).ok
    && !(await http(`/rest/v1/agreements?user_id=eq.${person.user.id}`, person.access_token, undefined, "DELETE")).ok
    && (await own(person.access_token)).json.length === 2);
await http("/auth/v1/user", person.access_token, { data: { agreed: null } }, "PUT");
check("changing the details of the account changes nothing here", (await own(person.access_token)).json.length === 2);

// The Terms are published, and changed later.
const agree = documents => http("/rest/v1/rpc/agree", person.access_token, { p_agreed: documents });
try {
    for (const impossible of [{ other: "2026-01-01" }, { terms: "9999-01-01" }, { terms: "soon" }, { terms: "2026-01-01", other: "2026-01-01" }]) {
        check(`nobody can agree to ${JSON.stringify(impossible)}`, !(await agree(impossible)).ok);
    }
    sql("insert into public.required_agreements values ('terms', '2026-01-01'), ('privacy', '2026-01-01')");
    check("once the Terms are published, a new account needs them", !(await signUp({ agreed: ALL })).ok
        && (await signUp({ agreed: { ...ALL, terms: "2026-01-01", privacy: "2026-01-01" } })).ok);
    check("an older account can agree to them, also twice", (await agree({ terms: "2026-01-01", privacy: "2026-01-01" })).ok
        && (await agree({ terms: "2026-01-01" })).ok && (await own(person.access_token)).json.length === 4);
    sql("update public.required_agreements set version = '2026-02-01' where document = 'terms'");
    const late = await agree({ terms: "2026-01-01" });
    check("agreeing to the version of before is refused, and says why", !late.ok && late.json.message.includes("Reload the page"), late.text);
    // The website has a new text, and the database does not know it yet.
    check("a newer version than the required one stops nobody", (await agree({ privacy: "2026-03-01" })).ok
        && (await signUp({ agreed: { ...ALL, terms: "2026-02-01", privacy: "2026-03-01" } })).ok);
    sql(`delete from public.agreements where user_id = '${person.user.id}' and version = '2026-03-01'`);
    check("both versions are kept", (await agree({ terms: "2026-02-01" })).ok && (await own(person.access_token)).json.length === 5);
    for (const nothing of [{}, [], null, "terms", { terms: null }]) {
        check(`${JSON.stringify(nothing)} is no agreement`, !(await agree(nothing)).ok);
    }
} finally {
    sql("delete from public.required_agreements where document in ('terms', 'privacy')");
}

sql(`delete from auth.users where id = '${person.user.id}'`);
check("it goes with the account", sql(`select count(*) from public.agreements where user_id = '${person.user.id}'`) === "0");

process.exitCode = failures ? 1 : 0;
