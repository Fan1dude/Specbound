// supabase/functions/delete-account
//
// Self-service account deletion — the orchestration half. The
// transactional database work happens entirely inside
// public.self_delete_account(uuid) (migration 0054); this function's job is everything that RPC
// cannot do itself: verify the caller, request a short-lived deletion
// challenge, consume it via the RPC, then call Supabase Auth's Admin
// API (service-role only — never reachable from browser code) to
// actually remove the auth.users row, then best-effort clean up
// Storage. See docs/OPERATIONS.md §10.7/§10.8/§10.11/§10.14 for the
// underlying non-atomicity/recovery reasoning this function's
// sequencing mirrors.
//
// Security-review note: recent password reauthentication is verified
// entirely server-side in Postgres — request_account_deletion_challenge()
// (0049) checks the caller's own auth.jwt() -> 'amr' claim for a
// `password` entry within the last 5 minutes, a signal Supabase's own
// refresh-token grant does not touch (unlike the JWT's top-level `iat`,
// which DOES advance on every routine token refresh and was
// insufficient — see 0049's own header). This function does not decode
// or inspect the JWT for freshness at all; it only forwards the
// caller's own authenticated context to the two RPCs below, which do
// the real verification.
//
// Never exposes: the secret key itself (read once, see
// ../_shared/apiKeys.ts, never echoed anywhere), legal-hold status or existence
// (self_delete_account() already collapses that into the same generic
// error every other failure produces), raw database/Storage/Auth error
// text (every failure surfaces one of lib.ts's sanitized
// DeleteAccountErrorCode values only), or any detail about a user other
// than the verified caller.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { claimJob, describeError, fetchWithTimeout, processClaimedJob } from "../_shared/accountDeletionWorker.ts";
import { publishableKey, secretKey } from "../_shared/apiKeys.ts";
import { errorResponseBody, type DeleteAccountErrorCode } from "./lib.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const PUBLISHABLE_KEY = publishableKey();
// Never hardcoded, never logged, never returned in any response — read
// once, used only to construct adminClient below, which never leaves
// this server-side runtime.
const SECRET_KEY = secretKey();

// How long the user waits for their files to go before account-deletion-
// recovery takes over the rest.
const STORAGE_BUDGET_MS = 15_000;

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

function fail(code: DeleteAccountErrorCode, status: number): Response {
    return jsonResponse(errorResponseBody(code), status);
}

// Every internal exception is logged server-side only (hostname-style
// safe logging, matching product-metadata/index.ts's own
// logOutcome() convention) — never echoed to the client, which only
// ever receives one of lib.ts's sanitized codes.
function logInternal(stage: string, error: unknown) {
    console.error(`delete-account: ${stage} failed:`, describeError(error));
}

Deno.serve(async req => {
    if (req.method === "OPTIONS") {
        return new Response(null, { headers: CORS_HEADERS });
    }

    if (req.method !== "POST") {
        return fail("invalid_method", 405);
    }

    // Auth required — verified against the request's own JWT, never a
    // target id from the request body. There is no request-body field
    // anywhere in this function that could name a different user.
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
        return fail("auth_required", 401);
    }

    // User-authenticated client — carries the caller's own JWT, so
    // auth.uid() (and auth.jwt(), for the challenge RPC's own amr
    // check) resolve correctly inside both RPCs below, and their
    // security model (SECURITY DEFINER, deriving the target exclusively
    // from auth.uid()) applies exactly as it does for any other
    // authenticated client call. This client is never used for anything
    // requiring elevated privilege — see adminClient below for that.
    const userClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
        global: { headers: { Authorization: authHeader } }
    });

    const { data: userData, error: authError } = await userClient.auth.getUser();
    if (authError || !userData?.user) {
        return fail("auth_required", 401);
    }

    const userId = userData.user.id;

    // Recent reauthentication — enforced entirely server-side in
    // Postgres, against the caller's own verified `auth.jwt() -> 'amr'`
    // claim (0049_account_deletion_challenge.sql), never a client-
    // supplied flag and never a JWT field this function inspects
    // itself. The client is expected to have called
    // supabase.auth.signInWithPassword() immediately before this
    // request; if it didn't (or only a routinely-refreshed session is
    // presented), this RPC rejects outright regardless of what the
    // client claims — see this function's own header.
    let challengeToken: string;

    try {
        const { data, error } = await userClient.rpc("request_account_deletion_challenge");

        if (error) {
            logInternal("request_account_deletion_challenge", error);
            return fail("reauth_required", 401);
        }

        if (typeof data !== "string") {
            logInternal("request_account_deletion_challenge", new Error("missing/invalid token in response"));
            return fail("reauth_required", 401);
        }

        challengeToken = data;
    } catch (error) {
        logInternal("request_account_deletion_challenge", error);
        return fail("reauth_required", 401);
    }

    // Service-role client — constructed once, used only for the two
    // steps that genuinely require it (Auth Admin API, job-row updates
    // after this point, and Storage cleanup once the user's own session
    // is no longer reliable). Never receives the caller's own JWT.
    const adminClient = createClient(SUPABASE_URL, SECRET_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchWithTimeout }
    });

    // Everything after step 1 needs the secret key. If Supabase no longer
    // accepts it, stop here, while nothing has been deleted.
    try {
        const { error } = await adminClient.auth.admin.getUserById(userId);
        if (error) throw error;
    } catch (error) {
        logInternal("secret key check", error);
        return fail("internal_error", 500);
    }

    // --- Step 1: database preparation (transactional, inside the RPC) ---
    // Passes the just-issued challenge token, consumed atomically inside
    // this same RPC call (0049) before any other work happens — a
    // missing/expired/foreign/already-used token is rejected identically
    // to any other db_prep_failed cause here, never distinguished.
    let jobId: string;

    try {
        const { data, error } = await userClient.rpc("self_delete_account", {
            p_challenge_token: challengeToken
        });

        if (error) {
            logInternal("self_delete_account", error);
            return fail("db_prep_failed", 500);
        }

        const row = Array.isArray(data) ? data[0] : data;
        if (!row?.job_id) {
            logInternal("self_delete_account", new Error("missing job_id in response"));
            return fail("db_prep_failed", 500);
        }

        jobId = row.job_id;
    } catch (error) {
        logInternal("self_delete_account", error);
        return fail("db_prep_failed", 500);
    }

    // --- Step 2: Auth deletion, then files --------------------------------
    // Auth deletion is the point of no return. Success is reported once the
    // database confirms the auth.users row is gone, whatever happens to the
    // files: the job keeps track of those, and account-deletion-recovery
    // finishes them. If Auth deletion did not happen the job stays queued,
    // and the user, whose session still works, can also simply try again.
    let authDeleted = false;

    try {
        const workerId = crypto.randomUUID();
        const job = await claimJob(adminClient, workerId, jobId);

        if (job) {
            await processClaimedJob(
                adminClient, job, workerId, Date.now() + STORAGE_BUDGET_MS, logInternal,
                () => { authDeleted = true; }
            );
        }
    } catch (error) {
        logInternal("process_job", error);
    }

    return authDeleted
        ? jsonResponse({ success: true })
        : fail("auth_admin_failed", 500);
});
