// The project's API keys, as Supabase gives them to every function.
//
// SUPABASE_PUBLISHABLE_KEYS and SUPABASE_SECRET_KEYS hold the current keys as
// JSON: {"default": "sb_..."}. SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY
// hold the two legacy keys. Those stop working once they are switched off, so
// they are used only where there is no current key. See docs/API_KEYS.md.
//
// The secret key bypasses every access rule. Use it only to create a
// server-side client: never log it, return it or send it anywhere else.

type Env = (name: string) => string | undefined;
const functionEnv: Env = name => Deno.env.get(name);

function readKey(env: Env, current: string, legacy: string): string {
    let key: unknown;
    try {
        key = JSON.parse(env(current) ?? "null")?.default;
    } catch {
        // Not JSON, so there is no current key to use.
    }
    if (typeof key === "string" && key) return key;

    const legacyKey = env(legacy);
    if (!legacyKey) throw new Error(`${current} has no "default" key and ${legacy} is not set`);
    // While this line shows up in a function's log, switching the legacy keys
    // off would break that function.
    console.warn(`LEGACY_API_KEY: using ${legacy}, because ${current} has no "default" key`);
    return legacyKey;
}

export const publishableKey = (env = functionEnv) => readKey(env, "SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
export const secretKey = (env = functionEnv) => readKey(env, "SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
