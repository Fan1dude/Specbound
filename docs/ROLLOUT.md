# Rollout

Status: Prepared on 2026-12-23. **Release 1 is live since 2026-12-24, Release 2 since 2026-12-28, Release 3 since 2026-12-30** (see "What happened" under each). #83 to #88 and step 3.7 (#63, #59, #62) are live since 2026-12-31, see "After Release 3". Each step marked **OK** needs a clear yes from the person named, at that time.

How the open pull requests reach production, in three releases that can each be undone. Notes and check queries for every migration are in `supabase/migrations.md`; the general rules are in `OPERATIONS.md` §12. Delete this file when the last release is done.

**Rehearsed on 2026-12-23**, on a throwaway database in CI that started as production is today (ledger `0056`, production's own column types): every migration from the commit named below and in this order, then every rollback file in reverse, then all of them again. After the rollbacks the 821 catalogue entries were as before, apart from what the rollback files say they leave: `project-images` stays private (production already is), `0067` keeps its types, and `0057` keeps a wider check on component submissions. The second time gave exactly the same 951 entries, and the access test passed 116 of 116. Merging was simulated too: no conflict except the known one in #62. **Not rehearsed:** Cloudflare's rollback button, and anything on the real project.

---

## Before the first step

This is what had to be true before Release 1. Release 2 has its own list below.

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

#50, #52, #55, #56, #57 and #58 were closed instead of merged: GitHub refuses to point a pull request at `main` when it has nothing new for it. Checked before closing: `main` holds all of their commits and, except for five lines that #57 replaced, every line they added. Their branches are still there.

**Not part of it**, each with its own yes: the functions of #48 (`account-deletion-recovery` first and alone, then `delete-account`), and the alerts of #47, which need an account in Microsoft 365. The functions that run today go on working.

**Wait at least a day before Release 2**, so not before 17:10 UTC on 2026-12-25. Look at the scheduled jobs and the health check once more.

## Release 2: build logs and sign-up

**For people:** updating a project asks what changed, and builders can correct a log. Signing up asks for an age of 13 or older and a home in the U.S. Sign-up stays by invitation, and the legal pages stay "Coming soon".

### Before it starts

Every line must be true on that day. Otherwise wait.

| | Check | Who |
|---|---|---|
| 1 | It is later than 2026-12-25, 17:10 UTC. True since then | |
| 2 | A backup made today (the one of 2026-12-24 does not count): `run`, `confirm` with a download from Google Drive, `drill`, and `status` ends with "Everything is in order" | Adult owner |
| 3 | A clear yes to Release 2 | Odane |
| 4 | A clear yes to one invitation for one person, valid for a day, and to a test account that is deleted afterwards. No invitation can be used today, so without this step 2.5 has no sign-up | Odane |
| 5 | Supabase → Project Settings → Integrations → GitHub: "Deploy to production" is still off | Whoever has the dashboard |
| 6 | The website that runs is still the deployment `35209841` (commit `b6e842a`). That is where a rollback goes. On 2026-12-26 at 04:08 UTC all 222 style and script files served were those of `b6e842a`, and GitHub names this deployment for it; the dashboard itself still has to be looked at | Whoever has the dashboard |
| 7 | 61 migrations up to `0060`; three scheduled jobs without a failure in 24 hours; no waiting locks; no unfinished account deletion. True on 2026-12-26 at 04:08 UTC; look again on the day | Read-only |
| 8 | Nothing that `0061` and `0062` create is there yet. True on 2026-12-26 at 04:08 UTC; look again on the day | Read-only |
| 9 | `main` is `b6e842a`; #60 is `514c439079` and #61 is `15b48bcd1b`, both green. True on 2026-12-26 at 04:08 UTC | Read-only |

### Steps

Each step only after the one before is as described.

| | Step | Commit | Go on if | OK |
|---|---|---|---|---|
| 2.1 | Apply `0061` | `514c439079` (#60) | The dry run lists `0061_build_logs.sql` and nothing else. Then the ledger has 62 rows, and a visitor sees projects and their logs as before. Saving and publishing on today's website was shown in the rehearsal | Odane |
| 2.2 | Point #61 at `main` and merge it, with a merge commit. It contains #60 | `15b48bcd1b` (#61) | If `main` was still `b6e842a`, the tree of the merge is `5405be6fcfcd564cf09118e5aaed3b57854f7204`, the one that was tested (`git rev-parse <merge>^{tree}`). CI is green | Odane |
| 2.3 | Look at the new website | | The sign-up page has two boxes, for age and country. The served files are those of the merge. No new errors in the console. Write down the new deployment | |
| 2.4 | Apply `0062`. **Never before 2.3 is right:** nobody could sign up | `15b48bcd1b` (#61) | The dry run lists `0062_sign_up_agreements.sql` and nothing else. Then the ledger has 63 rows | Odane |
| 2.5 | With the test account: sign up with the invitation; publish a project, update it with a log, correct the log; take it offline; Settings; sign out | | Two rows in `agreements`. The corrected words are shown, and the version stays the same | |
| 2.6 | The smoke test below. Delete the test account through Settings, then its invitation | | Everybody else's counts are as before | |

Somebody who had the old sign-up page open since before 2.2 is told, after 2.4, that the account could not be created. Loading the page again helps.

### Going back from Release 2

| When | What to do | Afterwards |
|---|---|---|
| After 2.1 | Nothing has to go back: today's website works with `0061` | |
| After 2.2, before 2.4 | The website, to `35209841` | Everything works as before. `0061` can stay |
| After 2.4, only signing up is wrong | Save `agreements`, then roll back `0062`. **The new website stays** | Signing up works, without being recorded |
| After 2.4, the website is wrong | The website, to `35209841`, **and then `0062` as well, at once** | With `0062` and the old website **nobody can sign up**; everything else works. As soon as `0062` is taken back, signing up works again |
| `0061` is the cause | First the two above, then `0061`. Save `reason`, `learned` and `next_step` of `build_revisions` first | The title and the text of each log stay |

**Rehearsed on 2026-12-24** with made-up data, a real browser and a complete stack in CI: today's website and the new one, in every state above, forwards, all the way back, and forwards again. Every step passed, both dry runs listed exactly one file, and no project, version, draft or comment was lost. The merge of #61 with `main` was tested too: 2,380 browser checks, the tests of the backup tool and all static checks.

**What happened on 2026-12-28 (times in UTC):**

| Step | Result |
|---|---|
| Before | A backup from the same day (16:59), confirmed by a download from Google Drive, drill passed. Odane confirmed that the adult owner made or approved it, that "Deploy to production" is off and that `35209841` is running, and gave the yes to Release 2, to one invitation and to one test account. The read-only checks were as in the list |
| 2.1 | 17:14, `0061` applied after a dry run that listed only it. 62 migrations; every project, version, draft, comment, profile and file as before |
| 2.2 | 17:14, #61 merged as `8414bde8c1`; its tree is the tested one |
| 2.3 | Deployment `7d97efa9`, live at 17:15. All 224 script and style files served are those of the merge; the two boxes are there; no error that `35209841` does not show too. All CI checks on the merge passed. The merge changed nothing in the database |
| 2.4 | 17:17, `0062` applied after a dry run that listed only it. 63 migrations, the last one is `0062` |
| 2.5 | Passed in desktop Chrome: without the boxes nothing is sent; with them there is an account with two rows in `agreements`; project published, updated with a log, the log corrected while the version stayed; comment, Settings, taken offline, signed out |
| 2.6 | Passed at 1280 and 390 pixels. The test account was deleted through Settings, and its invitation removed. Everybody else's data is as before the release. Two entries stay on purpose: the deletion job and the line in the moderation record |

Nothing had to be undone. **Not checked:** a real phone, Safari, and Cloudflare's rollback button.

**To go back from Release 2**, see the table above. For Release 3 the website to go back to is `7d97efa9` (commit `8414bde8c1`), unless something else was deployed in between.

#60 is contained in `main`, but still open: GitHub closes it only if it points at `main`.

**Wait at least a day before Release 3**, so not before 17:18 UTC on 2026-12-29. It needs a backup from its own day and its own yes.

## Release 3: Workshop, tags, words, limits

**For people:** the Workshop says what to continue, projects can be archived and have tags, and the pages speak of projects, versions and builders. Behind that: errors are recorded without anything about the person, lookups of product links are limited, and lists load faster. Sign-up stays by invitation, and the legal pages stay "Coming soon".

**Live since 2026-12-30.** Odane approved it on 2026-12-29, and on 2026-12-30 with #82 as its last step.

### Before it starts

Every line must be true on that day. Otherwise wait.

| | Check | Who |
|---|---|---|
| 1 | It is later than 2026-12-29, 17:18 UTC. True since then | |
| 2 | A backup made today (those of 2026-12-24 and 2026-12-28 do not count): `run`, `confirm` with a download from Google Drive, `drill`, and `status` ends with "Everything is in order" | Adult owner |
| 3 | A clear yes to Release 3. **Given on 2026-12-29** | Odane |
| 4 | Is #82 part of it? Not answered yet. Without an answer, Release 3 ends with #80 | Odane |
| 5 | A clear yes to one invitation for one person, valid for a day, and to a test account that is deleted afterwards. The ones for Release 2 are used up. Without this, 3.6 is done signed out only | Odane |
| 6 | Supabase → Project Settings → Integrations → GitHub: "Deploy to production" is still off | Whoever has the dashboard |
| 7 | The website that runs is still the deployment `7d97efa9` (commit `8414bde8c1`). That is where a rollback goes. True on 2026-12-30 at 16:31 UTC, as far as GitHub names it | Whoever has the dashboard |
| 8 | 63 migrations up to `0062`; three scheduled jobs without a failure in 24 hours; no waiting locks; no unfinished account deletion. True on 2026-12-30 at 16:31 UTC; look again on the day | Read-only |
| 9 | `main` is `8414bde8c1`; the commits below are still the heads of their pull requests, and green | Read-only |

### Steps

Each step only after the one before is as described.

| | Step | Commit | Go on if | OK |
|---|---|---|---|---|
| 3.1 | Count the empty values for `0067` again (`supabase/migrations.md`) | | There are none | |
| 3.2 | Apply `0063` to `0067`, together | `5ae36de665` (#73) | The dry run lists these five files and nothing else. Then the ledger has 68 rows, and today's website works as before | Odane |
| 3.3 | Point the last pull request at `main` and merge it, with a merge commit. It contains #64 to #74. **This is also the approval of the new wording** (#66) | With #82: `944a83a73d`. Without: `5cd504c4a3` (#80) | If `main` was still `8414bde8c1`, the tree of the merge is `f8308bae1aa9324902a50a606150400d407842cf` with #82, and `5aabb87c98f6f8ea908883aeefce62b7a2d5db59` without (`git rev-parse <merge>^{tree}`). CI is green | Odane |
| 3.4 | Look at the new website | | The served files are those of the merge. No new errors in the console. Write down the new deployment | |
| 3.5 | Deploy the function `product-metadata`, and no other: `supabase functions deploy product-metadata --remote=<project>`. **Never before 3.2:** no link would be looked up | The commit of 3.3 | It answers a visitor with 401 | Odane |
| 3.6 | With the test account: publish a project with tags and find it by one; archive it and restore it; add a product by its link; then the smoke test below. Delete the account through Settings, then its invitation | | One lookup is counted in `write_counts`. Everybody else's counts are as before | |
| 3.7 | Merge #63, #59 and #62, one after the other. Point #62 at `main` first | The heads on that day | No conflict | Odane |

**The function changes more than its limit.** The one that runs in production is still the first version, of commit `58ec5bb` (read back and compared on 2026-12-30). With 3.5 it also gets #48's change to Supabase's current keys, and falls back to the old key if there is no current one. Its log says `LEGACY_API_KEY` in that case. The two functions for account deletion are not touched; #48 needs its own yes for them.

### Going back from Release 3

| When | What to do | Afterwards |
|---|---|---|
| After 3.2 | Nothing has to go back: today's website and function work with all five | |
| After 3.3, the website is wrong | The website, to `7d97efa9`. **The database and the function stay** | Everything works as before. Tags and what is archived are kept, but not shown |
| Only product links are wrong | Deploy `product-metadata` from `58ec5bb` | Links work, without the new limit |
| A migration is the cause | First the website, then the function from `58ec5bb`, then `0067`, `0066`, `0065`, `0064`, `0063`, only as far as needed. Save `tags` and `archived_at` first | Tags and archives are gone. Everything else is as before |

**Rehearsed on 2026-12-30** with made-up data, a real browser and a complete throwaway stack that started like production: `0062`, production's own column types, today's website, and the function of `58ec5bb`. Forwards through every state above, with a computer and a phone's screen; back with the website alone; back with everything; and forwards again. All 100 steps passed. With each version of the website and of the database, somebody new signed up, a project was updated with a log, an old version was brought back, and a visitor found the project. Both dry runs listed exactly the five files, and after applying and after taking back, every row that existed before was the same. The new function without `0066` looks nothing up, as expected. **Not rehearsed:** Cloudflare's rollback button, deploying the function to the real project, and a link to a real shop.

**All later merges were simulated too,** in the order below: no conflict is left. The result passed 2,653 browser tests in each of Chrome, Firefox, WebKit and an emulated iPhone, and the check of all 122 views.

**What happened on 2026-12-30 (times in UTC):**

| Step | Result |
|---|---|
| Before | A backup from the same day (17:25), confirmed by a download from Google Drive, drill passed; both copies checked again before the start. A first one from 17:22 is good too, but its drill stopped at a mistyped recovery code. Odane confirmed that the adult owner made the backup, that "Deploy to production" is off and that `7d97efa9` is running, and gave the yes to Release 3 through #82, to one invitation and to one test account. The read-only checks were as in the list, and all 224 script and style files served were those of `8414bde8c1` |
| 3.1 | No empty values |
| 3.2 | 17:34, `0063` to `0067` applied after a dry run that listed only these five. 68 migrations. Every project, version, draft, comment, profile, like, notification, account and file as before; the website of Release 2 worked with them |
| 3.3 | 17:35, #82 merged as `0b6218758b`; its tree is the expected `f8308bae`. GitHub started no checks that afternoon, so CI ran on the merge only at 18:28 UTC: green. The same tree had passed everything locally before |
| 3.4 | Deployment `ffcd21a8`, ready at 17:35:57. **For about 100 seconds the domain served old and new files mixed**, until Cloudflare had it everywhere (17:37:37). After that all 230 files were those of the merge. The main pages are right at 1280 and 390 pixels, without new errors |
| 3.5 | 17:39, only `product-metadata` deployed (version 4). A visitor gets 401 |
| 3.6 | Passed in desktop Chrome, pages also at 390 pixels: sign-up with the invitation, Settings, a draft with tags, a product link through the new function (counted), published, updated with a log, the log corrected, found by its tag, archived and restored, comment, taken offline after 68 seconds, signed out. The test account was deleted through Settings, then its invitation. Everybody else's data is as before the release. The record of the deletion itself stays, as intended |
| 3.7 | **Not done with Release 3**: that yes went through #82. Approved on 2026-12-30, see "After Release 3" |

Nothing had to be undone. **Not checked:** a real phone, Safari, and Cloudflare's rollback button.

**Found on the way, older than this release:** after somebody pastes a product link, the first click on "Fill details from link" does nothing. The button is only switched on when the field is left. The second click works. Repaired in #87, for every button after every field of that form.

### After Release 3

**Row 1 and step 3.7 are approved** by Odane (2026-12-30, 18:44 UTC): one merge of #83 to #88, not before 17:47 UTC on 2026-12-31 (12:47 in New York), if every required check is green and the checks before it are in order; and #63, #59 and #62 once all their checks pass. Rows 2 to 4 are only recommended by the assistant. No step changes the database.

| | What | Go back to |
|---|---|---|
| 1 | **Live since 2026-12-31.** After a day without trouble, so not before 17:47 UTC on 2026-12-31: #83 to #88 in one merge. Point #88 at `main`; it contains the others. Explore's filters fold away on phones (#83); a check of every page as a whole and what it found, such as focus that could not be seen in high contrast (#84); tab titles that name the project or person (#85); **a search on Explore no longer finds almost everything** (#86); the first click after typing in a product counts (#87); pages that could not load say so and offer another try, and Settings, Workshop and comments lose nothing on the way (#88) | `ffcd21a8` |
| 1b | **Live since 2026-12-31, 20:03 UTC**, approved by Odane that day: #89, a single letter no longer makes a search find everything. `main` = `3749c8fab9`, deployment `a5a4e548`. Live files and the search checked afterwards | `520ab7b6` |
| 1c | **Live since 2027-01-01, 01:09 to 01:12 UTC**, approved by Odane that day, one after the other: #91 (a lost connection is not called a wrong password; `758bc834`, deployment `16c11358`), #92 (the bot check, switched off; `16272098`, `72311068`), #93 (documents; `1820272c`, `3e962eaa`). Each `main` had the files that were tested. After each: all 236 live scripts and styles as in `main` three times, 11 pages on a computer and at the size of a phone, the search, sign-in with made-up answers, no bot check loaded, the invitation still asked for, 68 migrations, no failed job, no reported error | `3e962eaa` has the same site as `72311068`; without #92 `16c11358`; without both `8e6ae86d` |
| 1d | **Live since 2027-01-01, 01:39 and 01:45 UTC**, approved by Odane that day: #94 (what people read when an email can't be sent, and a button that sends the confirmation again; `6dd1fec1`, deployment `76ceaf01`), then #95 (documents; `0f3b5b86`, `87086c5d`). The same checks as in 1c after each, and the new button with made-up answers | `87086c5d` has the same site as `76ceaf01`; without #94 `3e962eaa` |
| 2 | #81, a newer Supabase client, which every page runs. Alone, because it touches everything. Point it at `main` first | `a5a4e548` |
| 3 | #79, the backup guide. Afterwards the practice has to be done once more | Not on the website |
| 4 | #77, only for CI. Dependabot brings it up to date by itself. #78 can be closed: #81 replaces it | Not on the website |

**#63, #59 and #62 wait for the same window.** Every push to `main` makes Cloudflare build and publish the site, also one that only changes documents, and #62 changes the site itself: how links that people enter are shown, and a link to the Affiliate Disclosure page ("Coming soon") at the bottom of every page.

**What to do, in this order:**

| | What | Good when |
|---|---|---|
| a | Before anything, on the day itself and not before 17:47 UTC | `main` is still `0b6218758b` and `ffcd21a8` is running; the four heads are the ones that were rehearsed; every check is green; the live files are those of Release 3; 68 migrations up to `0067`, three scheduled jobs without a failure in 24 hours, no waiting locks |
| b | Point #88 at `main` and merge it with a merge commit | The tree of `main` is `3cc8f7e1ed`, the one that was tested |
| c | Wait for Cloudflare, then about two minutes more: until then the domain serves old and new files mixed. Write down the new deployment | Every live file equals `main` |
| d | Smoke test (below), signed out, on a computer and at the size of a phone. A search on Explore for a word that is in no project finds nothing | No error in the console |
| e | #63, then #59, then #62. Point #63 and #62 at `main` first. Each publishes the site again, so c after each, and d after #62 | No conflict; the last tree equals the rehearsed one |
| f | Watch for two hours: health, errors, live files | Nothing new |

**What happened** (UTC, 2026-12-31)

| | Result |
|---|---|
| a | 17:50: everything as described |
| b | 17:50: #88 merged, `main` = `734584fb82`, tree as tested. Deployment `8ac7595b` |
| c, d | All 232 scripts and styles as in `main`, three times. 11 pages, on a computer and at the size of a phone, signed out: in order. A search for a made-up word finds nothing |
| e | #63 (17:56, `5b60a0d4`), #59 (17:57, `c2626ae3`), #62 (17:57, `520ab7b6`). `main` = `02df512abc`, tree as rehearsed. c and d again: in order. Links to other sites on published projects work |
| f | 20:00 to 20:03: nothing new. Every request to production between 17:58 and 20:03 was answered without an error, all jobs ran, the live files were those of `main`. One of the page visits had to be repeated, because the computer that checks went to sleep during it |

The console shows two messages that were there before: the content policy blocks a script that Cloudflare adds to each page, and the computer used here cannot reach Cloudflare's statistics. **Left open:** a search that contains a single letter as its own word, such as "a zeppelin", still found every project. #89 repaired it the same day. Short common words are still open: "the zeppelin" finds every project that contains "the".

**Not covered:** no invitation and no test account were approved for this, so what needs signing in is tested only against made-up data. Odane can look at the Workshop, the editor and Settings with their own account afterwards.

**Signed in, locally (2026-12-31).** The same code, with #89, went through the whole site on a throwaway database with production's 68 migrations, in Chromium, Firefox and an emulated iPhone: 31 steps each, all passed. Among them: signing up, writing and publishing a project, pictures, comments, likes, follows, reports, archive and restore, build logs, Settings, a new password, moderation, deleting a project and an account, and all pages as a visitor, a builder and a moderator. With the keyboard alone, 12 pages on a computer and a phone: focus always visible, nothing covered. Emails and real phones are not part of that.

**Rehearsed on 2026-12-30.** #88 first had a conflict with `main` in one test file of the backup tool, because both had made the same test patient; it now contains `main` and keeps the stricter test. One test file of #88 took longer than the runner allows and is now quick. After that, all four go in without a conflict. The result was tested as a whole: 2,804 browser tests in each of the four engines, every page on a phone and a computer, all static checks.

**Why #82 should be the last step of Release 3:** it repairs the phone layout and two links on a profile that lead nowhere ("Sign In to Follow", also wrong on the live site, and "Edit your profile"). It changes no database and is one step to take back. Short dialogs on phones stay small and centred in it: they fit from 320 px on, and nothing in them is cut off.

`docs/legal-drafts` holds drafts. The legal pages stay "Coming soon" until the adult owner approves the texts, and sign-up stays by invitation.

## Opening sign-up to everybody

Not planned for a date. The adult owner decides it, after everything here is done. The first three are the adult owner's decision of 2026-08-29 (packet, item 9); the others come from `OPERATIONS.md` and this plan.

| | What has to be true | State on 2027-01-01 (UTC) |
|---|---|---|
| 1 | The Privacy Policy, the Terms and the Affiliate Disclosure are published | Drafts in `docs/legal-drafts`. The adult owner has not approved them |
| 2 | Sign-up asks for the age, a home in the U.S. and agreement with the policies, and the database refuses an account without them | Age and home: live since 2026-12-28 (#61). The policies are asked for once they are published (row 1) |
| 3 | People can delete their own account | Live since 2026-12-23 |
| 4 | Somebody is told when a deletion gets stuck | #47. Waits for an account and a yes; until then the [weekly check](WEEKLY_CHECK.md), which nobody has been named for yet |
| 5 | Emails go out through a mail service that lasts and is big enough. Without the email nobody can confirm an account or set a new password | **Works today, but not ready for the opening.** See "Email" below |
| 6 | Backups are made regularly, not only before a release | Three so far, of 2026-12-24, 2026-12-28 and 2026-12-30, each before a release |
| 7 | A person has gone through `REAL_DEVICE_CHECK.md` on an iPhone and an Android phone | Not done |
| 8 | A decision about bots, before sign-up opens. `ROADMAP.md` calls this a blocker for a public beta | Open. The limits of `0060` (live) are for each account, and somebody can make many accounts. The usual answer is a check such as Cloudflare Turnstile at sign-up, sign-in and password reset, which Supabase verifies on its server. It is a new outside service, so the adult owner decides, and the Privacy Policy has to name it. **Built, tested and live, but switched off** (#92, [`BOT_CHECK.md`](BOT_CHECK.md)) |

**The shortest way there.** Everything else can wait until after the opening. For the people who have to do it, the same as one list: [`OWNER_CHECKLIST.md`](OWNER_CHECKLIST.md).

| | Who | What to do | Done when |
|---|---|---|---|
| A | Adult owner | Answer the open questions in `legal-drafts/README.md` and approve or correct the texts | The three pages are published, and sign-up asks for agreement |
| B | Adult owner | **In January 2027:** steps 1 and 2 of [`EMAIL_READINESS.md`](EMAIL_READINESS.md), about an hour. **Before the opening:** step 4, a service made for such emails | A sign-up, a password reset and an email change arrive from our domain, on Gmail and on Outlook, with SPF, DKIM and DMARC passed. Then set the limit for emails an hour to what the opening needs |
| C | Adult owner | Turnstile, yes or no. Recommended: yes; it is free for this size and Supabase checks it on its server | With a yes: the steps in [`BOT_CHECK.md`](BOT_CHECK.md) and a sentence in the Privacy Policy. A sign-up without the check is refused by the database service, not only by the page |
| D | Anybody with the phones | `REAL_DEVICE_CHECK.md` on an iPhone and an Android phone, about half an hour each | Every line has an answer. An emulator does not count |
| E | Adult owner | The account for alerts (#47) and a yes to switch it on. Or, recommended for the start: a named person does the [weekly check](WEEKLY_CHECK.md), with a fixed day | A test alarm has arrived, or the first weekly check is written down |
| F | Adult owner | A fixed day for the backup, for example the first Sunday of a month ([how](WEEKLY_CHECK.md#the-backup)) | The next one is made without a release as its reason |
| G | Assistant, after a yes | The one line below, as its own pull request, on a day when somebody can watch for two hours | A stranger's sign-up works from start to first published project |

A to C can go on at the same time. C needs a sentence in A, so decide it before the texts are published.

### Email

The checklist for the administrator, with everything that was found, is [`EMAIL_READINESS.md`](EMAIL_READINESS.md). In short:

- The emails go out through a Microsoft 365 mailbox, 30 an hour for the whole project. It worked on 2026-12-30, the last time one was sent.
- **Microsoft begins to end the sign-in that Supabase uses toward the end of January 2027** (not in December 2026, as this file said before). An exemption until 31 March 2027 is free, but an administrator has to ask for it. The mailbox's own setting is not enough.
- The emails are probably not signed for our domain (no DKIM key). That also takes an administrator, and costs nothing.
- Before the opening they should go through a service made for it. That is a new company and the adult owner's decision.

**The whole day was rehearsed** on 2027-01-01 against a local Supabase with a made-up mail server: no invitation, the three drafts as published texts, the bot check with Cloudflare's test keys, all at once, in Chromium, Firefox and WebKit as an iPhone. A stranger signed up, confirmed the address, published a first project, and everybody could see it. An account from before was asked for the texts once, before its first comment. A sign-up page left open from before was told to reload. What it found is repaired: our own checks would have refused the bot check, and the texts had no lists and headings as big as titles.

**The step itself** is one line in `js/pages/signup/app.js`: `BETA_INVITE_REQUIRED = false`. The field for the code and the sentence about the closed beta then stay hidden, and no migration is needed.

**The code is a question of the page only.** The database never asks for it, so somebody who calls the API directly can sign up without one already today. Since Release 2, also they have to give the statements of row 2.

**To close it again,** set the line back. That does not stop somebody who calls the API. The switch that stops every new account is in the Supabase dashboard (Authentication → "Allow new users to sign up"); it also stops people with a code.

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
| `0066` | The function `product-metadata`, from commit `58ec5bb` | The limit on looking up links |
| `0065` | | The errors reported so far |
| `0064` | Website | All tags |
| `0063` | Website | Which projects were archived; they appear in the main list again |
| `0062` | | The record of who agreed to what. **Save `agreements` first.** The new sign-up page goes on working. The one from before Release 2 does not work until this is taken back |
| `0061` | Website | Three of the five answers in every build log. Save them first |
| `0060` | `0066` | The limits. **View records that are gone stay gone** |
| `0059`, `0058`, `0057` | | No data, but they close gaps. Prefer a repair |

**A backup is the last resort**, for damaged data. It restores into a new project, not over this one, and everything since the backup is lost.

## When to stop

Stop, change nothing more, and tell Odane if: a dry run lists something unexpected; a check is not as described; a migration fails for another reason than a busy table; a scheduled job fails; somebody can see or change something that is not theirs; people cannot sign in or publish; or the backup is not in order. If the website is the cause, put it back first.
