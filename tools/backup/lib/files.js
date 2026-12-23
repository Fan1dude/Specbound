import { createHash } from "node:crypto";
import { cli, jsonIn } from "./database.js";
import { hide, Problem } from "./util.js";

const AT_ONCE = 6, TRIES = 3;

// A server key, because no user may read every file. It is kept in memory only.
export async function storageAccess(place) {
    if (place.local) {
        const { API_URL, SECRET_KEY, SERVICE_ROLE_KEY } = jsonIn(await cli("Local stack", ["status", "--output-format", "json"], { cwd: place.cwd }));
        return { url: API_URL, key: hide(SECRET_KEY ?? SERVICE_ROLE_KEY) };
    }
    const { keys } = jsonIn(await cli("Storage key", ["projects", "api-keys", "--reveal", "--output-format", "json", ...place.flags]));
    // A key of its own can be withdrawn without affecting anything else. The legacy key is the last resort.
    const found = keys.find(k => k.type === "secret" && k.name === "backups") ?? keys.find(k => k.type === "secret") ?? keys.find(k => k.type === "legacy" && k.name === "service_role");
    if (!found?.api_key) throw new Problem("Storage key: this sign-in may not see a server key.");
    return { url: place.url, key: hide(found.api_key) };
}

async function request({ url, key }, method, path, { headers, body } = {}) {
    // Only the old keys are tokens that may also be sent as "Bearer".
    const auth = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
    for (let attempt = 1; ; attempt++) {
        let answer;
        try {
            const response = await fetch(`${url}/storage/v1/object/${path}`, { method, headers: { ...auth, ...headers }, body, redirect: "error", signal: AbortSignal.timeout(300_000) });
            answer = { ok: response.ok, status: response.status, data: Buffer.from(await response.arrayBuffer()) };
        } catch (error) {
            answer = { ok: false, status: error.cause?.code ?? error.name }; // The connection broke, for example.
        }
        // After five minutes without an answer, waiting for the same twice more would only hold up everything else.
        if (attempt === TRIES || answer.status === "TimeoutError" || (answer.status < 500 && answer.status !== 429)) return answer;
        await new Promise(done => setTimeout(done, attempt * 1000));
    }
}

const pathOf = file => [file.bucket, ...file.name.split("/")].map(encodeURIComponent).join("/");

async function each(files, work) {
    const queue = files.entries(), results = [];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (const [index, file] of queue) results[index] = await work(file, index);
    }));
    return results;
}

// True if these bytes are what the database says the file holds. The tag of a file uploaded in parts is no MD5.
export function matches(file, data) {
    const md5 = /^"?([0-9a-f]{32})"?$/.exec(file.etag ?? "")?.[1];
    return (file.size === null || data.length === file.size) && (!md5 || createHash("md5").update(data).digest("hex") === md5);
}

// Both return Storage's answer for each file and go on after one that fails. Otherwise a single file could stop every
// backup or every restore, and any user can make one that Storage will not take back: they choose its type.
export function download(access, files) {
    return each(files, async file => {
        const { ok, status, data } = await request(access, "GET", `authenticated/${pathOf(file)}`);
        return { status, data: ok ? data : null };
    });
}

export function upload(access, files, contents) {
    return each(files, async (file, index) => contents[index] && request(access, "POST", pathOf(file), {
        headers: { "content-type": file.type ?? "application/octet-stream", "cache-control": file.cache ?? "no-cache", "x-upsert": "true" }, body: contents[index]
    }));
}
