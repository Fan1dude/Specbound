# API keys, and leaving the legacy ones

Supabase has two generations of API keys. The legacy pair (`anon` and `service_role`) goes away in [early 2027](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys). The current ones are publishable keys (`sb_publishable_...`, made for browsers) and secret keys (`sb_secret_...`, which bypass every access rule and must never leave a server).

| Part of Specbound | Key it uses |
|---|---|
| The site (`js/core/config.js`) | Publishable |
| `delete-account`, `account-deletion-recovery`, `product-metadata` | The secret or publishable key named `default`. If there is none, the legacy key, and the function's log then says `LEGACY_API_KEY` (`supabase/functions/_shared/apiKeys.ts`) |
| Scheduled database jobs | None; they send `x-recovery-secret` |
| GitHub Actions, Cloudflare Pages | None |

Supabase gives these keys to every function by itself. Nobody has to copy, set or see one.

## Switching the legacy keys off

**Not done yet.** The functions running in production were deployed on 2026-12-23 or earlier and read only the legacy keys, so switching those off today would stop all three. Get the owner's approval for steps 2 and 5.

1. In the dashboard, **Settings → API Keys**, check that a publishable key and a secret key named `default` exist. Don't reveal them.
2. From `main`, deploy `account-deletion-recovery` alone, because it can be tested without deleting anything:

   ```
   supabase functions deploy account-deletion-recovery --remote=<project-ref>
   ```

   Send it one request (`docs/DEPLOYMENT.md` §8.2). `200` means its key works. **Go on only then**: the function uses a legacy key only if there is no current one, not if Supabase refuses the current one.

   ```
   supabase functions deploy product-metadata --remote=<project-ref>
   supabase functions deploy delete-account --remote=<project-ref>
   ```

   To go back, check out `58ec5bb`, the last version that reads only the legacy keys, and deploy the same functions from there. That works until step 5.
3. Test the other two.
   - `product-metadata`: signed in, add a product to a draft by its link.
   - `delete-account`: a full test would delete an account, so don't do one. This only starts the function and must answer `200`; its keys and its deletion code are the same as the recovery function's:

     ```
     curl -i -X OPTIONS https://<project-ref>.supabase.co/functions/v1/delete-account
     ```

   - In the logs of all three, look for `LEGACY_API_KEY` and for errors. There must be neither.
4. Look for anything else that still uses a legacy key: scripts on your own computers, other services, saved requests. Supabase has no list of who uses a key.
5. Under **Settings → API Keys**, deactivate the legacy keys. This can be undone in the same place.
6. Straight away, open the site signed out and signed in, open a build with pictures, and repeat the tests from steps 2 and 3. An hour later, check that the scheduled jobs still succeed (`docs/OPERATIONS.md` §10.16).
7. Update `docs/OPERATIONS.md` §5. From then on, the key to replace after a leak is the secret key, as described [below](#replacing-the-secret-key), and no longer the service-role key.

If something stops working, activate the legacy keys again, find what used them, and move it over. If a legacy key may have leaked, don't activate them again: follow [Supabase's steps for a leaked key](https://supabase.com/docs/guides/security/rotate-leaked-api-keys) to the end, including revoking the legacy JWT secret.

## Replacing the secret key

The functions use the secret key named `default`. Create the new key before deleting the old one, and nothing stops in between:

1. In the dashboard, create a second secret key under another name, for example `default_2`.
2. In `supabase/functions/_shared/apiKeys.ts`, make `secretKey` read that name. `publishableKey` must go on reading `default`. `apiKeys.test.ts` beside it names the key too. Deploy the three functions and test them as above.
3. Only then delete the old key. It cannot be brought back.
4. Straight away, send the recovery function one more request, and look at its log. It uses the new key if it answers `200` and the log, from step 2 on, shows no `LEGACY_API_KEY`. Before step 3, a `200` proves nothing, because the old key works too. This says nothing about `delete-account`: check that the dashboard shows it as deployed in step 2, too, and that its log has no `LEGACY_API_KEY` since then. If anything is different, the deployment in step 2 did not work. Repeat it; until then, no account can be deleted, unless the legacy keys are still active.

**If the key may have leaked, delete it first.** Whoever has it can read and change everything. Until the functions read the new key, account deletion is refused before anything is removed (unless the legacy keys are still active: then the functions use those), and unfinished deletions wait and are retried.

## Testing locally

`supabase start` gives the functions both generations, so `supabase/tests/integration/account_deletion.integration.mjs` covers the current keys. The fallback is covered by `supabase/functions/_shared/apiKeys.test.ts`.
