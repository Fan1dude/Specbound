// Deno-native unit tests for supabase/functions/account-deletion-recovery's
// pure logic (supabase/functions/account-deletion-recovery/lib.ts).
//
// Run with: deno test supabase/functions/account-deletion-recovery/index.test.ts
// NOT executed in the authoring session — no local `deno` binary, no
// Docker daemon, and no Supabase CLI were available in this environment.
// Same disclosed limitation supabase/functions/delete-account/index.test.ts's
// own header already documents. Every assertion below is written against
// pure, side-effect-free exported functions so `deno test` is the only
// thing needed to run them for real before this function is deployed.
//
// What it does with a job is tested in ../_shared/accountDeletionWorker.test.ts,
// and the SQL behind it in migration_0054's test.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isAuthorizedRecoveryRequest, timingSafeEqual } from "./lib.ts";

Deno.test("timingSafeEqual: equal strings", () => {
    assertEquals(timingSafeEqual("secret-value", "secret-value"), true);
});

Deno.test("timingSafeEqual: different strings, same length", () => {
    assertEquals(timingSafeEqual("secret-value", "secret-VALUE"), false);
});

Deno.test("timingSafeEqual: different lengths", () => {
    assertEquals(timingSafeEqual("short", "a-much-longer-value"), false);
});

Deno.test("timingSafeEqual: empty strings are equal to each other", () => {
    assertEquals(timingSafeEqual("", ""), true);
});

Deno.test("isAuthorizedRecoveryRequest: correct secret is authorized", () => {
    assertEquals(isAuthorizedRecoveryRequest("the-real-secret", "the-real-secret"), true);
});

Deno.test("isAuthorizedRecoveryRequest: wrong secret is rejected", () => {
    assertEquals(isAuthorizedRecoveryRequest("a-guess", "the-real-secret"), false);
});

Deno.test("isAuthorizedRecoveryRequest: missing header is rejected", () => {
    assertEquals(isAuthorizedRecoveryRequest(null, "the-real-secret"), false);
});

Deno.test("isAuthorizedRecoveryRequest: empty header is rejected", () => {
    assertEquals(isAuthorizedRecoveryRequest("", "the-real-secret"), false);
});

Deno.test("isAuthorizedRecoveryRequest: unconfigured secret fails closed, even against itself", () => {
    // A misconfigured deployment (secret never set) must never fall
    // back to "no check" — an empty configured value rejects everything,
    // including an empty provided value.
    assertEquals(isAuthorizedRecoveryRequest("", undefined), false);
    assertEquals(isAuthorizedRecoveryRequest("anything", undefined), false);
    assertEquals(isAuthorizedRecoveryRequest("anything", ""), false);
});
