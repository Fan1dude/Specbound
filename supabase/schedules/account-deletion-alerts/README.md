# Email alerts for account deletions

**Status: proposed. Not deployed, not configured, and no alert has ever been
sent.** Until it is, check `select * from public.account_deletion_health();`
weekly (`docs/OPERATIONS.md` §10.16).

Once an hour the database checks account-deletion health. If a deletion needs
a person, it asks the `account-deletion-alert` Edge Function to email
Specbound's own mailbox through Microsoft 365, where the domain's mail is
already hosted.

- **Content:** fixed text and three counts. No names, ids, addresses, file
  paths or links.
- **Limit:** one email per UTC day, repeated daily until the problem is
  resolved.
- **Retries:** if Microsoft's acceptance does not come back within five
  minutes, it tries again an hour later, at most three times a day. So a lost or
  late answer can mean a duplicate, and a request held up overnight can add one
  more email the next day.
- **Fails closed:** with any setting missing or malformed, or an address
  outside `specboundapp.com`, it sends nothing and answers `503`.
- **Separate:** the function does not use the database, and the recovery,
  health and history jobs do not depend on it.

**It can miss a problem.** No email goes out, and nobody is told, if the
database, cron, `pg_net` (which sends the database's requests), the function or
Microsoft is down, if the client secret has expired, or if the recovery secret
differs between Vault and the function settings. The last one stops the recovery
of deletions as well. Send the test message (step 6) once a month and whenever
the recovery secret is replaced, and run the health check above once a month
too.

**Merging this turns nothing on.** Nothing here deploys itself, unless
Supabase's GitHub integration has "Deploy to production" switched on (Project
Settings → Integrations). Even then, the function would only answer `503` until
step 5, and no schedule would exist until step 6.

## The least access that works

| Who | Where | Access |
|---|---|---|
| The app that sends | Microsoft Entra | **None.** `Mail.Send` granted here would cover every mailbox |
| The app that sends | Exchange Online | `Application Mail.Send`, limited to one mailbox. It cannot read mail |
| Person setting it up | Microsoft Entra | Application Developer, to register the app, and Global Reader, to see the policies in step 1 |
| Person setting it up | Exchange Online | Exchange Administrator (Organization Management), to grant the role above |
| Person setting it up | Supabase | Owner or Administrator, to add the settings |

## Setup

Each step needs the adult owner's approval. Never put the client secret in
chat, a command, a commit or a screenshot.

