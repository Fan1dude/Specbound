// Everything account-deletion-alert does, with its outside world passed in so
// index.test.ts can run it without a network. See index.ts for the overview.
import { isAuthorizedRecoveryRequest } from "../account-deletion-recovery/lib.ts";

export type AlertDeps = {
    env: (name: string) => string | undefined;
    fetchFn: (url: string, init: RequestInit) => Promise<Response>;
    log: (stage: string, status?: number) => void;
};
type AlertConfig = { tenantId: string; clientId: string; clientSecret: string; from: string; to: string };
type Message = { subject: string; text: string };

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

// The request is {"test": true}, three counts, or two sizes
// (supabase/schedules/size-alerts); null if it is none of them. Other fields are
// ignored, so only fixed text and those numbers can ever reach the email.
export function buildMessage(request: unknown): Message | null {
    const { test, failed, review_required, overdue, database_mb, storage_mb } = (request ?? {}) as Record<string, unknown>;
    if (test === true) {
        return {
            subject: "Specbound: test of the account deletion alert",
            text: "This is a test. Nothing is wrong and nothing needs doing."
        };
    }
    const areCounts = (...numbers: unknown[]) => numbers.every(n => Number.isSafeInteger(n) && (n as number) >= 0);
    if (areCounts(database_mb, storage_mb)) {
        return {
            subject: "Specbound: storage is filling up",
            text: [
                "The database or the stored files take up most of what the plan includes.",
                "",
                `Database: ${database_mb} MB of 500`,
                `Files: ${storage_mb} MB of 1000`,
                "",
                "What to do: docs/OPERATIONS.md, section 9.1. This repeats daily until there is room again."
            ].join("\n")
        };
    }
    if (!areCounts(failed, review_required, overdue)) return null;
    return {
        subject: "Specbound: an account deletion needs attention",
        text: [
            "One or more account deletions did not finish by themselves.",
            "",
            `Failed: ${failed}`,
            `With files to check: ${review_required}`,
            `Unfinished after a day: ${overdue}`,
            "",
            "What to do: docs/OPERATIONS.md, section 10.16. This repeats daily until it is resolved."
        ].join("\n")
    };
}

// True only if Microsoft accepted the message. That is not proof it arrived.
async function sendMail(config: AlertConfig, message: Message, { fetchFn, log }: AlertDeps): Promise<boolean> {
    let stage = "token";
    try {
        const tokenResponse = await fetchFn(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`, {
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
            log(stage, tokenResponse.status);
            return false;
        }

        stage = "send";
        const response = await fetchFn(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.from)}/sendMail`, {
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
        log(stage, response.status);
    } catch {
        // The error itself is not logged: it could quote the request.
        log(stage);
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

    const message = buildMessage(await req.json().catch(() => null));
    if (!message) return json({ error: "invalid_body" }, 400);

    // The schedule looks for exactly {"sent":true} before it stops retrying.
    return await sendMail(config, message, deps)
        ? json({ sent: true })
        : json({ error: "send_failed" }, 502);
}
