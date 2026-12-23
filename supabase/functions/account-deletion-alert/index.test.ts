// Run with: deno test supabase/functions/account-deletion-alert/index.test.ts
// Nothing here uses the network: every request goes to a fake fetch.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { type AlertDeps, handleAlertRequest, type Health, readAlertConfig } from "./lib.ts";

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
const BAD: Health = { failed: 2, review_required: 1, overdue: 3, needs_attention: true };
const GOOD: Health = { failed: 0, review_required: 0, overdue: 0, needs_attention: false };

type Options = {
    env?: Record<string, string | undefined>;
    health?: Health | null | Error;
    replies?: (Response | Error)[];
    secret?: string | null;
    body?: string;
    method?: string;
};

async function call(options: Options = {}) {
    const calls: { url: string; init: RequestInit }[] = [];
    const logs: string[] = [];
    let healthReads = 0;
    const replies = options.replies ?? [Response.json({ access_token: "token-value" }), new Response(null, { status: 202 })];
    const env = { ...ENV, ...options.env };
    const deps: AlertDeps = {
        env: name => env[name],
        log: (stage, status) => logs.push(`${stage} ${status ?? ""}`),
        loadHealth: () => {
            healthReads++;
            const health = options.health === undefined ? BAD : options.health;
            return health instanceof Error ? Promise.reject(health) : Promise.resolve(health);
        },
        fetchFn: ((url: string, init: RequestInit) => {
            calls.push({ url, init });
            const reply = replies[calls.length - 1];
            return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
        }) as typeof fetch
    };
    const method = options.method ?? "POST";
    const secret = options.secret === undefined ? SECRET : options.secret;
    const response = await handleAlertRequest(new Request("http://local/", {
        method,
        headers: secret === null ? {} : { "x-recovery-secret": secret },
        body: method === "POST" ? options.body ?? "{}" : undefined
    }), deps);
    return { status: response.status, body: await response.json(), calls, logs, healthReads };
}

Deno.test("a missing or wrong secret, or an unset one, is refused before anything else", async () => {
    for (const options of [{ secret: null }, { secret: "wrong" }, { env: { ACCOUNT_DELETION_RECOVERY_SECRET: undefined } }]) {
        const r = await call(options);
        assertEquals([r.status, r.calls.length, r.healthReads], [401, 0, 0]);
    }
    assertEquals((await call({ method: "GET" })).status, 405);
});

Deno.test("any missing or malformed setting means nothing is sent, test message included", async () => {
    const wrong: Record<string, string | undefined>[] = [
        { ALERT_GRAPH_TENANT_ID: "common" },
        { ALERT_GRAPH_TENANT_ID: "x/../y" },
        { ALERT_GRAPH_CLIENT_ID: "" },
        { ALERT_GRAPH_CLIENT_SECRET: "short" },
        { ALERT_MAIL_TO: "someone@example.com" },
        { ALERT_MAIL_TO: "a@specboundapp.com,b@example.com" },
        { ALERT_MAIL_TO: "a@specboundapp.com.example.com" },
        { ALERT_MAIL_TO: "a@specboundapp.com\n" },
        { ALERT_MAIL_FROM: "someone@example.com" }
    ];
    for (const name of Object.keys(ENV).filter(key => key.startsWith("ALERT_"))) wrong.push({ [name]: undefined });
    for (const env of wrong) {
        const r = await call({ env, body: '{"test":true}' });
        assertEquals([r.status, r.body.error, r.calls.length], [503, "alerts_not_configured", 0], JSON.stringify(env));
    }
    assert(readAlertConfig(name => ENV[name]));
});

Deno.test("healthy: nothing is sent", async () => {
    const r = await call({ health: GOOD });
    assertEquals([r.status, r.body, r.calls.length], [200, { sent: false }, 0]);
});

Deno.test("unknown health is an error, never 'healthy'", async () => {
    for (const health of [null, new Error("db"), {} as Health]) {
        const r = await call({ health });
        assertEquals([r.status, r.calls.length], [500, 0]);
    }
});

Deno.test("needs attention: one message, to the configured mailbox, with counts only", async () => {
    const extra = { ...BAD, former_user_id: "leak-me", review_paths: ["leak-me.jpg"] } as Health;
    const r = await call({ health: extra });
    assertEquals([r.status, r.body], [200, { sent: true }]);
    assertEquals(r.calls.map(c => c.url), [
        `https://login.microsoftonline.com/${ENV.ALERT_GRAPH_TENANT_ID}/oauth2/v2.0/token`,
        "https://graph.microsoft.com/v1.0/users/alerts%40specboundapp.com/sendMail"
    ]);
    assert(r.calls.every(c => c.init.redirect === "error"));
    const sent = String(r.calls[1].init.body);
    const { message } = JSON.parse(sent);
    assertEquals(message.toRecipients, [{ emailAddress: { address: ENV.ALERT_MAIL_TO } }]);
    assert(message.body.content.includes("Failed: 2") && message.body.content.includes("More than a day old: 3"));
    assert(!sent.includes("leak-me") && !sent.includes(CLIENT_SECRET) && !sent.includes(SECRET));
});

Deno.test("a count that is not a number is not passed on", async () => {
    const r = await call({ health: { ...BAD, failed: "<b>x</b>" as unknown as number } });
    assert(String(r.calls[1].init.body).includes("Failed: unknown"));
});

Deno.test("the test message reads no health and says it is a test", async () => {
    const r = await call({ body: '{"test":true}' });
    assertEquals([r.status, r.healthReads], [200, 0]);
    assert(JSON.parse(String(r.calls[1].init.body)).message.subject.includes("test"));
});

Deno.test("an unreadable body sends nothing", async () => {
    const r = await call({ body: "not json" });
    assertEquals([r.status, r.calls.length], [400, 0]);
});

Deno.test("a failure at Microsoft is reported, without secrets in the log or reply", async () => {
    const token = () => Response.json({ access_token: "token-value" });
    const cases: [(Response | Error)[], string][] = [
        [[new Response(`{"error":"${CLIENT_SECRET}"}`, { status: 401 })], "token 401"],
        [[Response.json({})], "token 200"],
        [[new Error(CLIENT_SECRET)], "token "],
        [[token(), new Response("token-value", { status: 403 })], "send 403"],
        [[token(), new Error("token-value")], "send "]
    ];
    for (const [replies, log] of cases) {
        const r = await call({ replies });
        assertEquals([r.status, r.body, r.logs], [502, { error: "send_failed" }, [log]]);
    }
});
