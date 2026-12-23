// supabase/functions/account-deletion-recovery
//
// Restricted, server-only worker that resumes unfinished
// public.account_deletion_jobs rows (0047) after the original
// delete-account Edge Function can no longer touch them — specifically
// the case its own header discloses as a real, previously-unaddressed
// gap: once auth.admin.deleteUser() has succeeded, the former user has
// no valid session, so delete-account can never be invoked again on
// their behalf to finish (or retry) Storage cleanup, or to retry Auth
// deletion itself if that step failed. This function exists ONLY to
// close that gap — it does nothing a normal user's session could ever
// trigger, and is never reachable through one.
//
// --- Security boundary, read this before changing anything below ---
//
// There is no concept of "the caller" here at all — this function is
// never invoked with a user's JWT, never calls userClient.auth.getUser(),
// and never derives anything from auth.uid(). The ONLY question this
// function's own authorization check answers is "does the caller know
// ACCOUNT_DELETION_RECOVERY_SECRET" — a long, random value set once via
// `supabase secrets set ACCOUNT_DELETION_RECOVERY_SECRET=<value>
// --project-ref <project-ref>` (see docs/DEPLOYMENT.md §8.2), read here
// only from Deno.env, compared in constant time
// (isAuthorizedRecoveryRequest(), lib.ts) against the `x-recovery-secret`
// request header, and never logged or echoed anywhere. A request
// missing that header, or presenting the wrong value, is rejected with a
// generic 401 before a single database call is made — including before
// the service-role client is even constructed.
//
// This is deliberately the ONLY gate, not a second layer on top of
// Supabase's normal `verify_jwt` Edge Function setting: this function's
// own supabase/config.toml entry sets `verify_jwt = false`, because
// requiring a valid Supabase Auth JWT here would be both unnecessary
// (this secret is a strictly stronger check — nothing about being a
// signed-in user, of any role, grants access) and actively misleading —
// it would suggest a signed-in user's session is a relevant credential
// for this function, when it is not.
//
// Underneath this gate, every RPC used here (migration 0054) is granted to
// `service_role` only, so getting past the secret check would still not let
// an `anon`/`authenticated` caller reach them.
//
// --- Invocation / scheduling ---
//
// Not invoked by any browser code, and not linked from anywhere in
// js/. Intended to run on an operator-controlled schedule, not
// on-demand from user activity. Two supported ways to trigger it, both
// documented in full in docs/DEPLOYMENT.md §8.2:
//
//   1. Supabase's own scheduled Cron (Postgres `pg_cron` + `pg_net`,
//      configured once in the Supabase dashboard's Database > Cron
//      Jobs, or via a migration using `cron.schedule()`), calling this
//      function's deployed URL via `net.http_post()` with the
//      `x-recovery-secret` header sourced from Supabase Vault — never
//      hardcoded into the scheduled job definition itself.
//   2. A manual, operator-run invocation (e.g. from a trusted machine,
//      never from this repository's own client code) — a `curl` command
//      with the secret entered directly at the command line, the same
//      "never through an intermediate file" posture docs/DEPLOYMENT.md
//      already requires for the service-role key itself.
//
// Safe to invoke concurrently or more often than scheduled: jobs are claimed
// with `FOR UPDATE SKIP LOCKED` and a lease, and every later step checks that
// this worker still holds the claim.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
    claimJob,
    describeError,
    type DeletionClient,
    fetchWithTimeout,
    type JobOutcome,
    processClaimedJob
} from "../_shared/accountDeletionWorker.ts";
import { isAuthorizedRecoveryRequest } from "./lib.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
// Never SUPABASE_SERVICE_ROLE_KEY by any other name, never hardcoded,
// never logged, never returned in any response — same posture as
// supabase/functions/delete-account/index.ts's own adminClient.
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// The one secret that gates this entire function — see this file's own
// header. Read once; never included in any response body or log line.
const RECOVERY_SECRET = Deno.env.get("ACCOUNT_DELETION_RECOVERY_SECRET");

// Jobs are claimed one at a time until none is due or time is up. The
// scheduled request waits 60 seconds, so stop starting work well before.
const RUN_BUDGET_MS = 40_000;
// One large job gets a slice, then goes behind the others in the queue.
const JOB_BUDGET_MS = 10_000;

function logInternal(stage: string, error: unknown) {
    console.error(`account-deletion-recovery: ${stage} failed:`, describeError(error));
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" }
    });
}

// Failed or overdue jobs need a person. This line is what a log alert should
// match; the counts are also in the response. See docs/OPERATIONS.md §10.16.
async function reportHealth(client: DeletionClient) {
    const { data, error } = await client.rpc("account_deletion_health", {});
    if (error) {
        logInternal("account_deletion_health", error);
        return null;
    }
    const health = (data as Record<string, unknown>[])?.[0] ?? null;
    if (health?.needs_attention) {
        console.error("ACCOUNT_DELETION_ALERT", JSON.stringify(health));
    }
    return health;
}

Deno.serve(async req => {
    if (req.method !== "POST") {
        return jsonResponse({ error: "invalid_method" }, 405);
    }

    // The one and only gate — see this file's own header. Fails closed,
    // touches no database or Auth Admin API call, before this point.
    const providedSecret = req.headers.get("x-recovery-secret");
    if (!isAuthorizedRecoveryRequest(providedSecret, RECOVERY_SECRET)) {
        return jsonResponse({ error: "unauthorized" }, 401);
    }

    const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchWithTimeout }
    });
    const workerId = crypto.randomUUID();
    const runDeadline = Date.now() + RUN_BUDGET_MS;
    const results: ({ jobId: string } & (JobOutcome | { phase: "unknown"; outcome: "error" }))[] = [];

    while (Date.now() < runDeadline) {
        let job;
        try {
            job = await claimJob(adminClient, workerId);
        } catch (error) {
            logInternal("claim_account_deletion_job", error);
            return jsonResponse({ error: "claim_failed" }, 500);
        }
        if (!job) break;

        try {
            const deadline = Math.min(runDeadline, Date.now() + JOB_BUDGET_MS);
            const outcome = await processClaimedJob(adminClient, job, workerId, deadline, logInternal);
            results.push({ jobId: job.job_id, ...outcome });
        } catch (error) {
            // Never let one job stop the others. Its claim expires.
            logInternal("processClaimedJob", error);
            results.push({ jobId: job.job_id, phase: "unknown", outcome: "error" });
        }
    }

    // Job ids and outcomes only: never a user id, file path or error text.
    return jsonResponse({ claimed: results.length, results, health: await reportHealth(adminClient) });
});
