# Operations

**Status: updated 2026-12-23 for account deletion, credentials and backups; the rest current as of Milestone 27A PR4 (documentation-only), 2026-08-15.** Companion to `docs/DEPLOYMENT.md` (initial setup) — this document covers the ongoing day-to-day of running Specbound in production: redeploying, rolling back, releasing changes, rotating credentials, updating dependencies, and what to do when something breaks. §10 onward (added by Milestone 27A PR4) cover manual account deletion, staff bootstrap, an incident runbook, and adult-owner-gated checklists for backups/monitoring and Storage configuration.

**A note on scope for §10-§14**: Specbound's owner is a minor. Legal publication, age-policy decisions, external-account ownership, production moderator bootstrap, and handling of account-deletion requests all require an adult owner/guardian's direct action or explicit authorization — every section below states exactly where that gate applies. As of 2026-12-23, §10's manual deletion, §11's bootstrap and §14's change have never been carried out in production. A backup and a test restore (§13.2) have.

---

## 1. Redeployment

Nothing special — push to the production branch. Cloudflare Pages auto-builds and auto-deploys on every push (see `docs/DEPLOYMENT.md` §4). There is no separate "trigger a redeploy" step for a normal code change; the deploy *is* the push.

To force a redeploy with no code change (e.g. after a Cloudflare-side issue, or to pick up a dashboard setting change that needs a fresh build): Cloudflare dashboard → Pages project → **Deployments** → **Retry deployment** on the latest one, or push an empty commit (`git commit --allow-empty -m "Trigger redeploy"`).

## 2. Rollback

Full procedure in `docs/DEPLOYMENT.md` §13. Summary: Cloudflare dashboard → Deployments → pick the last known-good one → promote it to production. Immediate, no rebuild, no git operation needed. Use this the moment a deploy is suspected bad — don't wait to diagnose the root cause first; roll back, then investigate calmly with the site already stable.

## 3. Releasing updates

