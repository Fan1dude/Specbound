// Fetches a page for product-metadata: follows redirects by hand, so that each
// one is checked like the first address, and stops at the time and size limits.
// The check is passed in, so that index.test.ts can use a server of its own.

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB

export type Destination = { ok: true; url: URL } | { ok: false; reason: string };
type Page = { ok: true; html: string; finalHost: string } | { ok: false; reason: string };

export async function fetchHtml(
    startUrl: URL,
    validateDestination: (rawUrl: string, signal: AbortSignal) => Promise<Destination>,
    signal: AbortSignal
): Promise<Page> {
    try {
        return await followToPage(startUrl, validateDestination, signal);
    } catch {
        return { ok: false, reason: signal.aborted ? "timeout" : "blocked" };
    }
}

async function followToPage(
    startUrl: URL,
    validateDestination: (rawUrl: string, signal: AbortSignal) => Promise<Destination>,
    signal: AbortSignal
): Promise<Page> {
    let currentUrl = startUrl;

    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
        const response = await fetch(currentUrl.toString(), {
            redirect: "manual",
            signal,
            headers: { "User-Agent": "SpecboundBot/1.0 (+https://specboundapp.com)" }
        });

        // 5. Redirect handling — every hop is revalidated from scratch
        // (steps 1-4, 10 above) before being followed.
        if (response.status >= 300 && response.status < 400) {
            await response.body?.cancel();
            const location = response.headers.get("location");
            if (!location) return { ok: false, reason: "blocked" };

            let nextUrl: URL;
            try {
                nextUrl = new URL(location, currentUrl);
            } catch {
                return { ok: false, reason: "blocked" };
            }

            const revalidated = await validateDestination(nextUrl.toString(), signal);
            if (!revalidated.ok) return { ok: false, reason: revalidated.reason };

            currentUrl = revalidated.url;
            continue;
        }

        if (!response.ok) {
            return { ok: false, reason: "blocked" };
        }

        // 8. Content-Type.
        const contentType = response.headers.get("content-type") || "";
        if (!/^(text\/html|application\/xhtml\+xml)/i.test(contentType.trim())) {
            return { ok: false, reason: "unsupported" };
        }

        // 7. Response size cap — read the stream manually and abort once
        // the cap is exceeded, rather than buffering an unbounded body
        // first.
        const reader = response.body?.getReader();
        if (!reader) return { ok: false, reason: "blocked" };

        const chunks: Uint8Array[] = [];
        let totalBytes = 0;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            totalBytes += value.byteLength;
            if (totalBytes > MAX_RESPONSE_BYTES) {
                reader.cancel();
                return { ok: false, reason: "unsupported" };
            }
            chunks.push(value);
        }

        const html = new TextDecoder("utf-8").decode(concatUint8Arrays(chunks));
        return { ok: true, html, finalHost: currentUrl.hostname };
    }

    return { ok: false, reason: "blocked" }; // 6. redirect limit exceeded
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
}
