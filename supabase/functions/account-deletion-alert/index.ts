// supabase/functions/account-deletion-alert
//
// Emails Specbound's own mailbox when an account deletion needs a person. The
// database decides when, and sends three counts; this function does not use
// the database and changes nothing. account-deletion-recovery and its cron
// jobs do not depend on it.
//
// Callable only with ACCOUNT_DELETION_RECOVERY_SECRET, like
// account-deletion-recovery (see that function's header for why there is no
// user JWT). Sends nothing until all five ALERT_* settings are valid. Setup,
// limits and retries: supabase/schedules/account-deletion-alerts/README.md.
//
// Mail goes through Microsoft Graph over HTTPS because Edge Functions cannot
// use the SMTP ports.

import { handleAlertRequest } from "./lib.ts";

Deno.serve(req => handleAlertRequest(req, {
    env: name => Deno.env.get(name),
    // Two of these must fit in the 60 seconds the database waits.
    fetchFn: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }),
    log: (stage, status) => console.error(`account-deletion-alert: ${stage} failed`, status ?? "")
}));
