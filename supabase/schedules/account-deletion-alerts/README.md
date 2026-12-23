# Email alerts for account deletions

**Status: proposed. Not deployed, not configured, and no alert has ever been
sent.** Until it is, check `select * from public.account_deletion_health();`
weekly (`docs/OPERATIONS.md` §10.16).

Once an hour the database checks account-deletion health. If a deletion needs
a person, it asks the `account-deletion-alert` Edge Function to email
Specbound's own mailbox through Microsoft 365, which already hosts it.

- **Content:** fixed text and three counts. No names, ids, addresses or file paths.
- **Limit:** one alert per UTC day, enforced by a primary key in the database.
  It repeats daily until the problem is resolved. A send that fails is not
  retried until the next day.
- **Fails closed:** with any setting missing or malformed, or an address
  outside `specboundapp.com`, it sends nothing and answers `503`.
- **Separate:** the recovery, health and history jobs do not depend on it.

It can miss a problem: if the database, cron, the function or Microsoft is
down, no email goes out. Keep a monthly manual check.

## Setup

Each step needs the adult owner's approval. Never put the client secret in
chat, a command, a commit or a screenshot.

1. **Create the credential** in the Microsoft Entra admin center: register an
   app (single tenant, no redirect address) and add a client secret. Note when
   it expires; alerts stop on that day. **Do not** grant it Microsoft Graph
   `Mail.Send`: that would let it send as every mailbox.
2. **Allow it to send as one mailbox only**, in Exchange Online PowerShell. Use
   the *enterprise application's* object id, not the app registration's:

   ```powershell
   New-ServicePrincipal -AppId <client id> -ObjectId <enterprise app object id> -DisplayName "Specbound alerts"
   New-ManagementScope -Name "Specbound alert sender" -RecipientRestrictionFilter "PrimarySmtpAddress -eq '<sending mailbox>'"
   New-ManagementRoleAssignment -App <enterprise app object id> -Role "Application Mail.Send" -CustomResourceScope "Specbound alert sender"
   Test-ServicePrincipalAuthorization -Identity <enterprise app object id> -Resource <sending mailbox>
   ```

   The last command must show `InScope` as `True`, and `False` for any other
   mailbox. Changes can take up to two hours to apply. See
   [Microsoft's guide](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac).
3. **Add the settings** in the Supabase dashboard (Edge Functions → Secrets):
   `ALERT_GRAPH_TENANT_ID`, `ALERT_GRAPH_CLIENT_ID`, `ALERT_GRAPH_CLIENT_SECRET`,
   `ALERT_MAIL_FROM` (the mailbox from step 2) and `ALERT_MAIL_TO`.
4. **Deploy:** `supabase functions deploy account-deletion-alert --remote=<project-ref>`
5. **Send the test message** the way `docs/DEPLOYMENT.md` §8.2 calls the
   recovery function by hand, using this function's address and `-d '{"test":true}'`.
   `{"sent":true}` means Microsoft accepted it. **Go on only once it has
   arrived in the mailbox**, and check the junk folder.
6. **Run `1_install.sql`**, then `2_verify.sql`. To repeat the test later, as
   `postgres`: `select private.request_account_deletion_alert(true);`

To stop the alerts, run `3_rollback.sql`.

## Tests

`supabase/functions/account-deletion-alert/index.test.ts` covers the function
with a fake network. `supabase/tests/integration/account_deletion_alerts.integration.mjs`
runs these scripts on a disposable local stack.
