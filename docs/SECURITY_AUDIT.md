# Security Audit

Status: Authoritative. First written 2026-12-23, against the code of that day together with the pull requests named in §5.

What protects Specbound, how each protection is tested, what is still to do, and the rules for new code. It is based on the code itself, on tests against throwaway local copies, and on talks and official documentation that were read for it (§8 and §9).

**This repository is public.** If something is still open on the live site, it does not belong in here: tell the owner privately, fix it, and only then write down what holds now.

**Keeping it up to date:** a new table, function or rule for files makes the test behind §4 fail until it has a line there, and so does an access rule that changes what its six people can do with the rows it tries. Update §4 at the same time; nothing checks that. The test does not see which single columns may change, nor what triggers refuse; the tests of `0054`, `0055`, `0056`, `0059` and `0060`, among others, do. Go through §5 and §6 at the end of each milestone, and §2 whenever a new service, sign-in method or server function is added.

---

## 1. In short

- **The database is the guard, not the website.** Anybody can talk to Supabase directly, with the key that is in every page. So every rule that matters is in the database, and the website only repeats it to be helpful. Row Level Security is on for every table.
- **Private builds and drafts belong to their owner alone.** `supabase/tests/access_matrix.test.sql` tries every table, every kind of file and every function as six different people.
- **Pages run only the site's own scripts**, so text that someone manages to smuggle into a page stays text.
- **What remains is mostly settings and routine**, not code: two-step sign-in for the people who run the site, regular backups, and somebody being told when something breaks (§6).

---

## 2. What can go wrong

### What is worth protecting

| What | If it goes wrong | Mainly protected by |
|---|---|---|
| Accounts: email addresses, passwords, sessions | Someone else acts as that person | Supabase Auth; only the site's own scripts can run |
| Private builds, drafts and their pictures | Shown to strangers | Row Level Security, private Storage bucket with signed addresses |
| Moderator and staff rights | Content removed, reports read | Roles in a table that nobody can write to directly |
| The words and pictures people publish | Lost, or changed by others | Owner rules in the database, backups |
| The keys that bypass every rule | Everything above at once | Kept only in Supabase; never in the repository, a page or a chat |
| The site staying up, within the Free plan | Nobody can use it | Limits per person (§5, no. 3) |

### Who might do it

- **A visitor without an account.** Sees public pages and can call the API.
- **A member.** The same, plus their own rows. Most mistakes in apps like this are here: a rule that forgets to ask *whose* row it is.
- **Someone at another person's unlocked computer, or with their password.** So deleting an account asks for the password again (`0049_account_deletion_challenge.sql`).
- **Whoever takes over something we use:** an npm package, a GitHub action, a script host.
- **We ourselves**, including AI tools: a wrong migration, a key in a commit, a check that was switched off "for now".

### Where they get in

| Way in | What stands there |
|---|---|
| Pages and their addresses (`?slug=`, `?redirect=`) | `js/utils/safeRedirect.js`, `escapeHtml.js`, the headers in `_headers` |
| Supabase's API, called directly | Row Level Security, rights per function, limits (`0060`). **Cloudflare never sees these requests**, so nothing that is set up there can protect them |
| Uploads | Storage policies (`0017`, `0055`), size and number per person (`0060`) |
| Edge Functions (`supabase/functions/`) | Sign-in is checked first; the recovery function needs its own secret, compared in constant time |
| Links that people paste, which `product-metadata` opens | Refuses private addresses, checks every redirect again, reads 2 MB at most and for 10 seconds, and 100 links an hour for each person (`0066`) |
| Pull requests and CI | Read-only rights, no secrets, fixed versions (`docs/CI.md`) |
| The owner's accounts: GitHub, Supabase, Cloudflare, mail | Their own two-step sign-in. **Whoever gets in there is past everything else in this document** |

---

## 3. What protects it today

