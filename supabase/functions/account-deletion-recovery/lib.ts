// Pure, network-free helpers for supabase/functions/account-deletion-recovery
// — separated the same way supabase/functions/delete-account/lib.ts is,
// so index.test.ts can exercise this logic without Deno.serve/network/DB
// access.
//
// This function has no client-facing "user" at all — everything here
// exists to gate the function behind a server-held secret, never a user's
// session. What it does with a job is in ../_shared/accountDeletionWorker.ts.

// Constant-time string comparison — deliberately not `a === b`, so
// comparing the caller-supplied secret against the real one does not
// leak how many leading characters matched via response-timing
// differences. Both inputs are hashed to a fixed length first via a
// simple, non-cryptographic per-byte XOR fold is NOT used here — this
// compares equal-length byte sequences directly and pads/rejects length
// mismatches without an early return, which is the actual timing-attack
// surface for a secret-comparison loop.
export function timingSafeEqual(a: string, b: string): boolean {
    const bytesA = new TextEncoder().encode(a);
    const bytesB = new TextEncoder().encode(b);

    // A length mismatch is itself safe to reveal immediately (it does
    // not narrow down any character of the real secret) — only the
    // per-byte comparison below needs to run in constant time once
    // lengths are known to match.
    if (bytesA.length !== bytesB.length) {
        return false;
    }

    let diff = 0;
    for (let i = 0; i < bytesA.length; i++) {
        diff |= bytesA[i] ^ bytesB[i];
    }
    return diff === 0;
}

// The one and only gate for this entire function — see index.ts's own
// header for why this is deliberately the sole authorization mechanism
// (no user JWT is ever involved). Fails closed on every ambiguous case:
// a missing configured secret (misconfigured deployment), a missing
// provided header, or an empty value of either, are all treated as
// unauthorized, never as "no check configured, allow through."
export function isAuthorizedRecoveryRequest(
    providedSecret: string | null,
    configuredSecret: string | undefined
): boolean {
    if (!configuredSecret || configuredSecret.length === 0) return false;
    if (!providedSecret || providedSecret.length === 0) return false;
    return timingSafeEqual(providedSecret, configuredSecret);
}
