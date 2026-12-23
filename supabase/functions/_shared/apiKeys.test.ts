// Run with: deno test supabase/functions/_shared/apiKeys.test.ts
// Every key here is made up.

import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { publishableKey, secretKey } from "./apiKeys.ts";

// Reads both keys from the given variables, and collects what is logged.
function read(values: Record<string, string>) {
    const env = (name: string) => values[name];
    const warn = console.warn;
    const logged: string[] = [];
    console.warn = (...parts: unknown[]) => { logged.push(parts.join(" ")); };
    try {
        return { publishable: publishableKey(env), secret: secretKey(env), logged };
    } finally {
        console.warn = warn;
    }
}

const LEGACY = { SUPABASE_ANON_KEY: "legacy-anon", SUPABASE_SERVICE_ROLE_KEY: "legacy-service" };
const CURRENT = {
    SUPABASE_PUBLISHABLE_KEYS: '{"other":"sb_publishable_other","default":"sb_publishable_made_up"}',
    SUPABASE_SECRET_KEYS: '{"backups":"sb_secret_other","default":"sb_secret_made_up"}'
};

for (const [name, values] of [["next to", { ...LEGACY, ...CURRENT }], ["without", CURRENT]] as const) {
    Deno.test(`the current keys are used, silently, ${name} the legacy ones`, () => {
        assertEquals(read(values), { publishable: "sb_publishable_made_up", secret: "sb_secret_made_up", logged: [] });
    });
}

for (const value of [undefined, "", "{}", "null", "[]", '"text"', "not json", '{"other":"sb_secret_other"}', '{"default":""}', '{"default":null}', '{"default":5}']) {
    Deno.test(`the legacy keys are the fallback when the current ones are ${value ?? "missing"}`, () => {
        const { publishable, secret, logged } = read(
            value === undefined ? LEGACY : { ...LEGACY, SUPABASE_PUBLISHABLE_KEYS: value, SUPABASE_SECRET_KEYS: value }
        );
        assertEquals([publishable, secret], ["legacy-anon", "legacy-service"]);
        // The log says that an old key is in use, and shows no key.
        assertEquals(logged.length, 2);
        assertEquals(logged.every(line => line.startsWith("LEGACY_API_KEY: ") && !/legacy-|sb_/.test(line)), true);
    });
}

Deno.test("without any key it stops, and the error shows none", () => {
    const env = (name: string) => name === "SUPABASE_SECRET_KEYS" ? '{"other":"sb_secret_other"}' : undefined;
    const error = assertThrows(() => secretKey(env), Error, "SUPABASE_SERVICE_ROLE_KEY is not set");
    assertEquals(error.message.includes("sb_secret"), false);
    assertThrows(() => publishableKey(env), Error, "SUPABASE_ANON_KEY is not set");
});
