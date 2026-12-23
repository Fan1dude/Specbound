import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { cli, jsonIn } from "./database.js";
import { hide, Problem } from "./util.js";

const AT_ONCE = 6, TRIES = 3;
const PATIENCE = 300_000; // milliseconds for one request
const MOST = 1_000_000_000; // bytes to read in one run, because all of it is held in memory
const LATE = "no answer in time", LONGER = "longer than recorded";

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

// Not fetch: whoever uploads a file can label it as compressed, and fetch would unpack it. A few kilobytes can stand for
// gigabytes. Here the bytes arrive as they are stored, and reading stops if there are more than there should be.
function ask(url, options, body, limit) {
    return new Promise((resolve, reject) => {
        const request = (url.startsWith("https:") ? https : http).request(url, options, response => {
            const status = response.statusCode, wanted = status === 200 && limit !== undefined, parts = [];
            let size = 0;
            response.on("data", part => {
                if (!wanted) return;
                size += part.length;
                if (size <= limit) return parts.push(part);
                resolve({ status: LONGER });
                request.destroy();
            });
            response.on("end", () => resolve({ status, data: wanted ? Buffer.concat(parts) : undefined })).on("error", reject);
        });
        request.on("error", reject).end(body);
    });
}

// Returns Storage's answer, or a word for why there is none.
async function request({ url, key }, method, path, { headers, body, limit, until = Infinity }) {
    // Only the old keys are tokens that may also be sent as "Bearer".
    const auth = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
    for (let attempt = 1; ; attempt++) {
        const signal = AbortSignal.timeout(Math.max(1, Math.min(PATIENCE, until - Date.now())));
        let answer;
        try {
            answer = await ask(`${url}/storage/v1/object/${path}`, { method, headers: { ...auth, ...headers }, signal }, body, limit);
        } catch (error) {
            answer = { status: signal.aborted ? LATE : error.code }; // The connection broke, for example.
        }
        // Waiting as long for the same twice more would only hold up everything else.
        if (attempt === TRIES || [LATE, LONGER].includes(answer.status) || (answer.status < 500 && answer.status !== 429)) return answer;
        await new Promise(done => setTimeout(done, attempt * 1000));
    }
}

// The slashes in a name are encoded too. Otherwise "a//b" would be taken for "a/b", and "a/../b" for "b": another file.
const pathOf = file => `${encodeURIComponent(file.bucket)}/${encodeURIComponent(file.name)}`;

// A server in between may unpack a file for whoever does not ask for it as it is stored.
const read = (access, file, limit, until) => request(access, "GET", `authenticated/${pathOf(file)}`, { headers: { "accept-encoding": file.encoding ?? "identity" }, limit, until });

async function each(files, work, order = () => 0) {
    const queue = [...files.entries()].sort(([, a], [, b]) => order(a, b)).values(), results = [];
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

// Both say for each file how it went (200 is fine) and go on after one that fails. Otherwise a single file could stop
// every backup or every restore, and any user can make one that Storage will not take back: they choose its type.
// The smallest come first, so that someone's few huge ones cannot use up the room or the time for everybody else's.
// `had` holds what was read before, in the same order as the files.
export function download(access, files, until, had = []) {
    let room = MOST - had.reduce((sum, data) => sum + (data?.length ?? 0), 0);
    return each(files, async (file, index) => {
        if (had[index]) return { status: 200, data: had[index] };
        if (file.size > room) return { status: "too much to read at once", data: null };
        room -= file.size;
        const { status, data = null } = await read(access, file, file.size ?? MOST / 10, until);
        return { status, data };
    }, (a, b) => a.size - b.size);
}

export function upload(access, files, contents) {
    return each(files, async (file, index) => {
        const content = contents[index];
        if (!content) return {};
        const sent = await request(access, "POST", pathOf(file), { body: content, headers: { "content-type": file.type ?? "application/octet-stream",
            "cache-control": file.cache ?? "no-cache", "x-upsert": "true", ...file.encoding && { "content-encoding": file.encoding } } });
        if (sent.status !== 200) return { status: sent.status };
        // Storage can accept a file and still keep something else: only the inside of a form, for example.
        const kept = await read(access, file, content.length);
        return { status: kept.data && !kept.data.equals(content) ? "kept differently" : kept.status };
    });
}
