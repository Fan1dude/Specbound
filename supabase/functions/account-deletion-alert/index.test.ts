// Run with: deno test supabase/functions/account-deletion-alert/index.test.ts
// Nothing here uses the network: every request goes to a fake fetch.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handleAlertRequest, readAlertConfig } from "./lib.ts";

const SECRET = "s".repeat(40);
const CLIENT_SECRET = "client-secret-value-1234";
const ENV: Record<string, string> = {
    ACCOUNT_DELETION_RECOVERY_SECRET: SECRET,
    ALERT_GRAPH_TENANT_ID: "11111111-1111-1111-1111-111111111111",
    ALERT_GRAPH_CLIENT_ID: "22222222-2222-2222-2222-222222222222",
    ALERT_GRAPH_CLIENT_SECRET: CLIENT_SECRET,
    ALERT_MAIL_FROM: "alerts@specboundapp.com",
    ALERT_MAIL_TO: "support@specboundapp.com"
};
const COUNTS = '{"failed":2,"review_required":1,"overdue":3}';
const TEST = '{"test":true}';
const token = () => Response.json({ access_token: "token-value" });
const accepted = () => new Response(null, { status: 202 });

type Options = {
    env?: Record<string, string | undefined>;
    replies?: (Response | Error)[];
    secret?: string | null;
    body?: string;
    method?: string;
};

async function call(options: Options = {}) {
    const calls: { url: string; init: RequestInit }[] = [];
    const logs: string[] = [];
    const replies = options.replies ?? [token(), accepted()];
    const env = { ...ENV, ...options.env };
    const method = options.method ?? "POST";
    const secret = options.secret === undefined ? SECRET : options.secret;
    const response = await handleAlertRequest(new Request("http://local/", {
        method,
        headers: secret === null ? {} : { "x-recovery-secret": secret },
        body: method === "POST" ? options.body ?? COUNTS : undefined
    }), {
        env: name => env[name],
        log: (stage, status) => logs.push(`${stage} ${status ?? ""}`),
        fetchFn: (url, init) => {
            calls.push({ url, init });
            const reply = replies[calls.length - 1];
            return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
        }
    });
    return { status: response.status, text: await response.text(), calls, logs };
}

Deno.test("a missing or wrong secret, or an unset one, is refused before anything else", async () => {
    // The third must not learn that a setting is missing.
    for (const options of [
        { secret: null },
        { secret: "wrong" },
        { secret: null, env: { ALERT_GRAPH_TENANT_ID: undefined } },
        { env: { ACCOUNT_DELETION_RECOVERY_SECRET: undefined } }
    ]) {
        const r = await call(options);
        assertEquals([r.status, r.calls.length, r.logs.length], [401, 0, 0]);
    }
    assertEquals((await call({ method: "GET" })).status, 405);
});

Deno.test("any missing or malformed setting means nothing is sent, test message included", async () => {
    const wrong: Record<string, string | undefined>[] = [
        { ALERT_GRAPH_TENANT_ID: "common" },
        { ALERT_GRAPH_TENANT_ID: "x/../y" },
        { ALERT_GRAPH_TENANT_ID: `${ENV.ALERT_GRAPH_TENANT_ID}/x` },
        { ALERT_GRAPH_TENANT_ID: `x${ENV.ALERT_GRAPH_TENANT_ID}` },
        { ALERT_GRAPH_CLIENT_ID: "" },
        { ALERT_GRAPH_CLIENT_ID: `${ENV.ALERT_GRAPH_CLIENT_ID}x` },
        { ALERT_GRAPH_CLIENT_SECRET: "short" },
        { ALERT_MAIL_TO: "someone@example.com" },
        { ALERT_MAIL_TO: "a@specboundapp.com,b@example.com" },
        { ALERT_MAIL_TO: "b@example.com,a@specboundapp.com" },
        { ALERT_MAIL_TO: "a@specboundapp.com.example.com" },
        { ALERT_MAIL_TO: "a@specboundapp.com\n" },
        { ALERT_MAIL_FROM: "someone@example.com" },
        { ALERT_MAIL_FROM: "someone@example.com/a@specboundapp.com" }
    ];
    for (const name of Object.keys(ENV).filter(key => key.startsWith("ALERT_"))) wrong.push({ [name]: undefined });
    for (const env of wrong) {
        const r = await call({ env, body: TEST });
        assertEquals([r.status, r.text, r.calls.length], [503, '{"error":"alerts_not_configured"}', 0], JSON.stringify(env));
    }
    assert(readAlertConfig(name => ENV[name]));
});

