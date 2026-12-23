// Drives one claimed account_deletion_jobs row as far as it can go. Shared
// by delete-account (right after preparation) and account-deletion-recovery
// (everything left over), so the two cannot disagree about what is safe.
//
// The database makes every decision (0054_account_deletion_security_hardening
// .sql): whether the Auth user is really gone, which files may be removed,
// whether a hold applies, and when a job is finished. This code only makes
// the two calls Postgres cannot, Auth's deleteUser() and Storage's remove(),
// and never treats their responses as proof of anything.

export const PROJECT_IMAGES_BUCKET = "project-images";
export const LEASE_SECONDS = 120;
export const MAX_ATTEMPTS = 20;
// Storage accepts up to 1000 per call. Smaller keeps a call well inside the
// lease, and keeps the ownership check close to the removal it covers.
export const STORAGE_BATCH_SIZE = 100;

export interface ClaimedJob {
    job_id: string;
    former_user_id: string;
    state: string;
}

interface CallResult {
    data?: unknown;
    error: unknown;
}

// Only the parts of the supabase-js client used here, so tests can pass a
// plain object.
export interface DeletionClient {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<CallResult>;
    auth: { admin: { deleteUser(id: string, shouldSoftDelete?: boolean): Promise<CallResult> } };
    storage: { from(bucket: string): { remove(paths: string[]): Promise<CallResult> } };
}

export type Log = (stage: string, error: unknown) => void;

export interface JobOutcome {
    phase: "auth" | "storage";
    outcome: "completed" | "partial" | "review" | "retry" | "failed" | "held" | "lost";
}

// Status and code only: raw Auth, Postgres and Storage messages can carry
// user ids, email addresses or file paths.
export function describeError(error: unknown): Record<string, unknown> {
    const { name, status, statusCode, code } = (error ?? {}) as Record<string, unknown>;
    return { name, status: status ?? statusCode, code };
}

async function rpc<T>(client: DeletionClient, name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return data as T;
}

export async function claimJob(
    client: DeletionClient,
    workerId: string,
    jobId: string | null = null
): Promise<ClaimedJob | null> {
    const rows = await rpc<ClaimedJob[]>(client, "claim_account_deletion_job", {
        p_worker_id: workerId,
        p_job_id: jobId,
        p_lease_seconds: LEASE_SECONDS,
        p_max_attempts: MAX_ATTEMPTS
    });
    return rows?.[0] ?? null;
}

// Throws only if the database cannot be reached. The claim then expires by
// itself and the job is picked up again.
export async function processClaimedJob(
    client: DeletionClient,
    job: ClaimedJob,
    workerId: string,
    deadline: number,
    log: Log,
    onAuthDeleted: () => void = () => {}
): Promise<JobOutcome> {
    const claim = { p_job_id: job.job_id, p_worker_id: workerId };

    if (job.state === "db_prepared") {
        let state = await rpc<string>(client, "begin_account_deletion_auth", claim);

        // Content is cleared in slices, so nobody can block a deletion by
        // piling comments or views onto the account.
        while (state === "more" && Date.now() < deadline) {
            state = await rpc<string>(client, "begin_account_deletion_auth", claim);
        }
        if (state === "more") {
            await rpc(client, "release_account_deletion_job", { ...claim, p_error_code: null, p_max_attempts: MAX_ATTEMPTS });
            return { phase: "auth", outcome: "partial" };
        }

        if (state === "proceed") {
            let failed = false;
            try {
                const { error } = await client.auth.admin.deleteUser(job.former_user_id, false);
                if (error) throw error;
            } catch (error) {
                failed = true;
                log("admin.deleteUser", error);
            }
            // Asked whatever happened above: a timed-out call may have
            // worked, and a "not found" may have come from a proxy.
            state = await rpc<string>(client, "finish_account_deletion_auth", {
                ...claim,
                p_error_code: failed ? "auth_admin_failed" : null,
                p_max_attempts: MAX_ATTEMPTS
            });
        }

        if (state !== "auth_deleted") {
            return { phase: "auth", outcome: state as JobOutcome["outcome"] };
        }
    }

    onAuthDeleted();

    const attempted = new Set<string>();
    let errorCode: string | null = null;

    while (Date.now() < deadline) {
        const [next] = await rpc<{ outcome: string; paths: string[] }[]>(
            client,
            "next_account_deletion_storage_batch",
            { ...claim, p_limit: STORAGE_BATCH_SIZE }
        );

        if (next.outcome === "done") return { phase: "storage", outcome: "completed" };
        if (next.outcome !== "batch") {
            return { phase: "storage", outcome: next.outcome as JobOutcome["outcome"] };
        }

        // Anything offered twice survived its removal; leave it to a later run.
        const paths = next.paths.filter(path => !attempted.has(path));
        if (paths.length === 0) {
            errorCode = "storage_cleanup_partial";
            break;
        }
        paths.forEach(path => attempted.add(path));

        if (!await removePaths(client, paths, log)) {
            // One bad file can fail a whole call, so try them one by one.
            for (const path of paths) {
                if (Date.now() >= deadline) break;
                await removePaths(client, [path], log);
            }
        }
    }

    const released = await rpc<string>(client, "release_account_deletion_job", {
        ...claim,
        p_error_code: errorCode,
        p_max_attempts: MAX_ATTEMPTS
    });
    return { phase: "storage", outcome: released === "failed" ? "failed" : "partial" };
}

async function removePaths(client: DeletionClient, paths: string[], log: Log): Promise<boolean> {
    try {
        const { error } = await client.storage.from(PROJECT_IMAGES_BUCKET).remove(paths);
        if (error) throw error;
        return true;
    } catch (error) {
        log("storage.remove", error);
        return false;
    }
}

// supabase-js has no default timeout; a hung call must not outlive the lease.
export function fetchWithTimeout(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    return fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) });
}
