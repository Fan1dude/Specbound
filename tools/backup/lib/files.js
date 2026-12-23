import { createHash } from "node:crypto";
import { cli, jsonIn } from "./database.js";
import { hide, Problem } from "./util.js";

const AT_ONCE = 6;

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

function request({ url, key }, method, path, { headers, body } = {}) {
    // Only the old keys are tokens that may also be sent as "Bearer".
    const auth = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
    return fetch(`${url}/storage/v1/object/${path}`, { method, headers: { ...auth, ...headers }, body, redirect: "error", signal: AbortSignal.timeout(300_000) })
        .catch(error => { throw new Problem(`Storage: no answer (${error.cause?.code ?? error.name})`); });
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

// Every file's content, or null for one that Storage does not have or cannot serve.
export function download(access, files) {
    return each(files, async file => {
        const response = await request(access, "GET", `authenticated/${pathOf(file)}`);
        const body = Buffer.from(await response.arrayBuffer());
        if (response.ok) return body;
        if (response.status === 404 || (response.status === 400 && /"(statusCode|code)":"?(404|NoSuchKey|InvalidKey)/.test(body))) return null;
        throw new Problem(`Storage: a file could not be read (${response.status})`);
    });
}

export function upload(access, files, contents) {
    return each(files, async (file, index) => {
        if (!contents[index]) return;
        const response = await request(access, "POST", pathOf(file), {
            headers: { "content-type": file.type ?? "application/octet-stream", "cache-control": file.cache ?? "no-cache", "x-upsert": "true" }, body: contents[index]
        });
        if (!response.ok) throw new Problem(`Storage: a file could not be written (${response.status})`);
    });
}
