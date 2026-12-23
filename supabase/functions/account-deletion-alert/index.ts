// supabase/functions/account-deletion-alert
//
// Emails Specbound's own mailbox when an account deletion needs a person.
// It reads counts only and changes nothing; account-deletion-recovery and its
// cron jobs do not depend on it.
//
// Callable only with ACCOUNT_DELETION_RECOVERY_SECRET, like
// account-deletion-recovery (see that function's header for why there is no
// user JWT). Sends nothing until all five ALERT_* settings are valid. The
// limit of one alert a day is kept by the database, in
// supabase/schedules/account-deletion-alerts, whose README has the setup.
//
// Mail goes through Microsoft Graph over HTTPS because Edge Functions cannot
// use the SMTP ports.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { fetchWithTimeout } from "../_shared/accountDeletionWorker.ts";
import { handleAlertRequest, type Health } from "./lib.ts";

Deno.serve(req => handleAlertRequest(req, {
    env: name => Deno.env.get(name),
    fetchFn: fetchWithTimeout as typeof fetch,
    log: (stage, status) => console.error(`account-deletion-alert: ${stage} failed`, status ?? ""),
    loadHealth: async () => {
        const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { fetch: fetchWithTimeout }
        });
        const { data, error } = await client.rpc("account_deletion_health", {});
        if (error) throw error;
        return (data as Health[])?.[0] ?? null;
    }
}));
