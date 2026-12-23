// Unit tests for accountDeletionWorker.ts against a scripted client.
// Run with: deno test supabase/functions/_shared/accountDeletionWorker.test.ts

import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { claimJob, type DeletionClient, describeError, processClaimedJob } from "./accountDeletionWorker.ts";

const JOB = { job_id: "job", former_user_id: "user", state: "db_prepared" };
const FILES_JOB = { ...JOB, state: "auth_deleted" };
const later = () => Date.now() + 60_000;
const batch = (...paths: string[]) => [{ outcome: "batch", paths }];
const end = (outcome: string) => [{ outcome, paths: [] }];

// Each rpc answers from its queue, in order; a missing answer is an error.
function fake(answers: Record<string, unknown[]>, options: {
    deleteUser?: () => Promise<{ error: unknown }>;
    remove?: (paths: string[]) => Promise<{ error: unknown }>;
} = {}) {
    const calls: [string, unknown][] = [];
    const client: DeletionClient = {
        rpc(name, args) {
            calls.push([name, args]);
            const answer = answers[name]?.shift();
            return Promise.resolve(answer === undefined
                ? { error: { code: "unexpected" } }
                : { data: answer, error: null });
        },
        auth: { admin: { deleteUser(id, soft) {
            calls.push(["deleteUser", [id, soft]]);
            return (options.deleteUser ?? (() => Promise.resolve({ error: null })))();
        } } },
        storage: { from: bucket => ({ remove(paths) {
            calls.push(["remove", [bucket, ...paths]]);
            return (options.remove ?? (() => Promise.resolve({ error: null })))(paths);
        } }) }
    };
    const args = (name: string) => calls.filter(call => call[0] === name).map(call => call[1]);
    return { client, calls, args };
}

const run = (client: DeletionClient, job = JOB, deadline = later(), onAuthDeleted?: () => void) =>
    processClaimedJob(client, job, "worker", deadline, () => {}, onAuthDeleted);

Deno.test("deletes the Auth user for good, then exactly the files offered", async () => {
    const { client, args } = fake({
        begin_account_deletion_auth: ["proceed"],
        finish_account_deletion_auth: ["auth_deleted"],
        next_account_deletion_storage_batch: [batch("a", "b"), end("done")]
    });
    assertEquals(await run(client), { phase: "storage", outcome: "completed" });
    assertEquals(args("deleteUser"), [["user", false]]);
    assertEquals(args("remove"), [["project-images", "a", "b"]]);
});

for (const [name, error] of Object.entries({
    "gateway 404": { status: 404, message: "Not found" },
    "message that says not found": { status: 500, message: "upstream does not exist" },
    "user_not_found code": { code: "user_not_found" }
})) {
    Deno.test(`Auth error (${name}) is never taken as success: the database decides`, async () => {
        let told = false;
        const { client, args } = fake({
            begin_account_deletion_auth: ["proceed"],
            finish_account_deletion_auth: ["retry"]
        }, { deleteUser: () => Promise.resolve({ error }) });
        assertEquals(await run(client, JOB, later(), () => { told = true; }), { phase: "auth", outcome: "retry" });
        assertEquals(told, false);
        assertEquals(args("remove"), []);
    });
}

Deno.test("a call that timed out but worked still counts, because the user is gone", async () => {
    let told = false;
    const { client } = fake({
        begin_account_deletion_auth: ["proceed"],
        finish_account_deletion_auth: ["auth_deleted"],
        next_account_deletion_storage_batch: [end("done")]
    }, { deleteUser: () => Promise.reject(new Error("timeout")) });
    assertEquals((await run(client, JOB, later(), () => { told = true; })).outcome, "completed");
    assertEquals(told, true);
});

for (const state of ["held", "lost"]) {
    Deno.test(`${state} before Auth: neither Auth nor Storage is called`, async () => {
        const { client, args } = fake({ begin_account_deletion_auth: [state] });
        assertEquals((await run(client)).outcome, state);
        assertEquals([...args("deleteUser"), ...args("remove")], []);
    });
    Deno.test(`${state} between batches: nothing more is removed`, async () => {
        const { client, args } = fake({ next_account_deletion_storage_batch: [batch("a"), end(state)] });
        assertEquals((await run(client, FILES_JOB)).outcome, state);
        assertEquals(args("remove").length, 1);
    });
}

Deno.test("one bad file does not stop the others, and is not retried in the same run", async () => {
    const { client, args } = fake({
        next_account_deletion_storage_batch: [batch("bad", "good"), batch("bad")],
        release_account_deletion_job: ["auth_deleted"]
    }, { remove: paths => Promise.resolve({ error: paths.includes("bad") ? { status: 500 } : null }) });
    assertEquals(await run(client, FILES_JOB), { phase: "storage", outcome: "partial" });
    assertEquals(args("remove"), [
        ["project-images", "bad", "good"], ["project-images", "bad"], ["project-images", "good"]
    ]);
    assertEquals((args("release_account_deletion_job")[0] as Record<string, unknown>).p_error_code, "storage_cleanup_partial");
});

Deno.test("out of time: releases the job without an error, so it keeps its place", async () => {
    const { client, args } = fake({ release_account_deletion_job: ["auth_deleted"] });
    assertEquals(await run(client, FILES_JOB, Date.now() - 1), { phase: "storage", outcome: "partial" });
    assertEquals((args("release_account_deletion_job")[0] as Record<string, unknown>).p_error_code, null);
});

Deno.test("content is cleared to the end before the Auth user is deleted", async () => {
    const { client, args } = fake({
        begin_account_deletion_auth: ["more", "more", "proceed"],
        finish_account_deletion_auth: ["retry"]
    });
    await run(client);
    assertEquals([args("begin_account_deletion_auth").length, args("deleteUser").length], [3, 1]);
});

Deno.test("out of time while clearing content: released, Auth user untouched", async () => {
    const { client, args } = fake({ begin_account_deletion_auth: ["more"], release_account_deletion_job: ["db_prepared"] });
    assertEquals(await run(client, JOB, Date.now() - 1), { phase: "auth", outcome: "partial" });
    assertEquals([args("deleteUser").length, args("release_account_deletion_job").length], [0, 1]);
});

Deno.test("a database failure stops the job before any deletion", async () => {
    const { client, args } = fake({});
    await assertRejects(() => run(client));
    await assertRejects(() => run(client, FILES_JOB));
    await assertRejects(() => claimJob(client, "worker"));
    assertEquals([...args("deleteUser"), ...args("remove")], []);
});

Deno.test("claimJob: an empty queue is null", async () => {
    assertEquals(await claimJob(fake({ claim_account_deletion_job: [[]] }).client, "worker"), null);
});

Deno.test("describeError keeps codes and drops text that could identify someone", () => {
    const described = describeError({ name: "AuthApiError", status: 500, code: "x", message: "user a@b.test", details: "id" });
    assertEquals(described, { name: "AuthApiError", status: 500, code: "x" });
    assertEquals(describeError(null), { name: undefined, status: undefined, code: undefined });
});