Deno.test("one message, to the configured mailbox, with counts only", async () => {
    const r = await call({ body: '{"failed":2,"review_required":1,"overdue":3,"former_user_id":"leak-me","note":"leak-me"}' });
    // The schedule compares this text exactly.
    assertEquals([r.status, r.text], [200, '{"sent":true}']);
    assertEquals(r.calls.map(c => c.url), [
        `https://login.microsoftonline.com/${ENV.ALERT_GRAPH_TENANT_ID}/oauth2/v2.0/token`,
        "https://graph.microsoft.com/v1.0/users/alerts%40specboundapp.com/sendMail"
    ]);
    assert(r.calls.every(c => c.init.redirect === "error"));
    // Compared whole, so that nothing can be added or left out unnoticed.
    assertEquals(Object.fromEntries(new URLSearchParams(String(r.calls[0].init.body))), {
        grant_type: "client_credentials",
        client_id: ENV.ALERT_GRAPH_CLIENT_ID,
        client_secret: CLIENT_SECRET,
        scope: "https://graph.microsoft.com/.default"
    });
    assertEquals(r.calls[1].init.headers, { Authorization: "Bearer token-value", "Content-Type": "application/json" });
    assertEquals(JSON.parse(String(r.calls[1].init.body)), {
        message: {
            subject: "Specbound: an account deletion needs attention",
            body: {
                contentType: "Text",
                content: "One or more account deletions did not finish by themselves.\n\n"
                    + "Failed: 2\nWith files to check: 1\nUnfinished after a day: 3\n\n"
                    + "What to do: docs/OPERATIONS.md, section 10.16. This repeats daily until it is resolved."
            },
            toRecipients: [{ emailAddress: { address: ENV.ALERT_MAIL_TO } }]
        },
        saveToSentItems: false
    });
});

Deno.test("anything but whole counts or the test request is refused, and sends nothing", async () => {
    const bodies = ["not json", "", "null", "[]", "{}", '{"test":"true"}'];
    for (const count of ["failed", "review_required", "overdue"]) {
        for (const value of ["<b>1</b>", "1", -1, 1.5, null, undefined, [1], true]) {
            bodies.push(JSON.stringify({ failed: 0, review_required: 0, overdue: 0, [count]: value }));
        }
    }
    for (const value of ["1", -1, 1.5, null, undefined]) {
        bodies.push(JSON.stringify({ database_mb: 1, storage_mb: value }), JSON.stringify({ database_mb: value, storage_mb: 1 }));
    }
    for (const body of bodies) {
        const r = await call({ body });
        assertEquals([r.status, r.calls.length], [400, 0], body);
    }
});

Deno.test("two sizes make the other message, with those numbers only", async () => {
    const r = await call({ body: '{"database_mb":412,"storage_mb":90,"note":"leak-me"}' });
    assertEquals(r.text, '{"sent":true}');
    const { message } = JSON.parse(String(r.calls[1].init.body));
    assertEquals(message.subject, "Specbound: storage is filling up");
    assertEquals(message.body.content, "The database or the stored files take up most of what the plan includes.\n\n"
        + "Database: 412 MB of 500\nFiles: 90 MB of 1000\n\n"
        + "What to do: docs/OPERATIONS.md, section 9.1. This repeats daily until there is room again.");
});

Deno.test("the test message says it is a test", async () => {
    const r = await call({ body: TEST });
    assertEquals(r.text, '{"sent":true}');
    assertEquals(JSON.parse(String(r.calls[1].init.body)), {
        message: {
            subject: "Specbound: test of the account deletion alert",
            body: { contentType: "Text", content: "This is a test. Nothing is wrong and nothing needs doing." },
            toRecipients: [{ emailAddress: { address: ENV.ALERT_MAIL_TO } }]
        },
        saveToSentItems: false
    });
});

Deno.test("a failure at Microsoft is reported, without secrets in the log or reply", async () => {
    const cases: [(Response | Error)[], string][] = [
        [[new Response(`{"error":"${CLIENT_SECRET}"}`, { status: 401 })], "token 401"],
        [[Response.json({})], "token 200"],
        [[new Error(CLIENT_SECRET)], "token "],
        [[token(), new Response("token-value", { status: 403 })], "send 403"],
        [[token(), new Response("token-value", { status: 200 })], "send 200"],
        [[token(), new Error("token-value")], "send "]
    ];
    for (const [replies, log] of cases) {
        const r = await call({ replies });
        assertEquals([r.status, r.text, r.logs], [502, '{"error":"send_failed"}', [log]]);
    }
});

Deno.test("index.ts connects the real settings, both requests fit in the 60 seconds the database waits, and it logs no secret", async () => {
    const real = { serve: Deno.serve, get: Deno.env.get, fetch: globalThis.fetch, timeout: AbortSignal.timeout, error: console.error };
    const signals: unknown[] = [];
    const limits: number[] = [];
    const logged: unknown[][] = [];
    console.error = (...line) => logged.push(line);
    AbortSignal.timeout = ms => {
        limits.push(ms);
        return real.timeout.call(AbortSignal, ms);
    };
    let handler: ((req: Request) => Promise<Response>) | undefined;
    Deno.serve = ((h: typeof handler) => { handler = h; }) as unknown as typeof Deno.serve;
    Deno.env.get = name => ENV[name];
    globalThis.fetch = (_url, init) => {
        signals.push(init?.signal);
        return Promise.resolve([token(), accepted(), new Response(CLIENT_SECRET, { status: 401 })][signals.length - 1]);
    };
    const request = () => new Request("http://local/", { method: "POST", headers: { "x-recovery-secret": SECRET }, body: TEST });
    try {
        await import("./index.ts");
        assertEquals(await (await handler!(request())).text(), '{"sent":true}');
        assert(signals.length === 2 && signals.every(signal => signal instanceof AbortSignal));
        assert(limits.length === 2 && limits[0] + limits[1] <= 50_000, String(limits));
        assertEquals((await handler!(request())).status, 502);
        assertEquals(logged, [["account-deletion-alert: token failed", 401]]);
    } finally {
        console.error = real.error;
        Deno.serve = real.serve;
        Deno.env.get = real.get;
        globalThis.fetch = real.fetch;
        AbortSignal.timeout = real.timeout;
    }
});