1. **Check the access first.** Sign in to the
   [Entra](https://entra.microsoft.com) and
   [Exchange](https://admin.exchange.microsoft.com) admin centers and confirm
   the roles above. If Microsoft 365 was bought through a reseller, the account
   may not have them. Also look in Entra under **Enterprise apps → Application
   policies**. A policy counts if its status is **On** and its mode is
   **Enforce**: "Block password addition" blocks the client secret in step 5, and
   "Restrict max password lifetime" can make it expire sooner than six months. If
   a missing role or the first policy stands in the way, stop here: do not move
   the tenant or loosen a policy for this.

   Then, in PowerShell, run `Install-Module ExchangeOnlineManagement` (once),
   `Connect-ExchangeOnline` and `(Get-OrganizationConfig).IsDehydrated`. If that
   says `True`, step 4 first needs `Enable-OrganizationCustomization`. That is
   run once and changes the whole organization, so get the adult owner's approval
   for it by name.
2. **Choose two mailboxes.** Alerts go *to* one that a person reads. Send them
   *from* a separate shared mailbox used for nothing else, such as
   `alerts@specboundapp.com`, with sign-in blocked. It needs no license. Do not
   send from the public support mailbox: anyone who got hold of the credential
   could write to users in its name.
3. **Register the app** in Entra: single tenant, no redirect address. Remove
   the `User.Read` permission it starts with and add no others. Do not create a
   secret yet. For the next step, copy the Application ID and Object ID from
   **Enterprise apps**; the Object ID under App registrations is a different one.
4. **Let it send as that one mailbox**, in Exchange Online PowerShell:

   ```powershell
   Connect-ExchangeOnline
   Get-Recipient -Filter "EmailAddresses -eq '<sending mailbox>'"   # must list that mailbox only
   New-ServicePrincipal -AppId <application id> -ObjectId <object id> -DisplayName "Specbound alerts"
   New-ManagementScope -Name "Specbound alert sender" -RecipientRestrictionFilter "EmailAddresses -eq '<sending mailbox>'"
   New-ManagementRoleAssignment -App <object id> -Role "Application Mail.Send" -CustomResourceScope "Specbound alert sender"

   # Keeps that mailbox's mail inside, even if the credential leaks. Exchange
   # counts guests and mail users in your directory as inside.
   New-TransportRule -Name "Specbound alerts stay internal" -From <sending mailbox> -SentToScope NotInOrganization -RejectMessageReasonText "Internal alerts only."

   Test-ServicePrincipalAuthorization -Identity <object id> -Resource <sending mailbox>     # InScope must be True
   Test-ServicePrincipalAuthorization -Identity <object id> -Resource <receiving mailbox>   # InScope must be False
   Disconnect-ExchangeOnline
   ```

   The test ignores anything granted in Entra, so also check that the app's
   **Permissions** page there is empty. Changes can take up to two hours to
   apply.
5. **Add the settings** in the Supabase dashboard (Edge Functions → Secrets):
   `ALERT_GRAPH_TENANT_ID`, `ALERT_GRAPH_CLIENT_ID`, `ALERT_MAIL_FROM` and
   `ALERT_MAIL_TO`. Then, with both pages open, create one client secret in Entra
   that lasts six months at most and paste its value straight into
   `ALERT_GRAPH_CLIENT_SECRET`. Entra shows it only once; keep no other copy. Set
   a reminder for two weeks before it expires.
6. **Turn it on and test it.** Deploy with
   `supabase functions deploy account-deletion-alert --remote=<project-ref>`. In
   the SQL Editor, run `1_install.sql`, then `2_verify.sql`, where every `ok`
   must be true. Then send a harmless test message:

   ```sql
   select private.request_account_deletion_alert();
   ```

   A minute later, look up the answer, with the number that returned:

   ```sql
   select status_code, content, error_msg from net._http_response where id = <number>;
   ```

   | Answer | Meaning |
   |---|---|
   | `200` | Microsoft accepted it. **It works only once the message has arrived in the mailbox**; check the junk folder |
   | `401` | The recovery secret differs between Vault and the function settings. Recovery is stopped too, so fix this at once (`docs/OPERATIONS.md` §5) |
   | `503` | A setting is missing or malformed, or an address is not at `specboundapp.com` |
   | `502` | Microsoft refused or did not answer. See the function's log, below |
   | A row without a status | The function could not be reached or did not answer in time; `error_msg` says which |
   | No row | Not finished yet. If there is still none after two minutes, `pg_net` has stopped |

   | Log | Likely cause |
   |---|---|
   | `token failed 400` or `401` | Wrong tenant or application ID, or a wrong or expired client secret |
   | `send failed 403` | The permission from step 4 is missing or not active yet |
   | `send failed 404` | The sending mailbox does not exist |
   | Either, without a number | No answer in time, or a network problem |

   If it does not work, run `3_rollback.sql` until it is fixed. Later on,
   `select * from private.account_deletion_alerts order by alert_day desc;` shows
   the days on which an alert was requested. `accepted = false` an hour after the
   last attempt means that Microsoft's acceptance was not confirmed in time. A day
   without a row does not prove that nothing was wrong: if `pg_net` has stopped,
   the hourly job fails instead, which only cron's history shows.
7. **Update `docs/OPERATIONS.md`**: §10.16, to say that alerts are on and where
   they go, and §5, because the recovery secret can then also send an alert.

**To stop the alerts**, run `3_rollback.sql`. A request that is already waiting
to be sent still goes out.

**If the credential leaks**, delete the app under **App registrations** in Entra.
That removes its secrets and its access too; deleting only the secret, or only
the entry under Enterprise apps, is not enough. Then delete it permanently under
**Deleted applications**; its owner, who is whoever registered it, and an
Application Administrator can do that. Until then it can be restored for 30 days,
secrets included. Access that Microsoft has already issued can keep working for up
to 90 minutes.

**To renew the client secret** before it expires: add a second one, replace the
setting, send the test message, then delete the old one.

## Known limits

- Microsoft says client secrets
  [should not be used in production](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials)
  and prefers certificates. This uses one because it is easier to set up
  correctly, and a certificate's private key would be stored in the same place.
  One mailbox, send-only access and a short life limit the damage if it leaks.
  The adult owner should accept this before step 3, or ask for certificate
  support to be added first.
- Function secrets are shared by the whole project: every Edge Function can read
  them, and so can anyone allowed to deploy one.
- The function accepts the same secret as `account-deletion-recovery`, so that
  there is no second one to create and renew. Anyone holding it could also send
  these alerts, with false counts, but only to Specbound's own mailbox.

## Tests

`supabase/functions/account-deletion-alert/index.test.ts` covers the function
with a fake network. `supabase/tests/integration/account_deletion_alerts.integration.mjs`
runs these scripts on a disposable local stack. Neither can send an email, so
only step 6 proves that Microsoft delivers it.