This is a solo/small-scale project today (single `master` branch, no staging environment — see `docs/milestones/MILESTONE_9_PHASE_9D_ARCHITECTURE.md` §1.5 for why a dedicated staging branch isn't recommended). The release flow:

1. Make the change locally, verify it against the local dev server (`.claude/nocache_server.py` on port 8431) as this project has done throughout Milestones 1-9.
2. Commit with a clear message describing *why*, not just *what* (matches this project's established commit convention — see recent commits for examples).
3. Push to the production branch. This *is* the release — no separate "deploy step" or "release cut" process exists or is needed for a project this size.
4. Run the relevant subset of the smoke-test checklist (`docs/DEPLOYMENT.md` §12) against the live production URL after the deploy completes.
5. For anything touching Storage, RLS, or auth specifically: don't skip the smoke test. This app's history (Migrations A/B/C) shows exactly how subtle and high-consequence a mistake in that area can be — see `docs/STORAGE_ARCHITECTURE.md` and `docs/AUTH_ARCHITECTURE.md`.

**Database migrations are a separate, manual process**, unrelated to Cloudflare Pages deploys: this project has no automated migration runner. New migrations go in `supabase/migrations/` (sequential, zero-padded, with a matching rollback file in `supabase/rollbacks/` — kept in a separate folder so a real Supabase project's tooling doesn't mistake a rollback for a forward migration, logged in `supabase/migrations.md`) and are run manually in the Supabase SQL editor — the implementation environment has never had direct database execution access, by design. A Cloudflare Pages deploy never touches the database; a migration never touches the deployed site. Keep these two release paths mentally separate.

## 4. Cache invalidation

Automatic on every Cloudflare Pages deploy — see `docs/DEPLOYMENT.md` §10 for the full reasoning (and why this app deliberately does *not* set custom long-lived cache headers). Nothing to do here in normal operation. If a stale-asset issue is ever suspected: Cloudflare dashboard → Caching → **Purge Cache**, as a manual fallback.

## 5. Rotating credentials

The only credential this app's client code holds is `SUPABASE_KEY` in `js/core/config.js` — the publishable (`sb_publishable_...`) key, safe for public exposure by design (it's meant to be shipped to every browser; see `docs/STORAGE_ARCHITECTURE.md` §1 for why this doesn't grant broad access — RLS is the real security boundary, not key secrecy).

To rotate it (e.g. as a periodic hygiene practice, or if ever suspected compromised in a way that matters — unlikely given it's meant to be public, but Supabase does allow regenerating it):

1. Supabase dashboard → Project Settings → API → regenerate the publishable key.
2. Update `SUPABASE_KEY` in `js/core/config.js` to the new value.
3. Commit and push — this deploys like any other code change (§3).
4. **Old key behavior**: confirm with Supabase's current documentation whether the old key is invalidated immediately or has a grace period — plan the rollout window accordingly so there's no gap where neither key works for in-flight users.

**Service-role key.** `delete-account` and `account-deletion-recovery` use the project's service-role key, which bypasses every access rule, so a leak would be urgent. Supabase gives it to every Edge Function as `SUPABASE_SERVICE_ROLE_KEY`. It is never in this repository, in Cloudflare or in the browser, and nobody needs to handle it.

It is one of Supabase's two legacy keys, so it cannot be replaced on its own: a new secret key takes over, and then both legacy keys are switched off. That stops every Edge Function whose **deployed** version still reads the legacy keys. On 2026-12-23 all three did. Merging a change to their code does not change that; deploying it does. Supabase is deprecating the legacy keys in early 2027, so move the functions to the new ones (`SUPABASE_SECRET_KEYS`, `SUPABASE_PUBLISHABLE_KEYS`) before then. If `docs/API_KEYS.md` exists, it has the steps.

To replace it:

1. Unless someone is already using the leaked key, first deploy versions of all three functions that read the new keys, and test each one.
2. Follow [Supabase's steps for a leaked key](https://supabase.com/docs/guides/security/rotate-leaked-api-keys) **to the end, including revoking the legacy JWT secret**. Until that is revoked, the leaked key can still be accepted. If someone is using the key, do this first: the three functions stop and people may have to sign in again, but the rest of the site uses the publishable key above.
3. Confirm in the dashboard that both legacy keys are off and the legacy JWT secret is revoked.
4. Only then send the recovery function one request (`docs/DEPLOYMENT.md` §8.2) and confirm it answers `200`. Before step 3, a `200` only shows that the old key still works.

**`ACCOUNT_DELETION_RECOVERY_SECRET`**, `account-deletion-recovery`'s own secret (`docs/DEPLOYMENT.md` §8.2): make a fresh random value and set it in the dashboard (Edge Functions → Secrets), never on a command line. Then give the Vault secret `account_deletion_recovery_secret`, which the schedule reads, the same value, and check with one request as above. Until the two match, recovery is refused and nothing is deleted. Unlike the service-role key, this secret grants no access to anything OTHER than triggering this one recovery worker — a compromise is lower-severity, but still worth treating as real: someone holding it could force extra (harmless, idempotent, bounded-retry) recovery passes, but could not read or modify any data this function's own restricted RPCs don't already expose to `service_role`.

If a future function needs its own secret, do the same: a Supabase Function secret, never a repository file or a Cloudflare Pages environment variable.

## 6. Dependency updates

This app has exactly **one** runtime dependency: the Supabase JS client. The site ships its own copy, `js/vendor/supabase-js.js`: the browser build from npm, unchanged. `tools/ci/package.json` names the version, `package-lock.json` beside it holds npm's checksum, and CI fails if the copy is anything else. Nothing is installed when the site is deployed.

To update:

1. The current version is in `tools/ci/package.json`.
2. Read the [changelog](https://github.com/supabase/supabase-js/releases) up to the version you want. Take one that has been out for at least a week, unless it fixes a security problem: malicious releases are usually found within days.
3. In `tools/ci`, run `npm install --ignore-scripts --save-exact --save-dev @supabase/supabase-js@<version>`, then `node check-vendored-code.js --write`.
4. Test locally against the dev server — sign in, sign up, upload an image, publish a build, check comments/likes/follows — the full surface that touches the Supabase client.
5. Push. Verify against production after deploy (§3, §9 smoke tests).

Google Fonts and the Supabase project's own API/Storage/Auth endpoints are the only other external dependencies — neither is a "package" to version/update; they're services consumed via URL, unaffected by this process.

## 7. Error monitoring

An error that nothing on the page caught is reported to the database (`0065_client_errors.sql`, `js/core/errorMonitoring.js`). There is no other service and no other key. Not reported: a page whose scripts do not start at all, because one of them is missing or broken after a deploy. The reporter is one of them, so open the site after every deploy (§9).

**What is kept:** one row for each error and page: how often and when it happened, the message, up to ten places in our own files, the page without anything after the `?`, the browser, and whether anybody signed in was among them. Who it was is not kept.

**What never gets there** (§13.4): a message can quote what somebody wrote. Only messages that browsers themselves write about code, such as "build is not defined", are sent as they are (the list is in `errorMonitoring.js`). Of any other, only the kind of error and its place in our files are sent, with `[text]` for the rest. Errors of browser extensions are not reported.

**Limits:** five reports for each page somebody opens, and 200 new errors in a day for everybody together. An error is deleted 30 days after it was first seen, when the next report comes in; one that still happens starts again. Whoever wants to can send made-up errors, and with enough of them keep the real ones out. Take them as hints, and an empty table not as proof that all is well.

**Looking at them:** nobody can read the table through the site. In the SQL editor of the Supabase dashboard, weekly and after a deploy (§9):

```sql
select last_seen, times, page, message, stack, signed_in, user_agent
from public.client_errors order by last_seen desc limit 50;
```

Errors that a page catches and shows, such as "Could not load this project", are not in there. They are only in the browser's console.

**Why not a third-party service (Sentry, etc.) instead**: not ruled out permanently — if error volume or team size grows, a dedicated tool's stack-trace grouping and alerting genuinely earns its keep. At today's scale (solo/small-scale, per §3), it's an extra account, an extra script tag to add to the CSP `script-src` (§9's "CSP footprint" item), and a dependency this app doesn't otherwise have, for a problem the existing backend already solves adequately.

## 8. Incident response basics

Until the above is implemented, the same manual constraint applies: there is no way to be automatically notified of a client-side error today.

Given that constraint, incident response for this app is necessarily more manual:

1. **If a user reports something broken**: reproduce it yourself against production first (not the dev server) — open the browser console, check `read_network_requests`-equivalent (or your browser's Network tab) for failed requests, check for CSP violations if the symptom looks resource-related.
2. **If a deploy is the suspected cause**: roll back immediately (§2) before diagnosing — don't leave production broken while investigating.
3. **If Supabase itself is down or degraded**: check [Supabase's status page](https://status.supabase.com) — this app has no fallback/offline mode, since every real feature (auth, data, storage) depends on Supabase being reachable. Nothing to do on the Specbound side except wait and communicate, unless the outage reveals a specific bug in this app's own error handling (e.g. an unhandled rejection instead of a graceful toast) — that would become a normal bug fix + release (§3).
4. **If somebody's personal data may have been seen**: go to §12.14 first.
5. **If a security issue is discovered** (e.g. an RLS gap like the ones found and fixed in Migrations A/B/C): treat with the same rigor this project already established — audit live via the anon key first, design a scoped migration with a rollback file, verify anonymous/owner/cross-user behavior explicitly before and after, document in `supabase/migrations.md`. Do not patch RLS live in the Supabase dashboard without a corresponding tracked migration file — that's exactly the untracked-policy problem Migration A (`0017_storage_rls_hardening.sql`) had to clean up.
6. **If credentials need emergency rotation**: see §5. A leaked publishable key is not urgent: it is public anyway, and RLS is the real boundary. A leaked service-role key is.

## 9. Production maintenance

Recurring things worth checking periodically, not because anything is currently wrong, but because they're easy to forget on a project with no automated reminders:

| Item | Frequency | What to check |
|---|---|---|
| `client_errors` table (§7) | Weekly, or after any deploy touching a high-traffic page | New rows since the last check — anything recurring or new since the last deploy? |
| Supabase JS client (§6) | Occasionally | Is a newer Supabase JS client version available? Worth the upgrade? |
| **[The weekly check](WEEKLY_CHECK.md)** | Weekly | One query for everything that the database can say about itself, and what to do about it. It contains the next row, `client_errors` and the sizes of §9.1 |
| Account deletions (§10.16) | Weekly, until alerts are connected | `select * from public.account_deletion_health();` — does anything need a person? |
| Room and traffic (§9.1) | Monthly | How far are the database, the files and the traffic from what the plan includes? |
| Backups (§13) | Monthly | How old is the newest backup, is there a copy on another device, and has one been restored as a test? Also whether the project's plan still matches actual data-loss tolerance (tracked as **L4** in the original audit, part of Phase 9E) |
| SMTP/email provider | Monthly, with one password reset for the own account | Custom SMTP is configured (Microsoft 365, 30 emails an hour, seen on 2026-12-30). Microsoft begins to end its sign-in toward the end of January 2027: see `EMAIL_READINESS.md` (tracked as **L9**) |
| Domain/SSL | Rarely (Cloudflare auto-renews) | Spot-check the site is still serving over valid HTTPS |
| `robots.txt`/`sitemap.xml` accuracy | When new public pages are added | New static pages (e.g. a new category) should be added to `sitemap.xml`; new private/account pages should be added to `robots.txt`'s disallow list, matching the pattern in `docs/DEPLOYMENT.md` §11 |
| Dead code / duplication | Periodically | Phase 9C found real recurrence of "imported but fully dead" CSS and duplicated utilities even after an earlier (8D) cleanup pass — worth an occasional fresh audit rather than assuming one cleanup pass is permanent |
| CSP footprint | Whenever a new external resource is added | Any new external script/font/API host must be added to `_headers`' CSP *before* the code that uses it ships, or it will be silently blocked in production (verify via the same meta-tag/temporary-header technique used during Phase 9D implementation — see `docs/DEPLOYMENT.md` §10) |

### 9.1 Room and traffic

The Free plan [includes](https://supabase.com/pricing) 500 MB of database, 1 GB of files and 5 GB of traffic a month (seen on 2026-12-23). In the SQL Editor:

```sql
select pg_size_pretty(pg_database_size(current_database())) as database,
    (select pg_size_pretty(coalesce(sum((metadata ->> 'size')::bigint), 0)) from storage.objects) as files;
```

The traffic is only in the dashboard, under Usage. `supabase/schedules/size-alerts` can send an email at 80 % of the first two; it is not installed.

If it gets tight: find out what takes the room, before deleting anything.

```sql
select relname, pg_size_pretty(pg_total_relation_size(oid)) as size from pg_class
where relkind = 'r' order by pg_total_relation_size(oid) desc limit 10;

select owner_id, count(*) as files, pg_size_pretty(sum((metadata ->> 'size')::bigint)) as size
from storage.objects group by owner_id order by sum((metadata ->> 'size')::bigint) desc limit 10;
```

One account far above the others: look at what it does (§8). Otherwise the site has grown, and the adult owner decides about a paid plan.

## 10. Account deletion (manual, staff-run)

> **Production-use disclaimer**: this procedure has **never been executed against production**. It was rehearsed from start to finish on 2026-12-23 (UTC), but only on a disposable local stack. Using it against real production data requires, every time: separate adult-owner authorization for that specific case (§10.2), independent identity verification (§10.1), a backup taken the same day (§10.5), and a fresh re-read of this entire section against the live schema immediately before use. Schemas drift; a stale reading of this document is not a substitute for re-checking it.

**Self-service deletion has been live since 2026-12-23** (Settings → Delete Account; `docs/DEPLOYMENT.md` §8.1/§8.2 has the design, rollout and verification results). Use it wherever the owner can still sign in. This manual procedure is the fallback for an owner who has lost access and cannot confirm their password. It remains staff-run and gated on adult-operator approval. **Nothing is deleted by hand:** the operator records an approved deletion, and the same worker that finishes self-service deletions carries it out, with the same checks for legal holds (§10.15) and file ownership. It reflects the approved decision to hard-delete a departing user's published builds along with their account — not a soft-delete or anonymization.

**Resuming after Auth deletion, once the former user's own JWT no longer works** — a gap an earlier review of this same flow explicitly disclosed as unaddressed: once `auth.admin.deleteUser()` succeeds, `delete-account` cannot be invoked again for that account (there is no longer any valid session to invoke it with), so a Storage-cleanup failure, or an Auth-deletion failure itself, previously had no path to resolution beyond a support operator manually inspecting `account_deletion_jobs`. `0050_account_deletion_recovery.sql` + `supabase/functions/account-deletion-recovery` close this: a restricted, secret-gated worker (never reachable with a normal user session, at any role — see that function's own header for the full security-boundary reasoning) claims unfinished jobs via `FOR UPDATE SKIP LOCKED`, clears any content that is left, retries Auth deletion idempotently (an already-gone user counts as success, not failure), removes files in batches (never marking the job complete while one is left), and moves a job to `'failed'` — the existing, documented "requires manual attention" state — once its bounded retry count is exhausted, or if some files need a person. It has run every 15 minutes in production since 2026-12-23 (`docs/DEPLOYMENT.md` §8.2); §10.16 covers a job it gives up on.

Every schema fact cited below (column nullability, constraint definitions, `ON DELETE` behavior) was confirmed by direct, read-only queries (`information_schema.columns`, `pg_constraint`) against the linked production project on 2026-08-15, not assumed from memory. The foreign keys were checked again on 2026-12-23.

### 10.1 Intake and identity verification

An owner who can sign in should use Settings → Delete Account instead. Anyone else writes to `support@specboundapp.com`, the contact address the adult owner chose (27B decision packet, item 3). Whatever channel a request arrives on:

1. Verify the requester's identity is genuinely tied to the account in question before doing anything else — this procedure never acts on an unverified claim of ownership.
2. Record the request and verification outcome wherever 27B's process specifies (not in this repository, and never with the account's real identifiers committed anywhere in git history). See §10.13 for exactly how the verified identifier itself must be handled from this point forward.

### 10.2 Adult-operator approval

No step past this point runs without a specific adult operator's explicit go-ahead for *this* request. Approval of the procedure existing is not approval to run it — each real deletion is its own authorization event.

### 10.3 Read-only dry-run inventory

Run every query below before touching anything. `<TARGET_USER_ID>` is a placeholder — substitute the real id only at execution time; see §10.13 for how long it may be retained afterward. The goal of this section is that the operator can see the **complete blast radius** — every table this deletion touches, and exactly how — before authorizing anything irreversible; the categorized reference table at the end of this section summarizes it. **Run the queries one at a time:** the SQL Editor shows only the last result of whatever you run together, so a legal hold could go unseen.

**Identity and role holdings:**

```sql
-- 1. Confirm that this is the account the request is about (operator's own verification only — see §10.13)
select u.id, u.email, p.username, u.created_at
from auth.users as u left join public.profiles as p on p.id = u.id
where u.id = '<TARGET_USER_ID>';

-- 2. Role holdings
select role, granted_at, granted_by from public.profile_roles where user_id = '<TARGET_USER_ID>';

-- 2a. Active legal hold (§10.15). Any row means stop.
select placed_at from public.legal_holds where user_id = '<TARGET_USER_ID>' and released_at is null;

-- 2b. A deletion has already started. Any row means stop; §10.14 explains each state.
select id, state from public.account_deletion_jobs where former_user_id = '<TARGET_USER_ID>';
```

**Staff-safety check — two separate facts on purpose, never conflate them:**

```sql
-- 3a. Does the target itself currently hold 'staff'? This MUST be checked before query 3b means
--     anything. If this is false, query 3b's result is not relevant to this deletion at all.
select exists (
  select 1 from public.profile_roles where user_id = '<TARGET_USER_ID>' and role = 'staff'
) as target_is_staff;

-- 3b. Count of OTHER verified staff accounts (target already excluded either way). Only apply the
--     "would leave zero staff" abort criterion (§10.4) when 3a is true. A low or zero count here
--     when 3a is FALSE — e.g. because no bootstrap (§11) has happened yet — is not itself a reason
--     to block deleting an account that was never staff.
select count(*) as other_staff_accounts
from public.profile_roles
where role = 'staff' and user_id <> '<TARGET_USER_ID>';

-- 4. Moderation actions this account took — informational only. The audit rows survive the deletion
--    with this person's id removed (moderation_actions.actor_id is ON DELETE SET NULL since 0045).
select count(*) as moderation_actions_authored
from public.moderation_actions
where actor_id = '<TARGET_USER_ID>';
```

**Content this account owns or authored directly:**

```sql
-- 5. Published/private builds owned by this account (builds.user_id has NO foreign key at all —
--    nothing cascades here automatically; the worker deletes exactly this list, §10.7)
select id, title, slug, visibility, created_at
from public.builds
where user_id = '<TARGET_USER_ID>';

-- 6. Build revisions authored by this account, independent of builds.user_id — build_revisions.user_id
--    carries no required relationship to builds.user_id, so this can in principle diverge from query 5
select id, build_id, version, created_at
from public.build_revisions
where user_id = '<TARGET_USER_ID>';

-- 7. Drafts — informational only; project_drafts.user_id cascades automatically once the Auth user
--    is deleted (§10.7), listed here only so the operator knows what will be removed
select id, title, updated_at from public.project_drafts where user_id = '<TARGET_USER_ID>';
```

**Community activity — all CASCADE-deleted automatically by the Auth admin call (§10.7). Nothing here needs a manual delete step; these queries exist purely so the operator sees the full blast radius before authorizing:**

```sql
-- 8. Comments authored by this account
select count(*) from public.comments where user_id = '<TARGET_USER_ID>';

-- 9. Likes given by this account
select count(*) from public.likes where user_id = '<TARGET_USER_ID>';

-- 10. Saved builds (private bookmarks) belonging to this account
select count(*) from public.saved_builds where user_id = '<TARGET_USER_ID>';

-- 11. Follows in both directions
select count(*) as accounts_this_user_follows from public.follows where follower_id = '<TARGET_USER_ID>';
select count(*) as accounts_following_this_user from public.follows where following_id = '<TARGET_USER_ID>';

-- 12. Connected social accounts (e.g. Discord)
select count(*) from public.social_connections where user_id = '<TARGET_USER_ID>';

-- 13. Saved Setup-technology categories
select count(*) from public.saved_setup_categories where user_id = '<TARGET_USER_ID>';

-- 14. Notifications in both directions. The actor-direction count is the one that silently removes
--     entries from OTHER users' notification history, not just this account's own.
select count(*) as notifications_received from public.notifications where recipient_id = '<TARGET_USER_ID>';
select count(*) as notifications_sent_to_others_that_will_be_deleted
from public.notifications
where actor_id = '<TARGET_USER_ID>' and recipient_id <> '<TARGET_USER_ID>';

-- 15. Catalog-moderator membership, and any grants this account made to others as a catalog moderator
select count(*) as catalog_moderator_membership from public.catalog_moderators where user_id = '<TARGET_USER_ID>';
select count(*) as catalog_moderator_grants_made from public.catalog_moderators where granted_by = '<TARGET_USER_ID>';

-- 16. Component submissions — as the submitter, and separately as the reviewing moderator
select count(*) as component_submissions_made from public.component_submissions where submitted_by = '<TARGET_USER_ID>';
select count(*) as component_submissions_reviewed from public.component_submissions where moderator_id = '<TARGET_USER_ID>';
```

**Open moderation/legal context and anonymized-retention content:**

```sql
-- 17. Open reports filed by this account, and reports this account reviewed as a moderator
select id, status, created_at from public.content_reports where reporter_id = '<TARGET_USER_ID>';
select id, status, reviewed_at from public.content_reports where reviewed_by = '<TARGET_USER_ID>';

-- 18. Feedback submissions — survive deletion with user_id set to null (existing, intentional
--     privacy design from Milestone 26 — no action needed, informational only)
select count(*) from public.feedback_submissions where user_id = '<TARGET_USER_ID>';
```

**Files** (also read-only):

```sql
-- 19. Every file with any link to this account. Being listed does not mean it will be deleted:
--     see §10.8.
select unnest(public.capture_account_files('<TARGET_USER_ID>')) as file;
```

A few old files have no recorded owner and no link to any account, so neither this nor self-service deletion can find them. They are private.

**Complete blast-radius reference** — every table this deletion touches, grouped by exactly how:

| Table / column (scoped to the target) | Behavior | Notes |
|---|---|---|
| `builds.user_id` | Deleted by the worker | No FK at all; cascades further on its own |
| `build_revisions.user_id` | Cleared by the worker, not deleted | Blocking FK, `NO ACTION` |
| `profiles.id` | Deleted by the worker | No FK to `auth.users` at all, hence the known orphan (§10.12) |
| `project_drafts.user_id` (→ `project_media`) | Deleted by the worker | Would also cascade |
| `comments.user_id` | Cascade | Removed with the Auth account (§10.7), like every "Cascade" row below |
| `likes.user_id` | Cascade | " |
| `saved_builds.user_id` | Cascade | " |
| `follows.follower_id` / `.following_id` | Cascade | Both directions |
| `social_connections.user_id` | Cascade | " |
| `profile_roles.user_id` | Cascade | " |
| `content_reports.reporter_id` | Cascade | Reports they filed are deleted, not retained |
| `catalog_moderators.user_id` | Cascade | " |
| `component_submissions.submitted_by` | Cascade | " |
| `saved_setup_categories.user_id` | Cascade | " |
| `account_deletion_challenges.user_id` | Cascade | " |
| `agreements.user_id` | Cascade | What they agreed to, and when |
| `write_counts.user_id` | Cascade | For the limits of `0060` and `0066`: how often they wrote last, for each kind, and since when |
| `notifications.recipient_id` / `.actor_id` | Cascade | Both directions; actor-direction rows removed from OTHER users' history too |
| `content_reports.reviewed_by` | `SET NULL` (anonymized) | Reports they reviewed survive, attribution removed |
| `feedback_submissions.user_id` | `SET NULL` (anonymized) | Existing Milestone 26 privacy design. The message and `page_url` stay as they were, and can name the person |
| `beta_invites.created_by` / `.used_by` | `SET NULL` | |
| `components.created_by` | `SET NULL` | |
| `catalog_moderators.granted_by` | `SET NULL` | |
| `component_submissions.moderator_id` | `SET NULL` | |
| `profile_roles.granted_by` | `SET NULL` | |
| `moderation_actions.actor_id` | `SET NULL` (anonymized) | Audit rows survive, attribution removed (since `0045`) |
| `legal_holds.placed_by` / `.released_by` | `SET NULL` | |
| `legal_holds.user_id`, `account_deletion_jobs.former_user_id`, `moderation_actions.target_id`, `content_reports.target_id` | Kept | No FK, on purpose: these records outlive the account and still hold its id |
| `build_view_cooldowns.viewer_key` | Deleted by the worker | Since `0057`. When this account last viewed each public build. No FK: the key holds the id as text |
| `auth.audit_log_entries` | Kept, if it is switched on | Supabase Auth's own log, which holds the email address. Empty in production (checked 2026-12-23) |
| `storage.objects` | Removed by the worker, or left for a person | See §10.8 |

### 10.4 Abort / escalation criteria

Stop and do not proceed past this point if any of the following are true:

- **Staff-safety**: query 3a shows the target holds `'staff'`, **and** query 3b shows zero other verified staff accounts — escalate to §11.6 (grant a second staff account through the normal RPC first) rather than proceeding. If query 3a shows the target does **not** hold `'staff'`, this criterion does not apply at all, regardless of what 3b shows. Never bootstrap a replacement staff account or grant any role as part of resolving this criterion inline — §11's bootstrap procedure is separate, independently authorized, and run on its own, never folded into a deletion.
- **Legal hold**: query 2a returns a row (§10.15).
- Query 2b returns a row — a deletion has already started (§10.14).
- Any open `content_reports` or unresolved moderation/legal retention need touches this account (query 17) — resolve or explicitly document the retention decision first.
- Identity was not independently verified (§10.1), or approval did not come from an adult operator (§10.2).

**Audit-record durability**: the `account_deleted` row §10.6 inserts is attributed to the verified adult operator (`actor_id`), never the departing target — §10.6 always uses the operator's id for `actor_id`, and refuses if the two are the same. If that operator's own account is ever deleted, this row survives without their id (`ON DELETE SET NULL` since `0045`).

### 10.5 Same-day backup

Take a backup by hand the same day (§13.2) and check it before proceeding; do not rely on a managed restore point (§13.1). This procedure is irreversible once the worker starts (§10.11) — never run it without a backup.

### 10.6 Starting the deletion

Run this as `postgres`. It records the approved deletion and queues it; the worker does the rest (§10.7). Either all of it happens or none of it. **Check both ids once more against §10.1 before running it.**

```sql
do $$
declare
  v_target uuid := '<TARGET_USER_ID>';
  v_operator uuid := '<OPERATOR_USER_ID>';
begin
  -- Waits for a legal hold being placed, or a deletion step already running, for this account.
  perform pg_advisory_xact_lock(public.account_deletion_lock_key(v_target));

  if v_target = v_operator then
    raise exception 'The operator cannot be the account being deleted: stop.';
  elsif not exists (select 1 from auth.users where id = v_target) then
    raise exception 'No such account: stop.';
  elsif public.has_active_legal_hold(v_target) then
    raise exception 'Active legal hold: stop.';
  elsif exists (select 1 from public.account_deletion_jobs where former_user_id = v_target) then
    raise exception 'A deletion has already started: stop.';
  elsif exists (select 1 from public.profile_roles where role = 'staff' and user_id = v_target)
     and not exists (select 1 from public.profile_roles where role = 'staff' and user_id <> v_target) then
    raise exception 'This is the only staff account: stop (§10.4).';
  end if;

  insert into public.moderation_actions (actor_id, action_type, target_type, target_id, note)
  values (
    v_operator,
    'account_deleted',
    'profile',
    v_target,
    'Manual account deletion per docs/OPERATIONS.md §10. Requested via <27B intake channel — placeholder>. Approved by <adult operator, placeholder>.'
  );

  insert into public.account_deletion_jobs (former_user_id) values (v_target);
end $$;

-- The deletions of the last hour, and who queued them.
select j.former_user_id, u.email, p.username, j.state, j.created_at, m.actor_id as queued_by
from public.account_deletion_jobs as j
left join auth.users as u on u.id = j.former_user_id
left join public.profiles as p on p.id = j.former_user_id
left join public.moderation_actions as m on m.target_id = j.former_user_id and m.created_at = j.created_at
where j.created_at > now() - interval '1 hour'
order by j.created_at desc;
```

**Check that the newest row with your own id under `queued_by` shows the right person.** Other rows are someone else's. If it does not, or if this was a mistake for any other reason, cancel it at once (§10.11) with the `former_user_id` in that row, not with the id you meant to use.

From then on the owner can no longer add or edit anything. The worker runs every 15 minutes, and starts at its first run that is at least about two minutes after this.

### 10.7 The Auth account and the files (done by the worker)

`account-deletion-recovery` deletes the content, then the Auth account, then the files, and checks for a legal hold before each step. Nobody needs the service-role key for this. To run it without waiting for the schedule, use `docs/DEPLOYMENT.md` §8.2. To follow it:

```sql
select state, last_error_code, review_paths, foreign_path_count, recovery_attempts, created_at, completed_at
from public.account_deletion_jobs where former_user_id = '<TARGET_USER_ID>';
```

§10.14 explains each state.

Deleting the Auth account cascades automatically (all confirmed via live `pg_constraint`, `ON DELETE CASCADE`): `project_drafts` (and from there `project_media`), `comments`, `likes`, `saved_builds`, `notifications` (both as recipient and — per query 14 above — as actor), `follows`, `social_connections`, `profile_roles`, `content_reports.reporter_id`, `catalog_moderators`, `component_submissions.submitted_by`, `saved_setup_categories`, `account_deletion_challenges`, plus Supabase Auth's own internal tables (`identities`, `sessions`, `mfa_factors`, etc.).

It sets to null rather than deleting: `content_reports.reviewed_by`, `feedback_submissions.user_id`, `beta_invites.created_by`/`used_by`, `components.created_by`, `catalog_moderators.granted_by`, `component_submissions.moderator_id`, `profile_roles.granted_by`, `moderation_actions.actor_id`, `legal_holds.placed_by`/`released_by`. These are accepted, pre-existing schema behaviors — not something this procedure changes.

### 10.8 Files that need a person

The worker removes only files that Storage records as this account's and that nobody else's content uses. It never decides by a file name or address alone, and neither should you: `storage_path` and `avatar_url` are text a user supplied, and can name someone else's file.

Files it could not decide about are in the job's `review_paths`; handle them as §10.16 describes. Files that belong to someone else are left alone and only counted, in `foreign_path_count`. A removed file has no undelete; it can only come from a backup.

### 10.9 Post-operation verification

The job must say `storage_cleaned`. Re-run the applicable §10.3 queries; every one must come back empty or zero, except 2b, which now shows the finished job. Then run these, one at a time; both must return nothing:

```sql
select id from auth.users where id = '<TARGET_USER_ID>';

select name from storage.objects
where bucket_id = 'project-images'
  and (owner_id = '<TARGET_USER_ID>' or starts_with(name, 'avatars/<TARGET_USER_ID>/')
       or starts_with(name, '<TARGET_USER_ID>/'));  -- the oldest layout
```

### 10.10 Requester notification

Notify the requester through whichever channel their request arrived on (§10.1), using language equivalent to the checklist below — never a blanket "everything was erased" claim, since this procedure intentionally retains some data:

- [ ] Your account and all published builds have been removed.
- [ ] Uploaded images and other Storage objects: removed — or, if any still need a person, name what remains and give an expected completion window (§10.8).
- [ ] Feedback you submitted remains on record with your identity removed (anonymized), not deleted. Its text and the address of the page it was sent from are kept as they were — this is an existing Milestone 26 design, not specific to your request.
- [ ] Reports you filed were deleted along with your account. Reports about you or your content are kept, under the internal id of your former account or of that content. If you ever reviewed reports or took other action as a moderator, those records remain on file with your identity removed.
- [ ] An internal record of this deletion and an audit entry are kept for accountability under platform policy. They hold your former account's internal id but no other personal data.
- [ ] When your account last viewed each public project is still recorded under that internal id (§10.3's table; leave this out once it is fixed).
- [ ] Encrypted backups made before the deletion still contain your data until they are deleted (§13.2).
- [ ] If anything above is not yet complete, state exactly what remains and when to expect it.

Never promise total erasure — several items above are retained by design, either anonymized or as an internal audit record, and this notification must say so accurately rather than overclaiming.

### 10.11 What's reversible, what's irreversible

- **Reversible until the worker starts**, which can be as soon as two minutes after §10.6. To cancel, run this at once, with the id that §10.6 showed:

```sql
with cancelled as (
  delete from public.account_deletion_jobs as j
  using public.moderation_actions as m
  where j.former_user_id = '<TARGET_USER_ID>'
    and j.updated_at = j.created_at        -- nothing has touched it since §10.6
    and m.target_id = j.former_user_id
    and m.created_at = j.created_at        -- the entry §10.6 wrote with it
    and m.note like 'Manual account deletion%'
  returning m.id
)
update public.moderation_actions as m set note = m.note || ' CANCELLED before anything was deleted.'
from cancelled where m.id = cancelled.id
returning m.target_id;
```

  **If it returns a row,** the worker had not started: nothing was deleted, and the deletion is cancelled. **If it returns nothing,** look at the job (§10.7). No job means that it was already cancelled, or that this is not the id that was queued: run the last query of §10.6 again to see which one was. Any job means that deletion may have begun, or that the owner started it themselves: tell the adult owner at once. What is gone can come only from that day's backup, and only a legal hold (§10.15), which needs their approval, stops the rest.

- **Irreversible once the worker starts**: the content, the Auth account and the files. Supabase has no "undelete" for any of them. Recovery means restoring that day's backup to an isolated local stack (§13.2) and recovering rows by hand — not something to attempt against the live project.

### 10.12 Known condition: one historical orphan profile (not caused by this milestone)

A read-only investigation performed before this PR found exactly one `profiles` row with no corresponding `auth.users` row. This is possible precisely because `profiles.id` has no foreign-key constraint to `auth.users(id)` — confirmed via `pg_constraint`: `profiles`' only constraints are its primary key and three `CHECK` constraints (`featured_build_id`, `headline`, `guidelines_accepted_version`, `building_since_year`); none reference `auth.users`. At the time of that investigation this row had zero references from any other table in the schema, and no identifying information about it appears anywhere in this document or this repository. It predates the changes released in PR #24 (27A PR2) and was not caused by it. **It is not touched, altered, or deleted by this PR.**

Recommended handling, not performed here: a separate, adult-approved cleanup under the same approval posture as §10.1-10.2 (re-confirm zero references at cleanup time, since state can drift, then delete the single row in its own transaction), plus a future migration adding the missing foreign key (`profiles.id references auth.users(id) on delete cascade`) so this class of drift becomes structurally impossible rather than depending on the deletion code.

### 10.13 UUID handling across this procedure

This procedure needs the same target identifier from §10.3 to §10.11, yet neither it nor any query output may be logged or copied elsewhere.

- The verified target UUID (and the operator's own UUID used as `<OPERATOR_USER_ID>`) may be held only in the active operator's own session — memory, a local shell variable, or a single scratch file deleted the moment the case closes — for the duration of exactly one deletion case, and nowhere else.
- Never in this repository, in a commit, in chat or ticket text, in a screenshot, in analytics, in general application logs, or in persistent shell history.
- If an adult owner later establishes an approved, secure case-management system for handling deletion requests, follow that system's own retention rules instead of this note — this procedure does not invent record-keeping infrastructure and takes no position on what that future system should look like.
- Clear any temporary variable or scratch file holding the UUID as soon as §10.9 and §10.10 are complete. The SQL Editor saves what you run: delete those snippets too.
- If access or the operator's session is lost mid-procedure and no securely retained copy exists, **do not** reconstruct the UUID from an untrusted source (a chat log, a screenshot, memory of it) — re-verify identity from scratch per §10.1 before resuming, exactly as if this were a new request. See §10.14 first, to determine what already happened before you re-verify.

`<TARGET_USER_ID>` and `<OPERATOR_USER_ID>` remain placeholders throughout this document; no real UUID appears anywhere in this repository.

### 10.14 Interrupted runs: determining state and safe retry

Never rerun this procedure blindly after an interruption. The job row says what has already happened (the query in §10.7), for self-service and manual deletions alike:

| State | What it means | What to do |
|---|---|---|
| No row | §10.6 never finished, or was cancelled (§10.11). Either way nothing was deleted | Look at the audit entry (below). If it says `CANCELLED`, stop and get approval again (§10.2). Otherwise start again from §10.3 |
| `db_prepared` | Waiting, or deleting the content and the Auth account | Wait |
| `auth_deleted` | The account is gone; its files are being removed | Wait |
| `storage_cleaned` | Finished | §10.9 |
| `failed` | The worker gave up, or some files need a person | §10.16 |

"Wait" is safe: the worker retries by itself, less often each time, and gives up only after 20 attempts. A legal hold pauses it (§10.3, query 2a). If a job is still waiting after a day without a hold, `last_error_code` and the function's log say why, and §10.16's health check reports it.

The audit entry: `select created_at, note from public.moderation_actions where action_type = 'account_deleted' and target_id = '<TARGET_USER_ID>' order by created_at;`

If the target's id was lost with the operator's session, see §10.13 before anything else. **If what you find fits none of these, stop** and escalate to an adult owner rather than improvising a workaround.

### 10.15 Legal holds

An active row in `legal_holds` blocks deletion of the account's Auth user and, once an account deletion has started, of its files. The database enforces this inside the deleting transaction, so it also applies to the dashboard and the Admin API. The error says only "This account cannot be deleted." Release the hold first; never drop the triggers to get past it.

**It pauses account deletion, nothing else.** A held user can still edit and delete their own projects, drafts and comments. Once an account deletion has started they can no longer edit anything, but can still delete some of it, such as drafts. If those must be preserved as well, get legal advice at once: nothing in the app does that. A hold does not stop rows or files removed by hand either, so never delete them that way. The record outlives the account.

Staff place and release holds with `place_legal_hold()` and `release_legal_hold()`. **Both need a staff account (§11).** Without one, and only with adult-owner approval, run this as `postgres` to place a hold:

```sql
begin;

-- Waits for any deletion step already running for this account.
select pg_advisory_xact_lock(public.account_deletion_lock_key('<TARGET_USER_ID>'));

do $$
begin
  if not exists (select 1 from auth.users where id = '<TARGET_USER_ID>')
     and not exists (select 1 from public.account_deletion_jobs where former_user_id = '<TARGET_USER_ID>') then
    raise exception 'No such account: nothing is held.';
  end if;
end $$;

-- A hold that is already active is left as it is.
insert into public.legal_holds (user_id, reason) values ('<TARGET_USER_ID>', '<reason>')
on conflict (user_id) do update
  set placed_by = null, placed_at = now(), reason = excluded.reason, released_at = null, released_by = null
  where public.legal_holds.released_at is not null;

commit;

select h.placed_at, h.released_at,
  exists (select 1 from auth.users where id = h.user_id) as account_exists,
  (select state from public.account_deletion_jobs where former_user_id = h.user_id) as deletion_state
from public.legal_holds as h where h.user_id = '<TARGET_USER_ID>';
```

The hold is in place if this shows one row with `released_at` empty. It protects everything only if `account_exists` is true and `deletion_state` is empty. Otherwise a deletion has started, and some or all of the account may already be gone: tell the adult owner. An older `placed_at` means that a hold was already there and was left as it was; make sure that nobody releases it by mistake.

Releasing a hold needs its own approval. **A deletion that the hold had paused then continues within about 15 minutes, permanently.** To release it:

```sql
update public.legal_holds set released_at = now()
where user_id = '<TARGET_USER_ID>' and released_at is null;
```

### 10.16 Deletions that need a person

**How you find out.** `select * from public.account_deletion_health();` returns counts only. `needs_attention` is true if any job has failed, or is more than a day old and not paused by a legal hold. The hourly `account-deletion-health` cron job fails while it is true, and the recovery function logs a line starting `ACCOUNT_DELETION_ALERT`. Neither sends a message by itself: until an alert is connected, [check weekly](WEEKLY_CHECK.md).

**What to do.** Look at the job (as `postgres`): `select id, state, last_error_code, review_paths, foreign_path_count, public.has_active_legal_hold(former_user_id) as held from public.account_deletion_jobs where state = 'failed';`

**If `held` is true, delete nothing.** Only resume the job (below). It then waits until the hold is released, and the health check stops reporting it. `held` covers the deleted account only. If other accounts also use a file, check those too:

```sql
select f.n, f.path, u.used_in, u.id, u.user_id, public.has_active_legal_hold(u.user_id) as held
from public.account_deletion_jobs j, unnest(j.review_paths) with ordinality as f(path, n), lateral (
    select 'draft' as used_in, d.id, d.user_id from public.project_media m
        join public.project_drafts d on d.id = m.draft_id where m.storage_path = f.path
    union all
    select 'version of a build', r.build_id, b.user_id from public.revision_media m
        join public.build_revisions r on r.id = m.revision_id join public.builds b on b.id = r.build_id where m.storage_path = f.path
    union all
    select 'cover of a build', b.id, b.user_id from public.builds b
        where b.image_url = f.path or b.image_url like '%/project-images/' || replace(f.path, ' ', '%20')
) u
where j.id = '<job id>' order by f.n;
```

Where `held` is true, leave both the file and the reference to it alone. The job then stays `failed`, and the health check goes on reporting it, until that hold is released. Check again right before you delete or change anything, in case a hold was placed meanwhile.

- `storage_review_required`: the account is gone, but the files in `review_paths` have no recorded owner, or another account's build or draft also uses them. That reference may be deliberate interference, not real use. **Being listed does not prove a file belonged to the deleted account.** Establish that first. Then either delete the file through the Storage dashboard, or remove the other reference. If a file with no recorded owner turns out not to be theirs, leave it alone and take it off the list, as shown below. If the job lists it again after you resume it, stop and ask the adult owner.
- `auth_admin_failed`, `auth_user_still_present`, `storage_cleanup_partial`, `attempts_exhausted`: read the function and Auth logs for the cause and fix that.
- `foreign_path_count` above zero: the account had listed files belonging to someone else. They were left alone. Many of these suggests someone was trying to have them deleted.

**Taking a file off the list.** A user chose its name, so never paste a name into SQL; use its number. First list the files:

```sql
select n, path from public.account_deletion_jobs, unnest(review_paths) with ordinality as f(path, n)
where id = '<job id>';
```

Then remove one. This returns the files still on the list; their numbers may have changed, so list them again before removing another.

```sql
update public.account_deletion_jobs set review_paths = array_remove(review_paths, review_paths[<number>])
where id = '<job id>' and state = 'failed'
returning review_paths;
```

**Resuming the job:** `select public.requeue_account_deletion_job('<job id>');`. Every ownership and hold check still applies, so this cannot force a deletion through.

## 11. Moderator/staff bootstrap (first-staff account, one-time — not yet authorized)

**No bootstrap has occurred.** This section documents the procedure only. It requires separate, explicit authorization from an adult owner before any SQL below is run against production. No account identifier, real UUID, username, or email appears anywhere in this section or elsewhere in this repository.

### 11.1 Why `grant_profile_role()` cannot create the first staff account

Confirmed by direct read of `pg_get_functiondef('public.grant_profile_role')` against production (2026-08-15). The live function body enforces two independent guards:

1. Granting `'moderator'` or `'staff'` requires `is_platform_staff(auth.uid())` to already be true for the calling session. Before any staff account exists, no session can ever satisfy this — the call always raises `'Only staff can grant the % role.'`.
2. Independent of the above, the function unconditionally rejects `p_user_id = auth.uid()` (`'You cannot grant yourself a role.'`) — so even a hypothetical account that somehow passed check 1 still could not grant the role to itself.

Both checks are inside the function body, not just RLS — there is no calling sequence through this RPC that produces a first staff account. That is why this is a manual, SQL-level, one-time exception rather than a code change.

### 11.2 Prerequisite: adult-owner self-verification

An adult owner must identify and verify their own existing Specbound account before this procedure runs — the bootstrap target is that verified account, not a new one created for the purpose. No account identifier belongs in this repository, in commit messages, or in this document; the operator holds it privately while substituting `<TARGET_USER_ID>` at execution time.

### 11.3 Pre-flight checks (read-only)

```sql
-- confirm the target account exists
select id, created_at from auth.users where id = '<TARGET_USER_ID>';

-- confirm the target has no existing role rows for 'staff'
select role from public.profile_roles where user_id = '<TARGET_USER_ID>';

-- abort condition: confirm no staff account already exists unexpectedly
select count(*) as existing_staff from public.profile_roles where role = 'staff';
```

**Abort if**: the target account doesn't exist; the operator isn't fully certain which account is theirs (ambiguous target); the target already holds `'staff'`; or `existing_staff` is non-zero — this procedure is for the *first* staff account only. If a staff account already exists, use the normal `grant_profile_role()` RPC instead, once a real staff session can call it.

### 11.4 The bootstrap transaction

```sql
begin;

insert into public.profile_roles (user_id, role, granted_by, note)
values (
  '<TARGET_USER_ID>',
  'staff',
  null,
  'One-time bootstrap of the first staff account. Not granted via grant_profile_role() — that RPC requires an existing staff caller and separately blocks self-grants (see docs/OPERATIONS.md §11.1), so no session could ever have performed this grant through the app. Performed directly via SQL by the verified adult account owner.'
);

-- actor_id is set to the target's own id: the granter and the grantee are the same verified adult
-- owner acting directly via SQL, not through the self-grant-blocking RPC, so this is the honest value.
insert into public.moderation_actions (actor_id, action_type, target_type, target_id, note)
values (
  '<TARGET_USER_ID>',
  'role_granted',
  'profile',
  '<TARGET_USER_ID>',
  'Bootstrap grant of the first staff role, performed directly via SQL, not through grant_profile_role(). See docs/OPERATIONS.md §11.'
);

-- verification, inside the same transaction
select role, granted_by, note from public.profile_roles where user_id = '<TARGET_USER_ID>' and role = 'staff'; -- expect exactly 1 row
select count(*) from public.profile_roles where role = 'staff'; -- expect exactly 1

commit;
```

**If either verification query doesn't match exactly: `rollback;`, not `commit;`.**

### 11.5 Rollback

If this needs to be undone before anything else has happened (e.g. the wrong account was targeted):

```sql
delete from public.profile_roles
where user_id = '<TARGET_USER_ID>' and role = 'staff' and granted_by is null;
```

The `granted_by is null` clause is a deliberate safety guard — it ensures this can only ever match the single bootstrap-created row, never a real, RPC-granted staff row (which always has a non-null `granted_by`). The corresponding `moderation_actions` row is left in place regardless — this schema never deletes audit rows (matching every migration's rollback convention in `supabase/migrations.md`); an incorrect grant followed by a correction is itself worth an honest, permanent audit trail, not a deletion.

### 11.6 Recommended next step: a second trusted adult backup

Immediately after a successful bootstrap, the new staff account should grant `'staff'` to a second, independently verified adult through the *normal* path (`grant_profile_role()`, now callable since a real staff session exists) — so no single account is ever a single point of failure for platform moderation again. This is a recommendation, not something this procedure enforces.

### 11.7 Authorization status

No bootstrap has occurred, and none will occur as part of this PR. This section documents the procedure only, pending separate, explicit authorization from an adult owner.

## 12. Deployment and incident runbook

Each entry below follows the same shape: read-only checks first, when to abort/escalate, what requires an adult owner directly, what an authorized Claude session may perform, and what must never be improvised.

### 12.1 Routine deployment verification

- **Read-only first**: after any push to `main`, confirm the Cloudflare Pages dashboard shows the new deployment as current; run the smoke-test subset (`docs/DEPLOYMENT.md` §12) against the live URL — sign-in flow, one public page, `_headers` response headers, `robots.txt`/`sitemap.xml` reachability.
- **Abort/escalate**: any smoke check fails → the release is not complete; proceed to §12.2 rather than leaving production unverified.
- **Adult-owner only**: none — routine, read-only.
- **Claude may perform after authorization**: the checks themselves and reporting results.
- **Never improvise**: don't skip the smoke test because the diff looked small — the header regression this project already shipped once (fixed in PR3's follow-up) is the standing reason this isn't optional.

### 12.2 Frontend-only rollback

- **Read-only first**: identify the last known-good deployment in Cloudflare's Deployments list; check `git log` for what changed since it, so the rollback's scope is understood before acting.
- **Abort/escalate**: if a database change might be the actual cause, don't rely on a frontend rollback alone — see §12.13's decision framework first.
- **Adult-owner only**: authorizing the rollback action.
- **Claude may perform after authorization**: promoting the prior deployment in the Cloudflare dashboard (`docs/DEPLOYMENT.md` §13), then re-running §12.1.
- **Never improvise**: never force-push or rewrite `main`'s history as a substitute for the dashboard rollback — that changes what the next real push deploys from and can reintroduce the exact code just rolled back.

### 12.3 Migrate-first database releases

- **Read-only first**: `supabase migration list --remote` (or `db push --remote --dry-run`; without `--remote` both use the local database) to confirm exactly what's pending; re-read the migration and its paired rollback file in full immediately before running it, even if reviewed earlier — production state can drift (see `0020`'s production-compatibility rewrite, discovered by a real `db push` that stopped safely at exactly that migration).
- **Abort/escalate**: any unexpected dry-run result (a migration showing partially applied, an out-of-order gap) → stop and investigate before pushing.
- **Adult-owner only**: authorizing the production migration apply.
- **Claude may perform after authorization**: `supabase db push --remote --yes` for the confirmed, reviewed, pending migration(s) only — never a broader flag (the one exception so far, `0044`-`0054` on 2026-12-23, is explained in `supabase/migrations.md`); then the corresponding frontend deploy, migration-first, matching every release so far (PR #24/#25 both applied migrations before merging the frontend change).
- **Never improvise**: never apply a migration that hasn't been rehearsed against local disposable Docker first (apply → verify → rollback → reapply); never skip the paired rollback file.

### 12.4 Migration failure and partial-application response

- **Read-only first**: `supabase migration list --remote` immediately to see which migration(s) the failure left in an unclear state; read the actual Postgres error rather than assuming what failed.
- **Abort/escalate**: any partial-application state → stop, do not attempt an automatic fix. This project's migrations are written to fail atomically where possible; a partial failure means something didn't behave as designed and needs a human read of the real error first.
- **Adult-owner only**: authorizing any corrective SQL against production outside the normal migration-file process.
- **Claude may perform after authorization**: reading the error, proposing a fix as a new, higher-numbered migration file (never editing the failed file in place — this project's absolute convention) — applied only after adult-owner review.
- **Never improvise**: never patch the affected table/function directly in the Supabase dashboard SQL editor as a "quick fix" — that's exactly the untracked-change problem `0017`'s audit had to clean up after the fact.

### 12.5 Authentication incidents

- **Read-only first**: reproduce against production directly; determine whether the failure is Supabase Auth itself (check status.supabase.com), a bug in this app's own code (the exact class the earlier signed-out-redirect hotfix fixed), or a third-party OAuth provider (Discord) outage.
- **Abort/escalate**: if Supabase Auth itself is degraded, there is nothing to fix on the Specbound side — wait and communicate, not a code change.
- **Adult-owner only**: any change to Auth admin settings (email templates, redirect URL allowlist) in the Supabase dashboard.
- **Claude may perform after authorization**: diagnosing and shipping a code fix through the normal release path (§3/§12.1), as done for the earlier login-redirect hotfix.
- **Never improvise**: never disable RLS, widen an Auth redirect allowlist, or grant a broader OAuth scope "to see if that fixes it."

### 12.6 Unusual signup spikes

- **Read-only first**: check `auth.users` growth via the Supabase dashboard's Auth user list/count — organic, bot/abuse pattern, or a bug (e.g. a retry loop double-submitting signups)?
- **Abort/escalate**: public signup is currently **held** pending 27B's Terms of Service/Privacy Policy — any signup spike at all before that gate lifts is itself an anomaly worth immediate escalation, since it shouldn't be possible in normal operation today.
- **Adult-owner only**: any decision to throttle, disable signup, or ban accounts.
- **Claude may perform after authorization**: read-only investigation and reporting; implementing an approved, specific mitigation as a normal code/config change.
- **Never improvise**: never narrow RLS/policies as an improvised anti-abuse measure; never delete suspected-bot accounts without the same adult-operator approval §10 requires for any account deletion.

### 12.7 Upload/Storage abuse

- **Read-only first**: identify the abusive object(s)/account via the Storage dashboard or a read-only query against `storage.objects`/`project_media`/`revision_media`; confirm which bucket/policy is implicated.
- **Abort/escalate**: if the abuse indicates a genuine RLS/policy gap (not just a bad actor using the app as intended), treat as a security issue (§8 item 5) — scoped migration + rollback, not a live dashboard patch.
- **Adult-owner only**: deleting another user's uploaded content; any Storage bucket/policy configuration change (§14).
- **Claude may perform after authorization**: read-only investigation; removing a specific, confirmed-abusive object via the Storage API once authorized; drafting a hardening migration if a policy gap is found.
- **Never improvise**: never flip the `project-images` bucket's public/private flag or alter its MIME/size limits as an improvised response — that's §14's own pre-planned, adult-owner-gated change, not an incident-response shortcut.

### 12.8 Moderation access loss

- **Read-only first**: `select role, user_id from public.profile_roles where role in ('moderator','staff')` (dashboard SQL editor, read-only) to see who currently holds access.
- **Abort/escalate**: if zero staff accounts remain reachable, this is the bootstrap scenario again (§11), not a normal role-grant — the same chicken-and-egg problem applies, since `grant_profile_role()` needs an existing staff caller.
- **Adult-owner only**: any role grant/revoke, and any emergency SQL-level bootstrap.
- **Claude may perform after authorization**: the read-only check; running an authorized role-grant/bootstrap exactly per §11.
- **Never improvise**: never grant a role to an unverified account "to restore access quickly" — §11.2-style identity verification still applies under time pressure.

### 12.9 Account-deletion requests

Fully covered by §10 — this entry is an index pointer, not a duplicate. Read-only checks first (§10.3), abort/escalation criteria (§10.4), adult-owner-only steps (approval, §10.6's transaction), UUID handling (§10.13), interrupted-run recovery (§10.14), and stuck self-service deletions (§10.16) are all defined there. An owner who can sign in should use Settings → Delete Account.

### 12.10 Cloudflare deployment mismatch

- **Read-only first**: compare response headers/`ETag` between `specboundapp.com` and `specbound.pages.dev` for the same path (matches the custom-domain smoke check already performed after PR #24's release) — a mismatch usually means the custom domain is pointed at a different (often stale) deployment or a caching layer is serving old content.
- **Abort/escalate**: if the two never converge after a cache purge (§4) and a hard refresh, escalate — likely a Cloudflare Pages custom-domain configuration issue, not an application bug.
- **Adult-owner only**: any Cloudflare DNS/Pages custom-domain configuration change.
- **Claude may perform after authorization**: the read-only comparison; a cache purge (§4) if that's the confirmed cause.
- **Never improvise**: never change DNS records or the Pages custom-domain binding without adult-owner authorization.

### 12.11 Security-header regressions

- **Read-only first**: `tools/ci/check-security-headers.js` (already gates every PR since PR3) plus a direct header check against production; compare against `docs/DEPLOYMENT.md` §10.
- **Abort/escalate**: any missing/weakened security header on `main` after a deploy — treat as a shipped bug, not a cosmetic issue, exactly the regression class this check exists to prevent.
- **Adult-owner only**: none beyond the standing deploy-authorization gate — a header fix is a normal `_headers` change.
- **Claude may perform after authorization**: diagnosing and fixing `_headers`, verifying with the CI check plus a live production header check, shipping through the normal release path.
- **Never improvise**: never loosen `check-security-headers.js`'s assertions to make a deploy pass instead of fixing the actual regression.

### 12.12 HSTS staged rollout and rollback limitations

- **Read-only first**: confirm the currently-live `Strict-Transport-Security` value against both production hostnames — as of this PR, Stage 1 (`max-age=300`, no `includeSubDomains`, no `preload`) is the only stage ever deployed (`docs/DEPLOYMENT.md` §6/§14).
- **The core limitation**: HSTS is asymmetric. Browsers that already received a longer `max-age`, `includeSubDomains`, or a `preload`-listed entry cannot be told to stop enforcing HTTPS early by a later, weaker header — a "rollback" can only lower future `max-age` going forward, never retroactively un-pin a browser that already cached a stronger policy. This is why staging (Stage 1 → 2 → 3 → `preload`) is deliberate and effectively one-directional, and why advancing past Stage 1 needs its own dedicated review, not a routine header tweak.
- **Adult-owner only**: advancing to any later HSTS stage, and definitely `preload`-list submission (functionally irreversible for months — removal from Chromium's preload list is itself a slow, manual process).
- **Claude may perform after authorization**: the read-only header check; a `_headers` change only for an explicitly authorized stage transition, never a silent widening.
- **Never improvise**: never add `includeSubDomains`/`preload`, or raise `max-age` past what's explicitly authorized, "since it seems stable now" — the asymmetry above is exactly why every advance requires deliberate, separate sign-off.

### 12.13 Deciding between a frontend revert, a database rollback, or a forward fix

- **Frontend-only bug, database unaffected** → frontend rollback (§12.2). Fastest, fully reversible, no data risk.
- **Database migration is the root cause and nothing has read/written through the new shape yet** → database rollback via the migration's paired rollback file (rehearsed locally first, §12.3), then a frontend rollback if the frontend already assumed the new shape.
- **Database migration is the root cause but real data now depends on the new shape** (a new column has real values, a widened `CHECK` constraint has real rows using the new value) → check the migration's own rollback file first: this project's convention (see `0037`/`0039`/`0041`) is to make such rollbacks deliberately narrow or a no-op *specifically because* reversing them would destroy real data. The only safe path in that case is a **forward fix** — a new migration correcting the behavior — never forcing a destructive rollback for the appeal of "undo."
- **Genuinely unsure which layer is at fault** → reproduce against production first, roll back the frontend immediately if a deploy is the plausible trigger (cheap, reversible, buys time), then investigate the database layer calmly with the site already stable — matches this project's existing "roll back first, diagnose second" posture (§2, §8 item 2).
- In every case: never combine a frontend revert with an ad hoc database patch as one improvised action — pick a path above, execute it, verify (§12.1), then decide on next steps.

### 12.14 Personal data may have reached the wrong people

For anything that suggests it: a report, a strange log entry, a lost key or laptop, a page that showed somebody else's data. **The adult owner leads** (decision 18). Nobody has to know the code to start.

**In the first hour**

1. [ ] Tell the adult owner by phone or in person. Do not wait until it is certain.
2. [ ] Start a private note, outside this repository: when, who noticed what, and from now on every step with its time. Never put names, addresses, keys or a way to repeat the problem into an issue, a pull request or a chat.
3. [ ] Keep the evidence. Delete nothing and restore nothing yet. Save what the logs in the Supabase and Cloudflare dashboards show, because they expire.
4. [ ] Stop it from going on, with the smallest step that works:
   - a key or password got out: replace it (§5);
   - a page shows too much since the last release: go back one release (§12.2);
   - somebody's account is in the wrong hands: the adult owner blocks it in the Supabase dashboard;
   - none of these helps: the adult owner can pause the Supabase project. The whole site stops, and nothing is lost.

**On the same day**

5. [ ] Find out: whose data, which kind (email address, private projects, pictures, reports), how many people, since when, and whether somebody really took it.
6. [ ] Is Supabase or Cloudflare involved? Write to their support. Their duties are in [VENDOR_TERMS.md](VENDOR_TERMS.md).
7. [ ] Repair it like any change: a tested migration or release, never by hand in the dashboard (§8, item 5).

**Who has to be told: the adult owner decides, with a lawyer if there is any doubt**

8. [ ] Laws differ by state, and what counts is where the affected people live. As an example, [Virginia § 18.2-186.6](https://law.lis.virginia.gov/vacode/title18.2/chapter6/section18.2-186.6/) (read 2026-12-23):
   - it covers a name **together with** a Social Security number, a driver's license, state ID, passport or military ID number, or a financial account or card number with its code. Specbound asks for none of these, but people can type anything;
   - the Attorney General and the affected residents are told "without unreasonable delay"; with more than 1,000 people at once, the consumer reporting agencies too;
   - the notice says in general terms what happened, which kind of data, what was done, a phone number if there is one, and to watch one's accounts.
9. [ ] Even where no law asks for it: consider telling the people concerned, plainly. What happened, what of theirs was involved, what we did, what they can do, and support@specboundapp.com for questions. Some of them can be as young as 13.
10. [ ] Nothing is sent before the adult owner has approved the text and the list of people.

**Afterwards**

11. [ ] Add a test that would have noticed it. Write down what happened in `docs/SECURITY_AUDIT.md`, without personal data, once it is fixed and live.
12. [ ] Keep the private note.

### 12.15 A copyright complaint

Complaints come to support@specboundapp.com (decision 15). **The adult owner decides.** Specbound has not registered an agent with the U.S. Copyright Office (deferred in the same decision), so it may not have the protection that [17 U.S.C. § 512](https://www.law.cornell.edu/uscode/text/17/512) gives to services that did. Ask a lawyer when a complaint is serious or unclear.

1. [ ] Write down the day it arrived. Answer that it did.
2. [ ] Is it complete? § 512(c)(3) asks for all of these:
   - [ ] a signature, which can be electronic;
   - [ ] which work it is about;
   - [ ] what on Specbound copies it, and where: the address of the project;
   - [ ] how to reach the person;
   - [ ] a statement that they believe in good faith that the use is not allowed;
   - [ ] a statement that the notice is accurate and, under penalty of perjury, that they may act for the owner.

   If something is missing, ask for it.
3. [ ] Look at the project. Save what it shows now, privately.
4. [ ] If the adult owner decides that it has to go: ask the builder to unpublish it or replace the picture. If that takes too long, a staff member makes the project private with approved SQL, which deletes nothing. There is no button for it. **This does not hold by itself:** the builder can publish the project again with one click. Tell them not to, look at it again after a day, and if they do, the adult owner blocks the account in the Supabase dashboard; somebody who is signed in can go on for up to an hour after that. Addresses of its pictures that somebody already has work for up to 7 days.
5. [ ] Tell the builder what was hidden, why, and that they can object. Pass on the complaint without the sender's private address or phone number.
6. [ ] If the builder objects, § 512(g)(3) asks for: a signature; what was removed and where it was; a statement, under penalty of perjury, that they believe it was a mistake or a mix-up; their name, address and phone number; that they accept the federal district court for their address; and that they accept being served by the person who complained or by an agent of that person. If something is missing, ask for it. Pass the objection on to the person who complained.
7. [ ] Without a lawsuit, § 512(g)(2)(C) puts the material back 10 to 14 business days after the objection.
8. [ ] Somebody who does this again and again: the adult owner decides about the account (Community Guidelines).
9. [ ] Keep the complaint, the decision and the dates in a private place, not in this repository.

## 13. Backups and monitoring (adult-owner checklist)

### 13.1 Backup/PITR confirmation

- Confirm the Supabase project's current plan tier and point-in-time-recovery retention window (Supabase dashboard → Project Settings → Database/Add-ons, or the Backups panel) — tracked as **L4** in the original launch audit, and already listed in §9's maintenance table.
- Record only the confirmation date and retention window (e.g. "Confirmed 2026-MM-DD: PITR available, N-day retention") — never publish the project ref, billing details, or any other account-identifying detail in this repository.
- Until such a record exists, do not rely on a managed restore point: take a backup by hand (§13.2) before any risky change. Managed backups are an open adult-owner decision.
- Whatever this shows, §10's manual deletion needs a backup taken the same day (§10.5).

### 13.2 Manual backup, and restoration rehearsal

**Taking a backup.** Before a schema change or any irreversible work:

1. Include all of: the roles, schema and data of the database (with `auth` and the Storage records), the migration ledger, and the Storage files themselves. A database dump does not contain the files.
2. Encrypt it as it is written, with a passphrase the adult owner keeps in a password manager. Never write it to disk unencrypted, and never put the passphrase in a command, chat or log. `supabase db dump` breaks this by itself: Docker keeps what it prints in a log file until the command ends. Run `pg_dump` in a container with logging turned off (`--log-driver none`) instead, or work only on a computer whose disk is encrypted.
3. Record checksums, and keep it outside this repository. It contains personal data: restrict who can read it, and delete it when it is no longer needed. A backup also still holds accounts deleted after it was taken. Keep a second encrypted copy on another device, or in storage the adult owner controls: a single copy is lost with the computer it is on.
4. Restore it into an isolated local stack and compare row counts, file contents, grants, policies, functions and triggers with production. **A backup that has not been restored is not yet a backup.** Remove the stack afterwards.
5. When restoring into a hosted project, check the triggers `account_deletion_guard` (on both `auth.users` and `storage.objects`) and `on_auth_user_created`. The first enforces legal holds, and a restore can leave them out because `auth` and `storage` already exist there. The scheduled jobs and the Vault secret must also be set up again (`docs/DEPLOYMENT.md` §8.2).

A deleted account cannot be restored from inside the app, and restoring a whole backup over production would discard everything written since. Recover individual rows from an isolated restore instead, with adult-owner approval. After any restore, first place again every legal hold made after the backup, then delete again the accounts whose deletion came after it. `legal_holds` and `account_deletion_jobs` in the newer database list them, if it can still be read.

**Rehearsals.** 2026-12-23 (UTC): a full encrypted backup, taken just before the account-deletion rollout, was restored to an isolated local stack. Every comparison matched, and `0044`-`0054` then applied to the copy cleanly. Rebuilding production itself from a backup has not been rehearsed.

- Periodically (recommended: once per major schema-changing milestone, not a fixed calendar) rehearse restoring a backup, using the second copy — **only ever on disposable infrastructure** (a throwaway Supabase project or local Docker), never over the live production project.
- Document the rehearsal outcome (worked / didn't / lessons) without including any real user data recovered during the test.

### 13.3 Error-monitoring provider (not selected in this PR)

- §7 describes what is built (`client_errors`). A future third-party provider remains an option per §7's own "not ruled out permanently" note, to be selected later.
- **Do not select, sign up for, or configure any provider in this PR.** No DSN, API key, or project identifier — real or placeholder-that-looks-real — belongs in this repository until a provider is actually chosen and authorized.
- **Required approval**: creating an external monitoring account, or adding any DSN/webhook/API key to the codebase or Cloudflare Pages environment variables, requires explicit adult-owner authorization first.

### 13.4 Mandatory redaction

Whichever monitoring approach is eventually live — the `client_errors` table today, or a future provider — the following must never appear unredacted in any error report, log line, or dashboard this project controls: auth tokens, session identifiers, refresh tokens; email addresses or usernames tied to real accounts; feedback submission bodies, moderation report content, comments, build descriptions, or any other user-generated free text. Only an error message, stack trace, URL, and coarse context (signed-in vs signed-out) belong in a report — matching §7's existing "deliberately excluded" list. This constraint applies to any future provider integration, not just the current design — evaluate a candidate's data-scrubbing configuration as part of choosing it, not after.

## 14. Storage configuration checklist (`project-images` bucket — approved, not performed)

**Status: documented, not performed.** Requires adult-owner action in the Supabase Dashboard or Management API — out of scope for this PR, which does not alter the Dashboard or Management API in any way.

Approved change: bucket `project-images`, allowed MIME type `image/jpeg` only, file-size limit 10 MB. Existing RLS policies (`docs/STORAGE_ARCHITECTURE.md`, `0017`) remain unchanged — this is a bucket-level constraint, not a policy change. These limits affect new uploads only; existing objects already in the bucket are unaffected and remain accessible exactly as before.

**Tried out on 2026-12-30, on a local copy only** (made-up data, never production): with both settings on, the bucket took JPEG files up to 9.9 MB and refused a 10.5 MB JPEG (413) and PNG, WebP, SVG and HTML files (415). Publishing, updating and changing a profile picture worked in Chrome and in an iPhone emulation. The website that is live since Release 2 also uploads nothing but JPEG, so the change does not have to wait for Release 3.

### 14.1 Pre-change inventory (read-only)

As read on 2026-12-30: no size limit and no list of types is set. The bucket holds 32 PNG files (the last from 2026-07-15), 14 JPEG files and one of an unknown type; the largest is 2.2 MB. They stay as they are.

- Note the bucket's current MIME-type/size configuration (or lack thereof) via the Supabase dashboard, for later comparison.
- Spot-check a sample of existing objects' content-types — confirms the "existing objects unaffected" assumption holds for what's actually in the bucket today, not just in theory.

### 14.2 The change itself

Set allowed MIME types to `image/jpeg` and the file-size limit to 10 MB, via Supabase Dashboard → Storage → `project-images` → bucket settings. **Claude must not perform this step or any Supabase Dashboard/Management API action for it** — it is an account/infrastructure settings change, reserved for the adult owner.

### 14.3 Post-change tests

Run all five, in a disposable/test account where practical:

1. A valid `image/jpeg` upload through the normal editor UI succeeds.
2. A `.png` or `.webp` chosen in the editor **also succeeds**: the website turns every picture into a JPEG before it uploads it. Only a direct upload that goes around the website is refused.
3. A direct upload of more than 10 MB is refused. In the editor this cannot be seen, because the website makes pictures smaller first.
4. Cross-owner access remains rejected exactly as before — confirms the bucket-level limit and RLS are independent layers, neither weakening the other.
5. An existing (pre-change) file already in the bucket is still readable/servable exactly as before.

### 14.4 Rollback

Clear the two bucket settings (MIME-type allowlist, size limit) back to unset/default. No data is destroyed by either direction — this is a validation-layer setting, not a schema or content change.

## Related documentation

- `docs/DEPLOYMENT.md` — initial setup, architecture, and the full rollback/verification procedures §2 and §12.1-12.2 summarize.
- `docs/STORAGE_ARCHITECTURE.md` — the RLS model §14 leaves unchanged.
- `docs/AUTH_ARCHITECTURE.md` — background for §12.5's authentication-incident checks.
- `supabase/migrations.md` — the authoritative migration log referenced throughout §10-§12.
- `docs/ROADMAP.md` — current milestone status, including what remains before public signup (§12.6) can open.
