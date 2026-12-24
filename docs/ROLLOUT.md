# Rollout

Status: Prepared on 2026-12-23. **Release 1 is live since 2026-12-24** (see "What happened" under it). Releases 2 and 3 have not been started. Each step marked **OK** needs a clear yes from the person named, at that time.

How the open pull requests reach production, in three releases that can each be undone. Notes and check queries for every migration are in `supabase/migrations.md`; the general rules are in `OPERATIONS.md` §12. Delete this file when the last release is done.

**Rehearsed on 2026-12-23**, on a throwaway database in CI that started as production is today (ledger `0056`, production's own column types): every migration from the commit named below and in this order, then every rollback file in reverse, then all of them again. After the rollbacks the 821 catalogue entries were as before, apart from what the rollback files say they leave: `project-images` stays private (production already is), `0067` keeps its types, and `0057` keeps a wider check on component submissions. The second time gave exactly the same 951 entries, and the access test passed 116 of 116. Merging was simulated too: no conflict except the known one in #62. **Not rehearsed:** Cloudflare's rollback button, and anything on the real project.

---

## Before the first step

Every line must be true, before each release. Otherwise wait. The commits, dates and counts in the table are those of Release 1; before Release 2 the ledger must have 61 migrations up to `0060`.

| | Check | Who |
|---|---|---|
| 1 | Supabase → Project Settings → Integrations → GitHub: **"Deploy to production" is off.** The Supabase app is installed on this repository. If the switch is on, a merge applies migrations and deploys functions by itself, in the wrong order | Whoever has the dashboard |
| 2 | The site opens in a normal browser, signed out, on a computer and a phone, without a "Just a moment…" page. Seen to work on 2026-12-23 in a desktop browser, and in the same browser at the size of a phone; a real phone is still to be tried. Automated requests got that page the same day | Anybody |
| 3 | A backup made today; its second copy, in Google Drive, was downloaded from there and is the same (`node backup.js confirm`, #75); `node backup.js drill` passed; `node backup.js status` ends with "Everything is in order"; the recovery code is with the adult owner, in two places | Adult owner |
| 4 | A clear yes to `0060`, which deletes view records for good (see below). **Given on 2026-12-23** | Odane |
| 5 | A clear yes to this release | Odane |
| 6 | The address of today's production deployment in Cloudflare is written down: that is where a rollback goes | Whoever has the dashboard |
| 7 | Health is as on 2026-12-23: 57 migrations up to `0056`, three scheduled jobs without a failure in 24 hours, no waiting locks, no unfinished account deletion | Read-only |
| 8 | `/js/core/config.js` is served with `max-age=0, must-revalidate`. Then a new page never runs with an old script | Read-only |
| 9 | The commits below are still the heads of their pull requests, and green | Read-only |

**`0060` deletes something that no rollback brings back:** for each build, who last looked at it and when. There were 61 such records on 2026-12-23, all older than 30 minutes. Afterwards a record goes when somebody next opens that build, unless there is a legal hold. The view counts stay, and nothing on the site shows the records. **Odane approved this on 2026-12-23**: the records of single views may be deleted, the total view counts are kept. That is not yet the yes to apply it: the backup (3), the switch (1) and the yes to Release 1 (5) come first. **A no would have stopped everything after `0059`:** migrations go in by number. The way out would have been a changed `0060` that deletes nothing, with its own review.

---

## Applying migrations

From a clean checkout of the commit named in the step, with nothing else in it:

1. Run the "check before applying" queries of each migration. Anything unexpected: stop.
2. `supabase db push --remote=<project> --dry-run`. It must name the right project and list **exactly** the files of the step. Anything more, less or different: stop.
3. The same with `--yes` in place of `--dry-run`, and no other flag.
4. `supabase migration list --remote=<project>`, then the "after applying" checks.

A migration gives up after five seconds if a table is busy, and changes nothing. Just run it again. After any other error, stop and read `OPERATIONS.md` §12.4.

---

## Release 1: safety and repairs

| | Step | Commit | OK |
|---|---|---|---|
| 1.1 | Apply `0057`, `0058`, `0059` | `ca3ab98208` (#55) | Odane |
| 1.2 | Apply `0060` | `e2c923c794` (#56) | Deleting the records: approved on 2026-12-23. Applying it: with the yes to Release 1 |
| 1.3 | Check with today's website: save something in Settings and change the picture; upload a picture; write a comment; open a build and see its views go up by one, once; the three older builds show their covers signed out | | |
| 1.4 | Merge `integration/roadmap` into `main` in one pull request, with a merge commit. It holds #46 to #58. Then #51, which has one more commit, for a test, and #75, the backup's copy in Google Drive | `328c65ed4e`, `4c0321992c`, `5a40a22908` | Odane |
| 1.5 | Smoke test (below) | | |

One merge means one deployment and one place to go back to.

**What happened on 2026-12-24 (times in UTC):**

| Step | Result |
|---|---|
| Before | A backup from the same day, confirmed by a download from Google Drive, drill passed. The adult owner's approval, the switch being off and the yes to Release 1 were confirmed by Odane |
| 1.1 | 16:24, `0057` to `0059` applied after a dry run that listed exactly these |
| 1.2 | 16:24, `0060` applied the same way. The ledger has 61 migrations, the last one is `0060`. Total view counts kept |
| 1.3 | Passed on the website from before, signed out and signed in |
| 1.4 | 17:06, #76 (`integration/roadmap`) merged as `5253e90`, deployment `3072b118`. Then #51 as `a45903d` and #75 as `b6e842a`, deployment `35209841`, live at 17:10. The last two change only `tools/backup`. All CI checks on `b6e842a` passed |
| 1.5 | Passed in desktop Chrome at 1280 and 390 pixels, signed out and signed in; all 222 script and style files served are those of `b6e842a`. The signed-in checks ran on `5253e90`, which has the same website |
| Cleaned up | The test account was deleted through Settings, and its invitation removed. Everybody else's projects, drafts, comments, profiles and files are as before. Two entries stay on purpose: the deletion job and the line in the moderation record |

Nothing had to be undone. **Not checked:** a real phone, Safari, and Cloudflare's rollback button.

**To go back from Release 1**, the website's deployment is `52e5d39f` (commit `58ec5bb`). For Release 2 it is `35209841` (commit `b6e842a`), unless something else was deployed in between.

#50, #52, #55, #56, #57 and #58 are still open on GitHub although `main` holds every one of their commits: GitHub refuses to point a pull request at `main` when it has nothing new for it. They can simply be closed.

**Not part of it**, each with its own yes: the functions of #48 (`account-deletion-recovery` first and alone, then `delete-account`), and the alerts of #47, which need an account in Microsoft 365. The functions that run today go on working.

**Wait at least a day before Release 2**, so not before 17:10 UTC on 2026-12-25. Look at the scheduled jobs and the health check once more.

## Release 2: build logs and sign-up

| | Step | Commit | OK |
|---|---|---|---|
| 2.1 | A new backup: `run`, `confirm` with a download from Google Drive, then `status` | | Adult owner |
| 2.2 | Apply `0061` | `514c439079` (#60) | Odane |
| 2.3 | Point #61 at `main` and merge it. It contains #60 | `15b48bcd1b` (#61) | Odane |
| 2.4 | When the new sign-up page is live, apply `0062`. **Never before:** nobody could sign up | `15b48bcd1b` (#61) | Odane |
| 2.5 | Sign up with an invitation: two rows in `agreements`. Update a test project with a log, and correct the log | | |

## Release 3: Workshop, tags, words, limits

| | Step | Commit | OK |
|---|---|---|---|
| 3.1 | A new backup: `run`, `confirm` with a download from Google Drive, then `status` | | Adult owner |
| 3.2 | Count the empty values for `0067` again. There must be none | | |
| 3.3 | Apply `0063` to `0067`. Today's website works with all of them | `5ae36de665` (#73) | Odane |
| 3.4 | Point the last pull request at `main` and merge it. It contains #64 to #73. **This is also the approval of the new wording** (#66) | `4c7d8655db` (#74) | Odane |
| 3.5 | Deploy the function `product-metadata`, from the same commit. Never before `0066`: no link would be looked up | `4c7d8655db` (#74) | Odane |
| 3.6 | Smoke test. Archive and restore a test project; tag it, publish it, find it by the tag; add a product by its link | | |
| 3.7 | Merge #63, #59 and #62. #62 conflicts in `SECURITY_AUDIT.md` §6: keep both lines | | Odane |

#63 holds drafts. The legal pages stay "Coming soon" until the adult owner approves the texts, and sign-up stays by invitation.

## Smoke test

In a normal browser, signed out and then signed in, on a computer and a phone: the home page, Explore, a project with its pictures, Search, a profile, signing in, the Workshop, the editor (save a draft), Settings, notifications. The browser's console stays free of errors about `Content-Security-Policy`. Then `OPERATIONS.md` §12.1.

---

## Going back

**Website:** Cloudflare → Pages → Deployments → the deployment written down before → "Rollback to this deployment". It works at once. Do this first if anything looks wrong, and look for the reason afterwards. Never by rewriting `main`.

**Database:** only if a migration is the cause. Usually a new migration that repairs it is better, because going back loses data or opens a gap again.

1. Save what the table below says would be lost.
2. Put the website back first where the table says so.
3. Run the rollback file. To undo an older migration, first undo every newer one, one after the other: only that order was rehearsed.
4. `supabase migration repair --remote=<project> --status reverted <version>`. Otherwise it is never applied again.

| Migration | Put back first | What going back costs |
|---|---|---|
| `0067` | | Nothing. The new column types stay |
| `0066` | The function `product-metadata` from before | The limit on looking up links |
| `0065` | | The errors reported so far |
| `0064` | Website | All tags |
| `0063` | Website | Which projects were archived; they appear in the main list again |
| `0062` | | The record of who agreed to what. **Save `agreements` first.** The new sign-up page goes on working |
| `0061` | Website | Three of the five answers in every build log. Save them first |
| `0060` | `0066` | The limits. **View records that are gone stay gone** |
| `0059`, `0058`, `0057` | | No data, but they close gaps. Prefer a repair |

**A backup is the last resort**, for damaged data. It restores into a new project, not over this one, and everything since the backup is lost.

## When to stop

Stop, change nothing more, and tell Odane if: a dry run lists something unexpected; a check is not as described; a migration fails for another reason than a busy table; a scheduled job fails; somebody can see or change something that is not theirs; people cannot sign in or publish; or the backup is not in order. If the website is the cause, put it back first.