In the order of the [OWASP Top 10:2025](https://top10.owasp.org/2025/). That list is for awareness; the checklist behind it is [ASVS 5.0](https://github.com/OWASP/ASVS). In brackets: the requirement there.

| Risk | What Specbound does | Where, and what tests it |
|---|---|---|
| **A01 Broken access control** | Everything is closed unless a policy opens it. Functions have to be opened one by one. Rules live in one place, the database (8.3.1) | `supabase/migrations/`; `access_matrix.test.sql`; `migration_0033…` and `migration_0038…` for functions |
| **A02 Misconfiguration** | Headers, inline scripts, published files and the domain are checked on every pull request | `_headers`; `tools/ci/check-security-headers.js`, `check-csp-bootstrap.js`, `check-deploy-artifact.js` |
| **A03 Supply chain** | One library in the browser, as our own copy that is compared with npm. CI loads only fixed versions, with checksums; the server functions name exact versions | `js/vendor/`; `tools/ci/check-vendored-code.js`, `check-workflows.js` |
| **A04 Cryptography** | HTTPS only; Supabase Auth keeps passwords as hashes; there are no payments, so there is no card data; a deleted account's data goes too | `_headers`; `0057_account_deletion_gaps.sql` |
| **A05 Injection** | Text goes into pages through `escapeHtml()` or `textContent`. No `eval`. The database gets values, never pieces of SQL. If one place forgets, the Content Security Policy still refuses foreign and inline scripts (3.4.3) | `js/utils/escapeHtml.js`, `safeUrl.js`; the browser tests of each renderer |
| **A06 Insecure design** | Specification before code, paired rollback for every migration, limits per person | `docs/milestones/`; `0060_abuse_limits.sql` |
| **A07 Authentication** | Supabase Auth, 8 characters or more, a new password check before deletion. Discord is off until its own review is done | `docs/AUTH_ARCHITECTURE.md`; `docs/DISCORD_SETUP.md` |
| **A08 Integrity** | Changes go through pull requests, with tests on a throwaway database. Backups are signed | `docs/CI.md`; `tools/backup/` |
| **A09 Logging and alerting** | Moderation leaves a record that cannot be edited. A stuck account deletion reports itself. **The rest is a gap** (§6) | `moderation_actions` (`0045`); `account-deletion-alert` |
| **A10 Exceptional conditions** | Functions in the database do everything or nothing. A page that cannot load says so instead of waiting for ever | `js/utils/unavailablePage.js`; `migration_0050…`, `integration/` |

### Sessions, and why scripts matter so much here

The website has no server of its own, so the session is kept in the browser's `localStorage`. A script that runs in a page can read it there, and shorter or rotating tokens do not change that (source 6). The answer is that no foreign script can run in the first place:

- `script-src` names only the site itself and Cloudflare's visitor counter. It must never name a host that serves other people's files, such as a package CDN. `check-csp-bootstrap.js` refuses it.
- Output is encoded, so there is nothing to smuggle.

Keeping sessions out of reach of any script would need a small server between browser and Supabase. That is in the roadmap as a long-term option, not as a fix that is missing.

---

## 4. Who may do what

The rules as they are meant, for direct access to tables and files. `supabase/tests/access_matrix.test.sql` tries reading, adding, changing, giving away and deleting with every line, as a visitor, a stranger who follows the owner, the owner, a moderator, a staff member and a catalog moderator.

| What | Who reads it | Who writes it directly |
|---|---|---|
| Profiles | Everybody | The owner, only the fields of the profile form |
| Follows | Everybody | Nobody |
| Linked accounts (Discord) | The owner; everybody if shown | The owner: show, hide, remove |
| Drafts, their pictures, own setup categories | The owner | The owner |
| Builds, versions, their pictures, comments | Everybody if public, otherwise the owner | Nobody |
| Likes, saved builds, notifications, what they agreed to | The owner | Nobody |
| Reports and feedback | Who sent it, moderators, staff | Nobody |
| Roles | The person, moderators, staff | Nobody |
| Moderation record | Moderators, staff | Nobody |
| Parts catalog | Everybody | Catalog moderators add parts |
| Suggested parts | Who sent it, catalog moderators | The sender, while it is pending |
| Profile pictures | Everybody | The owner adds and replaces |
| Pictures of drafts | The owner | The owner |
| Pictures of versions | Everybody if the build is public, otherwise the owner | The owner adds and replaces |
| Deletion jobs, legal holds, invitations, view counts, write counts, which agreements are required, errors in the browser | Nobody | Nobody |

"Nobody" means that it happens only through a database function that checks who is asking. The same test calls each of them as all six people, and with the owner's things:

| What a function does | Who can |
|---|---|
| Publish, write and correct a Build Log, restore an older version, show or hide, archive, delete a build | The owner |
| Comment | Everybody signed in, on public builds; the owner on private ones too |
| Delete a comment | Who wrote it, and the owner of the build |
| Like, save, follow, report, send feedback, use an invitation, agree to the terms | Everybody signed in, for themselves |
| Mark notifications as read, connect Discord, delete an account | The person, for themselves. Deleting needs the password again |
| Close reports and feedback, give and take community roles | Moderators, staff |
| Give and take the roles of moderator and staff, legal holds | Staff. Nobody can give themselves a role |
| Decide about suggested parts | Catalog moderators |
| The activity feed, roles shown in profiles, counting a view | Everybody, for public builds |
| Report an error in the browser | Everybody |
| Ask whether somebody is a moderator, staff or a catalog moderator | Everybody signed in |

Moderators cannot read private builds; that is on purpose. Nobody can list who liked or saved a build. Its owner only gets a notification.

---

## 5. What came out of this audit

Most important first. The second column says what holds once the pull request is merged and, where there is one, its migration is applied.

| | What holds now | Where | Tested by | Risk | With |
|---|---|---|---|---|---|
| 1 | Pages load scripts only from the site itself and Cloudflare's visitor counter | `_headers`, `js/vendor/supabase-js.js` | `check-csp-bootstrap.js`, `check-vendored-code.js` | A03, A05 | #54 |
| 2 | In their own profile, people change the fields of the form and nothing else, by the same rules as in the form | `0059_profile_integrity.sql` | `migration_0059_profile_integrity.test.sql` | A01 | #55 |
| 3 | What one person can add, upload and set off is limited, far above what anybody does by hand | `0060_abuse_limits.sql` | `migration_0060_abuse_limits.test.sql`, `integration/abuse_limits.integration.mjs` | A06 | #56 |
| 4 | Backups are encrypted, signed, copied to a second place, and each one is tested by restoring it | `tools/backup/` | `unit.test.js`; `rehearsal.mjs`, by hand | A08 | #51 |
| 5 | A deleted account leaves no traces in other people's counts and lists | `0057_account_deletion_gaps.sql` | `migration_0057_account_deletion_gaps.test.sql` | A01, A04 | #49 |
| 6 | Somebody is told when an account deletion gets stuck | `account-deletion-alert` | `index.test.ts`, `account_deletion_alerts.integration.mjs` | A09 | #47 |
| 7 | Every table, kind of file and function is tried as every kind of person, and a new one cannot be forgotten | `access_matrix.test.sql` | itself: each of 90 changed rules and functions made it fail | A01 | this one |
| 8 | The tests for the database and the server functions run on every pull request | `run-database-tests.js` | | A01, A08 | #52 |
| 9 | CI runs only code whose version is fixed, with no secrets and read-only rights | `ci.yml`, `check-workflows.js` | itself: 67 unsafe variants were refused | A03 | #57 |
| 10 | Keys can be replaced one at a time, without an outage | `_shared/apiKeys.ts`, `docs/API_KEYS.md` | `apiKeys.test.ts` | A02 | #48 |
| 11 | Covers of builds are signed only for people who may see that build, also for older ones | `0058_build_cover_access.sql` | `migration_0058_build_cover_access.test.sql` | A01 | #50 |
| 12 | New passwords have 8 characters or more in all three forms | `js/pages/signup`, `settings`, `updatePassword` | their browser tests | A07 | #54 |
| 13 | A page with nothing to show says so, and the editor takes no text that would be lost | `unavailablePage.js`, `js/pages/editor/app.js` | `unavailablePages.test.html` | A10 | #53 |

**Looked at, and found to be fine:** redirects after sign-in (`safeRedirect.js`), links that people enter (`safeUrl.js`), the checks in `product-metadata` against requests to private networks, the search path of database functions, dynamic SQL, publishing (no tests, docs or tools reach the live site), and the whole Git history, in which there is no key or password.

---

## 6. What is still to do

**Owner** means a decision or a setting in a dashboard. Those need the adult owner, because they change accounts, cost money or cannot be tested here.

### Now

| What | Why | Who |
|---|---|---|
| Two-step sign-in for GitHub, Supabase, Cloudflare and the mail account behind them, and a second owner in the Supabase organization | These accounts are past every rule in the database, and losing the only one locks everybody out | Owner |
| Make and test regular backups (#51), and turn on the alerts (#47) | The Free plan has no backups | Owner |
| Go through the settings in Supabase's dashboard once: at least 8 characters on the server too; the old password or a recent sign-in to change it; email links that expire within an hour; the size and type limits of the picture bucket (`docs/OPERATIONS.md` §14). What the site does not use stays off, such as sign-in without an account and S3 access to Storage | They are not in this repository, so nothing here can check them. Supabase recommends the first three | Owner |
| Compare the live database with the migrations once, with `supabase db diff --remote --schema public,storage`, and look at Supabase's Security Advisor | §4 is proven for local copies. The oldest migration was written afterwards (`docs/DATABASE.md`) | Owner approves, then code |
| Protect `main` on GitHub: only through pull requests, and only when the checks pass | What reaches `main` goes live at once | Owner |
| Turn on the alarm for the size of the database and Storage (`supabase/schedules/size-alerts`), after the alerts of #47. Look at the traffic by hand (`docs/OPERATIONS.md` §9.1) | Somebody should hear about it before a quota of the plan is reached | Owner |
| Make it easier to report a weakness in private: GitHub's *private vulnerability reporting* and a short `SECURITY.md` | `SECURITY.md` is written: write to support@specboundapp.com, not in a public issue. Left: switch the GitHub feature on ([how](https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/configuring-private-vulnerability-reporting-for-a-repository)) | Owner |

### Next

| What | Why | Who |
|---|---|---|
| Two-step sign-in for moderators and staff, required by a restrictive policy (`aal2`), not only by the page | Their accounts can do the most harm. App-based codes are part of Supabase Auth | Code, then owner |
| CAPTCHA (Cloudflare Turnstile) for sign-up, sign-in and password reset | Supabase Auth checks it on the server, so it cannot be skipped | Code, then owner |
| Know about trouble before people write in: an uptime check, failed background jobs, errors in the browser (`docs/OPERATIONS.md` §7) | The Free plan also pauses a project after a quiet week | Code, then owner |
| Next step of HTTPS-only (HSTS): one week, then a month, then a year. With it, `base-uri 'none'` | Five minutes was meant as a first try | Owner, then code |
| Update the Supabase library after #57, through the monthly pull requests | It is several versions behind | Code |

### Later

- **Trusted Types.** Since February 2026 every current browser can refuse plain text where HTML is expected. It would turn "remember `escapeHtml()`" into a rule that the browser enforces. About 60 files write HTML, so this comes in steps, first in report-only mode.
- **Reports of refused scripts** (`report-to`), so that an attempt or a mistake is seen.
- **Sessions out of reach of scripts**, through a small server in between (source 6). Worth it only if the site handles something more sensitive than today.
- **PKCE** for links in emails and for Discord: the code in the address then works once, for five minutes, in the browser that asked for it.
- **No rights for new tables unless given.** Today a new table starts with rights for everybody, and Row Level Security and the test of §4 hold the door.
- **Own copies of the fonts**, so that Google does not see who visits.

---

## 7. Rules for new code

**A new table**
1. Turn on Row Level Security in the same migration, and write one policy per action, `to authenticated` where a visitor has no business.
2. Take away the rights that nobody needs. Give rights to change single columns, not the whole row.
3. Add the triggers that every table has: `account_deletion_guard` (`0054`), and `limit_writes` (`0060`) if people can add rows. It limits how many, how long, and how many digits a number has. A test fails until the table has one or is on its list of exceptions.
4. Add its line to `access_matrix.test.sql` and to §4.
5. Never rely on "the page does not show it".

**A new database function**
1. `security definer` only if it has to, then with `set search_path = ''` and full names.
2. `revoke execute … from public, anon, authenticated` first, then open it for whoever needs it.
3. Ask `auth.uid()` whose row it is. Never take the person from an argument. Compare with `is distinct from`: with `<>`, a row without an owner would belong to everybody.
4. Add its line to `access_matrix.test.sql`, which fails until it has one, and to §4. An update that a policy refuses gives no error: check the row.

**Something that shows text or addresses**
1. `textContent` if you can, otherwise `escapeHtml()` / `escapeAttribute()`, for data from the database too.
2. Links that people enter go through `safeUrl.js`, redirects through `safeRedirect.js`.
3. No inline scripts or styles, no `eval`.

**A new server function**
1. Check who is asking before doing anything else. Secrets only in Supabase's own store.
2. Set a limit for time, size and number of requests, and give a plain error without details.
3. Log that something happened and whether it worked, never tokens, emails or texts.

**A new library, action or host**
1. Do we need it? Every one is code that someone else can change.
2. Fix the exact version, with a checksum where possible, and take one that is at least a week old. Stolen releases are usually found within days.
3. **No new host in `script-src`.** For the others, write the reason next to the line.

**When something fails**, the answer is "no": no access, nothing half done, and a message that says what to do next.

**Code written with AI** gets the same review and tests as any other. It looks finished before it is.

---

## 8. What the talks changed here

| Lesson | From | Where it went |
|---|---|---|
| Authorization that is scattered over the code has no source of truth. Write the rules down, then test them | 2 (9:12, 17:45, 24:48), 9 (15:40) | §4 and `access_matrix.test.sql` |
| Repeat every request as a second person and as a lower role | 17, 15 (4:34) | How that test works |
| Over 95% of policies that list allowed hosts can be bypassed, mostly through hosts that serve anybody's files | 8 (3:45, 11:01) | No. 1 in §5 |
| Tokens in the browser's storage are only as safe as the page. Preventing foreign scripts comes first | 6 (9:06, 37:01), 16 (7:52) | §3, "Sessions" |
| `auto-update to the latest` is no longer good advice. Fix versions and wait about a week | 7 (39:53), 14 (41:00) | No. 9; the seven-day wait in `.github/dependabot.yml` |
| Pin actions to a commit; never paste a pull request's title into a script; no install scripts | 7 (9:56, 14:44, 30:27) | `check-workflows.js` |
| A backup that was never restored is a hope | 13 (14:19, 32:56) | No. 4: each backup is restored right away, and `status` complains if the newest is too old |
| Logging without an alert helps nobody | 1 (26:16) | No. 6, and "Next" in §6 |
| Fail closed, undo half-done work, one place for errors | 1 (32:19) | No. 13; §7 |
| Limits belong into the design, not only into a firewall | 1 (14:15, 32:26) | No. 3. Cloudflare's rules cannot see our API |
| Input checks are useful but are not the main defence | 15 (27:03) | Encoding and access rules first, `0059` second |

One talk contradicts today's documentation: the Row Level Security talk of 2024 (source 3) writes a definer function without a `search_path`. PostgreSQL's manual and Supabase's guide both ask for one, and every function here has it.

---

## 9. Sources

### Talks: the whole transcript was read

The transcripts are YouTube's own, mostly automatic, so names and numbers were checked elsewhere. The videos themselves were not watched.

| | Title and speaker | Published | Length |
|---|---|---|---|
| 1 | [The OWASP Top Ten 2025](https://www.youtube.com/watch?v=0ockeINy_mM), Tanya Janca and Torsten Gigler, OWASP | 2026-10-21 | 49:35 |
| 2 | [Authorization Is Where Your App Goes To Lie](https://www.youtube.com/watch?v=HZaorHodl6o), Eden Yardeni, OWASP | 2026-10-21 | 46:58 |
| 3 | [Advanced Row Level Security (RLS) Policies](https://www.youtube.com/watch?v=PdEutzhsrws), Supabase | 2024-07-05 | 23:21 |
| 4 | [If you're doing authorization in your API, it's too late!](https://www.youtube.com/watch?v=168PHFnxkok), Supabase | 2026-06-03 | 11:54 |
| 5 | [How to Configure Access Control on Your Supabase Storage Buckets](https://www.youtube.com/watch?v=4ERX__Y908k), Supabase | 2022-09-09 | 2:02 |
| 6 | [Breaking & Securing OAuth 2.0 in Frontends](https://www.youtube.com/watch?v=oGktdQ45bTg), Philippe De Ryck, YOW! 2025 | 2026-03-11 | 40:40 |
| 7 | [Beyond the Commit: Weaponizing and Hardening GitHub Actions](https://www.youtube.com/watch?v=19l6sLyR3zo), Niek Palm, NDC Security | 2026-03-26 | 55:10 |
| 8 | [Content Security Policy: A successful mess between hardening and mitigation](https://www.youtube.com/watch?v=_L06HetskC4), Lukas Weichselbaum and Michele Spagnuolo, LocoMocoSec | 2019-05-30 | 42:04 |
| 9 | [Secure Your App: Fundamentals of App Security for Vibe Coding](https://www.youtube.com/watch?v=0RUBfAKLlf8), Supabase | 2025-05-29 | 38:59 |
| 10 | [OWASP Application Security Verification Standard (ASVS)](https://www.youtube.com/watch?v=BnP2vls88fw), Shanni Prutchi and Ryan Armstrong, OWASP | 2025-03-21 | 35:18 |
| 11 | [Protect your forms with Cloudflare Turnstile](https://www.youtube.com/watch?v=QKFiN_cyeMc), Cloudflare | 2025-06-26 | 12:50 |
| 12 | [Stopping hackers cold with Cloudflare WAF's layered security architecture](https://www.youtube.com/watch?v=3sMuTg995uQ), Cloudflare (mostly a product demo) | 2025-08-03 | 12:39 |
| 13 | [Think Your Postgres Backups And Disaster Recovery Are Safe?](https://www.youtube.com/watch?v=9ceRXMqPyJQ), Postgres Conference (old; used for its principles only) | 2015-06-11 | 42:45 |
| 14 | [OWASP Top 10 (2025 List) for Python Devs](https://talkpython.fm/episodes/show/545/owasp-top-10-2025-list-for-python-devs), Tanya Janca, Talk Python #545 | 2026-04-16 | 1:06:03 |
| 15 | [Common API Security Pitfalls](https://www.youtube.com/watch?v=Ns1ixQKXS_c), Philippe De Ryck, OWASP | 2019-07-05 | 30:41 |
| 16 | [Detecting session hijacking using rotating refresh tokens in web applications](https://www.youtube.com/watch?v=ZQ43WynVNB0), Rishabh Poddar, OWASP | 2021-11-04 | 14:21 |
| 17 | PortSwigger, Web Security Academy: [IDORs](https://www.youtube.com/watch?v=7U8pfuqpuBQ), [horizontal access controls](https://www.youtube.com/watch?v=DfcMNGVWSv8), [privilege escalation](https://www.youtube.com/watch?v=uCkx330mOqc), [stored XSS](https://www.youtube.com/watch?v=1SGfhslf0-Q), [CSRF](https://www.youtube.com/watch?v=DASNBf4SoOw), [clickjacking](https://www.youtube.com/watch?v=OQRYDAG0hGE) | 2023 | 3 to 5 min. each |
| 18 | [OWASP Top 10 Risks for Open Source Software](https://www.youtube.com/watch?v=m5Jhrgl02IU), George Apostolopoulos, OWASP | 2025-03-21 | 24:49 |

**Not accessible:** *Bulletproof Web Applications: The 2025 OWASP Top Ten*, Christian Wenz, WeAreDevelopers, 2026-07-09, 25:29. It needs an account, so nothing here comes from it.

### Documentation that the advice was checked against

Read on 22 and 23 December 2026.

- **OWASP:** [Top 10:2025](https://top10.owasp.org/2025/); ASVS 5.0, chapters [Web Frontend Security](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x12-V3-Web-Frontend-Security.md), [Authentication](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x15-V6-Authentication.md) and [Authorization](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x17-V8-Authorization.md)
- **Supabase:** [Row Level Security](https://supabase.com/docs/guides/database/row-level-security), [Storage access control](https://supabase.com/docs/guides/storage/security/access-control), [production security checklist](https://supabase.com/docs/guides/security/production-checklist), [going into production](https://supabase.com/docs/guides/deployment/going-into-prod), [password security](https://supabase.com/docs/guides/auth/password-security), [two-step sign-in](https://supabase.com/docs/guides/auth/auth-mfa), [CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha), [rate limits](https://supabase.com/docs/guides/auth/rate-limits), [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow), [API keys](https://supabase.com/docs/guides/getting-started/api-keys), [dependencies of functions](https://supabase.com/docs/guides/functions/dependencies), [backups](https://supabase.com/docs/guides/platform/backups), [database size](https://supabase.com/docs/guides/platform/database-size), [billing and fair use](https://supabase.com/docs/guides/platform/billing-faq)
- **GitHub:** [secure use of Actions](https://docs.github.com/en/actions/reference/security/secure-use), [Dependabot options](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference), [private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)
- **Cloudflare:** [headers on Pages](https://developers.cloudflare.com/pages/configuration/headers/), [checking Turnstile on the server](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- **Browsers:** [Trusted Types](https://developer.mozilla.org/en-US/docs/Web/API/Trusted_Types_API), [HSTS and its stages](https://hstspreload.org/)
- **PostgreSQL:** [CREATE FUNCTION, "Writing SECURITY DEFINER Functions Safely"](https://www.postgresql.org/docs/17/sql-createfunction.html)

---

## 10. What this audit is not

- **Not a penetration test by an independent firm.** It was done by an AI assistant (Claude), and separate AI reviewers checked the changes. For a site that handles payments or health data, that would not be enough.
- **Nothing was tried against the live site**, Supabase, Cloudflare or anybody else. Everything ran on throwaway local copies with made-up people. How the live project is set up in the dashboards was not checked: those points are in §6.
- **Safari, Firefox and phones** were not tested for security differences.
- **The people who run the site**, their computers and their mail accounts were not looked at.
