// Serves a folder over plain HTTP, for the checks that need a browser.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

const MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webmanifest": "application/manifest+json",
    ".json": "application/json",
    ".xml": "application/xml",
    ".txt": "text/plain; charset=utf-8",
    ".ico": "image/x-icon"
};

// change(path, data) may return something else to send than what is in the file.
export function startServer(root, change = (path, data) => data) {
    const server = createServer(async (req, res) => {
        try {
            const filePath = join(root, decodeURIComponent(req.url.split("?")[0]));
            if (!filePath.startsWith(root)) {
                res.writeHead(403);
                res.end();
                return;
            }
            const data = change(filePath, await readFile(filePath));
            res.writeHead(200, { "Content-Type": MIME_TYPES[extname(filePath)] ?? "application/octet-stream" });
            res.end(data);
        } catch {
            res.writeHead(404);
            res.end("Not found");
        }
    });
    return new Promise((resolve) => server.listen(0, () => resolve(server)));
}
