// 0066 and the Edge Function product-metadata together, over real local HTTP.
// No shop is contacted: the only address asked for is this computer's own, which
// the function refuses.
//
// Needs a DISPOSABLE local stack with every migration applied and the functions
// served. It creates one synthetic user. It refuses any non-loopback URL.
//
//   node supabase/tests/integration/product_lookup.integration.mjs \
//        <project dir> <database container>
import { execFileSync, spawnSync } from "node:child_process";

const [dir, container] = process.argv.slice(2);
const isWindows = process.platform === "win32";
const statusText = execFileSync(
    isWindows ? process.env.ComSpec : "npx",
    [...(isWindows ? ["/d", "/s", "/c", "npx.cmd"] : []), "supabase", "status", "-o", "json"],
    { cwd: dir, stdio: ["ignore", "pipe", "ignore"] }
).toString();
const { API_URL: API, ANON_KEY } = JSON.parse(statusText.slice(statusText.indexOf("{")));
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
async function post(path, token, body) {
    const response = await fetch(API + path, {
        method: "POST",
        headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body)
    });
    return { status: response.status, text: await response.text() };
}

const agreed = JSON.parse(sql("select jsonb_object_agg(document, version) from public.required_agreements"));
const account = JSON.parse((await post("/auth/v1/signup", ANON_KEY,
    { email: `lookup-${crypto.randomUUID()}@example.test`, password: "Synthetic-Test-1!", data: { agreed } })).text);
const look = () => post("/functions/v1/product-metadata", account.access_token, { url: "http://127.0.0.1/" });
const counted = () => sql(`select writes from public.write_counts where user_id = '${account.user.id}' and kind = 'product_lookup'`);

try {
    let answer = await look();
    check("this computer's own address is refused", answer.text === '{"error":"blocked"}', `${answer.status} ${answer.text}`);
    check("and the lookup is counted", counted() === "1", counted());

    sql(`update public.write_counts set writes = 100 where user_id = '${account.user.id}'`);
    answer = await look();
    check("after a hundred in an hour there is no lookup", answer.text === '{"error":"rate_limited"}', `${answer.status} ${answer.text}`);

    answer = await post("/functions/v1/product-metadata", ANON_KEY, { url: "http://127.0.0.1/" });
    check("nor without an account", answer.status === 401, `${answer.status} ${answer.text}`);
} finally {
    sql(`delete from auth.users where id = '${account.user.id}'`);
}

process.exitCode = failures ? 1 : 0;
