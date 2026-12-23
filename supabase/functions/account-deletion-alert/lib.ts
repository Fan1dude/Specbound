// Everything account-deletion-alert does, with its outside world passed in so
// index.test.ts can run it without a network. See index.ts for the overview.
import { isAuthorizedRecoveryRequest } from "../account-deletion-recovery/lib.ts";

export type AlertConfig = { tenantId: string; clientId: string; clientSecret: string; from: string; to: string };
export type Health = { failed: number; review_required: number; overdue: number; needs_attention: boolean };
export type AlertDeps = {
    env: (name: string) => string | undefined;
    loadHealth: () => Promise<Health | null>;
    fetchFn: typeof fetch;
    log: (stage: string, status?: number) => void;
};

const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Specbound's own mailboxes only, so a wrong setting cannot send mail elsewhere.
const MAILBOX = /^[a-z0-9._-]+@specboundapp\.com$/;

// Null if anything is missing or malformed: a partly configured alert sends nothing.
export function readAlertConfig(env: AlertDeps["env"]): AlertConfig | null {
    const config = {
        tenantId: env("ALERT_GRAPH_TENANT_ID") ?? "",
        clientId: env("ALERT_GRAPH_CLIENT_ID") ?? "",
        clientSecret: env("ALERT_GRAPH_CLIENT_SECRET") ?? "",
        from: env("ALERT_MAIL_FROM") ?? "",
        to: env("ALERT_MAIL_TO") ?? ""
    };
    const valid = GUID.test(config.tenantId) && GUID.test(config.clientId) && config.clientSecret.length >= 16
        && MAILBOX.test(config.from) && MAILBOX.test(config.to);
    return valid ? config : null;
}

const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? String(value) : "unknown";

// Fixed text and three counts: never an id, address, path or error text.
export function buildMessage(health: Health | null): { subject: string; text: string } {
    if (!health) {
        return {
            subject: "Specbound: test of the account deletion alert",
            text: "This is a test. Nothing is wrong and nothing needs doing."
        };
    }
    return {
        subject: "Specbound: an account deletion needs attention",
        text: [
            "One or more account deletions did not finish by themselves.",
            "",
            `Failed: ${count(health.failed)}`,
            `Files needing review: ${count(health.review_required)}`,
            `More than a day old: ${count(health.overdue)}`,
            "",
            "What to do: docs/OPERATIONS.md, section 10.16. This repeats at most once a day until it is resolved."
        ].join("\n")
    };
}

// True only if Microsoft accepted the message. That is not proof it arrived.
export async function sendMail(config: AlertConfig, message: { subject: string; text: string }, deps: Pick<AlertDeps, "fetchFn" | "log">) {
    let stage = "token";
    try {
        const tokenResponse = await deps.fetchFn(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`, {
            method: "POST",
            redirect: "error",
            body: new URLSearchParams({
                grant_type: "client_credentials",
                client_id: config.clientId,
                client_secret: config.clientSecret,
                scope: "https://graph.microsoft.com/.default"
            })
        });
        const token = tokenResponse.ok ? (await tokenResponse.json())?.access_token : null;
        if (typeof token !== "string" || !token) {
            deps.log(stage, tokenResponse.status);
            return false;
        }

        stage = "send";
        const response = await deps.fetchFn(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.from)}/sendMail`, {
            method: "POST",
            redirect: "error",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({
                message: {
                    subject: message.subject,
                    body: { contentType: "Text", content: message.text },
                    toRecipients: [{ emailAddress: { address: config.to } }]
                },
                saveToSentItems: false
            })
        });
        if (response.status === 202) return true;
        deps.log(stage, response.status);
    } catch {
        // The error itself is not logged: it could quote the request.
        deps.log(stage);
    }
    return false;
}

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function handleAlertRequest(req: Request, deps: AlertDeps): Promise<Response> {
    if (req.method !== "POST") return json({ error: "invalid_method" }, 405);
    if (!isAuthorizedRecoveryRequest(req.headers.get("x-recovery-secret"), deps.env("ACCOUNT_DELETION_RECOVERY_SECRET"))) {
        return json({ error: "unauthorized" }, 401);
    }

    const config = readAlertConfig(deps.env);
    if (!config) {
        deps.log("config");
        return json({ error: "alerts_not_configured" }, 503);
    }

    let test: boolean;
    try {
        test = (await req.json())?.test === true;
    } catch {
        return json({ error: "invalid_body" }, 400);
    }

    let health: Health | null = null;
    if (!test) {
        try {
            health = await deps.loadHealth();
        } catch {
            health = null;
        }
        if (typeof health?.needs_attention !== "boolean") {
            deps.log("health");
            return json({ error: "health_failed" }, 500);
        }
        if (!health.needs_attention) return json({ sent: false });
    }

    return await sendMail(config, buildMessage(health), deps)
        ? json({ sent: true })
        : json({ error: "send_failed" }, 502);
}
