// Milestone 23 — supabase/functions/product-metadata
//
// Best-effort product metadata extraction for the Setup-inventory
// link-assisted entry flow. See
// docs/milestones/MILESTONE_23_SETUP_INVENTORY_SEARCH_SPECIFICATION.md
// §5 for the full design rationale — this file implements exactly that
// spec, in the same order the twelve SSRF checks are documented there.
//
// Never fetches arbitrary retailer HTML on the browser's behalf without
// going through every check below first, never returns raw HTML, never
// executes page script (there is no headless browser anywhere in this
// function — extraction is regex/JSON-based text parsing only), and
// never requires success: every failure path returns the same generic
// { error } shape the client already treats as "fall back to manual
// entry."

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { publishableKey } from "../_shared/apiKeys.ts";
import { fetchHtml, type Destination } from "./fetchHtml.ts";
import {
    ALLOWED_RETAILER_DOMAINS,
    ipv4ToInt,
    isPrivateOrReservedIPv4,
    isPrivateOrReservedIPv6,
    getRegistrableDomain,
    extractMetadata
} from "./lib.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const PUBLISHABLE_KEY = publishableKey();

// For everything the shop does: redirects, the lookups of their names, and the
// whole page. A shop that answers slowly cannot hold this function for longer.
const TIME_LIMIT_MS = 10_000;

const CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" }
    });
}

// Only the hostname and outcome are ever logged — never the full URL,
// which may carry tracking/session query parameters (spec §5.2 item 11).
function logOutcome(hostname: string, outcome: string) {
    console.log(`${hostname}: ${outcome}`);
}

// --- SSRF destination checks (spec §5.2, steps 1-5) ----------------------
// ipv4ToInt / isPrivateOrReservedIPv4 / isPrivateOrReservedIPv6 /
// getRegistrableDomain are pure and live in ./lib.ts (imported above) so
// index.test.ts can exercise them without Deno.resolveDns or network
// access. Only the genuinely I/O-dependent DNS lookup stays here.

async function resolvesToBlockedAddress(hostname: string, signal: AbortSignal): Promise<boolean> {
    const lower = hostname.toLowerCase();
    if (lower === "localhost" || lower.endsWith(".localhost")) return true;

    // A bare IP literal in the URL — check it directly without a DNS
    // lookup (Deno.resolveDns on a literal IP is unreliable across
    // record types).
    if (ipv4ToInt(hostname) !== null) return isPrivateOrReservedIPv4(hostname);
    if (hostname.includes(":")) return isPrivateOrReservedIPv6(hostname);

    try {
        const [aRecords, aaaaRecords] = await Promise.all([
            Deno.resolveDns(hostname, "A", { signal }).catch(() => [] as string[]),
            Deno.resolveDns(hostname, "AAAA", { signal }).catch(() => [] as string[])
        ]);

        if (aRecords.length === 0 && aaaaRecords.length === 0) return true; // unresolvable — never fetch blind

        return (
            aRecords.some(isPrivateOrReservedIPv4) ||
            aaaaRecords.some(isPrivateOrReservedIPv6)
        );
    } catch {
        return true; // DNS failure — fail closed, never fetch blind
    }
}

async function validateDestination(rawUrl: string, signal: AbortSignal): Promise<Destination> {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return { ok: false, reason: "invalid" };
    }

    // 1. Scheme.
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { ok: false, reason: "invalid" };
    }

    // 2. Credentials in the URL.
    if (parsed.username || parsed.password) {
        return { ok: false, reason: "invalid" };
    }

    // 3. Port — only the scheme default, or none explicit.
    const defaultPort = parsed.protocol === "https:" ? "443" : "80";
    if (parsed.port && parsed.port !== defaultPort) {
        return { ok: false, reason: "invalid" };
    }

    // 4. Destination check (localhost/loopback/link-local/private/reserved).
    if (await resolvesToBlockedAddress(parsed.hostname, signal)) {
        return { ok: false, reason: "blocked" };
    }

    // 10. Retailer allowlist.
    if (!ALLOWED_RETAILER_DOMAINS.has(getRegistrableDomain(parsed.hostname))) {
        return { ok: false, reason: "unsupported" };
    }

    return { ok: true, url: parsed };
}

// --- Metadata extraction (spec §5.3) is pure text parsing with no script
// execution or DOM construction — lives in ./lib.ts (imported above as
// extractMetadata) alongside the JSON-LD/Open Graph/title-tag parsers so
// index.test.ts can exercise it against local HTML fixtures.

// --- Handler --------------------------------------------------------------

Deno.serve(async req => {
    if (req.method === "OPTIONS") {
        return new Response(null, { headers: CORS_HEADERS });
    }

    if (req.method !== "POST") {
        return jsonResponse({ error: "invalid" }, 405);
    }

    // Auth required — verified against the request's own JWT, never the
    // anon key alone (spec §5.1, §7 RLS/grants section — no service-role
    // key appears anywhere in this function or in browser code).
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
        return jsonResponse({ error: "auth_required" }, 401);
    }

    const supabaseClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
        global: { headers: { Authorization: authHeader } }
    });

    const { data: userData, error: authError } = await supabaseClient.auth.getUser();
    if (authError || !userData?.user) {
        return jsonResponse({ error: "auth_required" }, 401);
    }

    let body: { url?: unknown };
    try {
        body = await req.json();
    } catch {
        return jsonResponse({ error: "invalid" }, 400);
    }

    if (typeof body.url !== "string" || !body.url.trim()) {
        return jsonResponse({ error: "invalid" }, 400);
    }

    // 12. Counted in the database, in this person's own name (0066). Without an
    // answer there is no lookup.
    const { data: isAllowed, error: countError } = await supabaseClient.rpc("count_product_lookup");
    if (countError) {
        logOutcome("-", "not counted");
        return jsonResponse({ error: "blocked" }, 200);
    }
    if (isAllowed !== true) {
        return jsonResponse({ error: "rate_limited" }, 200);
    }

    const signal = AbortSignal.timeout(TIME_LIMIT_MS);
    const destination = await validateDestination(body.url.trim(), signal);
    if (!destination.ok) {
        logOutcome(safeHostnameForLog(body.url), `rejected(${destination.reason})`);
        return jsonResponse({ error: destination.reason }, 200);
    }

    const fetchResult = await fetchHtml(destination.url, validateDestination, signal);
    if (!fetchResult.ok) {
        logOutcome(destination.url.hostname, `rejected(${fetchResult.reason})`);
        return jsonResponse({ error: fetchResult.reason }, 200);
    }

    const metadata = extractMetadata(fetchResult.html, fetchResult.finalHost);
    logOutcome(fetchResult.finalHost, "ok");

    return jsonResponse({
        title: metadata.title,
        retailerName: metadata.retailerName,
        priceCents: metadata.priceCents,
        currency: metadata.currency
    });
});

function safeHostnameForLog(rawUrl: string): string {
    try {
        return new URL(rawUrl).hostname;
    } catch {
        return "invalid-url";
    }
}
