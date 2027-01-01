# Execution Plan

**What only people can do is in one list: [`OWNER_CHECKLIST.md`](OWNER_CHECKLIST.md).**

Status: Working document. Started 2026-12-23, after Odane approved finishing the roadmap without routine check-ins.

What is approved but not finished, in the order in which it is built, and when each part counts as done. **This file decides nothing about the product.** `VISION.md`, `SCOPE.md`, `PRODUCT_ARCHITECTURE.md`, `TERMINOLOGY.md`, `BRAND.md`, `ROADMAP.md` and the [27B decision packet](milestones/MILESTONE_27B_ADULT_OWNER_DECISION_PACKET.md) do. If this file disagrees with one of them, they are right.

**Starting again after a break:** read the table below, then the open pull requests. A part is only "done" when its pull request says how it was tested.

---

## What needs somebody's approval

Work goes on around these; none of them happens without a clear yes.

| Step | Who |
|---|---|
| Merging into `main` (the site changes at once), applying a migration, deploying a function | Odane, each time |
| A fresh backup, and who keeps the recovery code | Adult owner |
| `0060`, because it deletes old view records | Odane. Approved on 2026-12-23, applied on 2026-12-24 |
| Publishing the Privacy Policy, the Terms and the Affiliate Disclosure | Adult owner (packet, item 20) |
| Accounts, permissions, secrets, dashboard settings, anything that costs money, messages to people outside | Adult owner |
| Rewriting the visible texts (B6). `TERMINOLOGY.md` wants a separate approval for it: merging #66 is that | Odane |
| Opening sign-up to everybody (`BETA_INVITE_REQUIRED`) | Adult owner, after everything in packet item 9 is live. The list is in `ROLLOUT.md`, "Opening sign-up to everybody" |

---

## The work

**Status:** open, building, in review (pull request open), done (merged and live), waiting (for an approval above), dropped.

**Order of the pull requests:** #60 → #61 → #64 → #65 → #66 → #67 → #68 → #69 → #70 → #71 → #72 → #73 → #74 → #80 → #82 → #83 → #84 → #85 → #86 → #87 → #88, each on top of the one before; #59 and #63 on their own. Since 2026-12-30 #62 stands on #80 and #81 on #85, because they touched the same lines. All of them start from `integration/roadmap`, which holds #46 to #58 and is in `main` since 2026-12-24 (Release 1). #60 and #61 are in `main` since 2026-12-28 (Release 2), #64 to #74, #80 and #82 since 2026-12-30 (Release 3), #83 to #88, #59, #62 and #63 since 2026-12-31. `supabase/migrations.md` says for each migration whether it or its website comes first, and `ROLLOUT.md` puts everything in one order, with checks and the way back.

### A. Before sign-up can open to everybody

| | What | Approved in | Done when | Status |
|---|---|---|---|---|
| A1 | Sign-up asks for age 13 or older, a home in the U.S., and agreement with the Terms and Privacy Policy, and says what other people can see | Packet 5 to 8, 22 | Nobody gets an account without all of it, also not through the API; what was agreed to, which version and when is stored; a new version asks again only if it is marked as a real change; works with keyboard and screen reader | done, 2026-12-28 (#61). Agreement with the Terms and the Privacy Policy is asked for once they are published |
| A2 | Privacy Policy, Terms of Service, Affiliate Disclosure | Packet 13 to 16, 19, 22, 23 | Drafts say only what the code does and the packet decided; each statement about data was checked against the code; the pages stay "Coming soon" until the adult owner approves the text | drafts in `docs/legal-drafts` since 2026-12-31 (#63); publishing waits for the adult owner |
| A3 | Links to shops | Packet 23 | One function renders every link people enter; the disclosure page is in the footer; a link says "Affiliate link" only if Specbound itself enrolled it | done, 2026-12-31 (#62) |
| A4 | What to do in an incident, and with a copyright complaint | Packet 15, 18 | Two checklists in `OPERATIONS.md` that a person can follow without knowing the code | done, 2026-12-31 (#62) |
| A5 | Terms of Supabase and Cloudflare | Packet 17 | A summary with links and dates for the adult owner to confirm | written, 2026-12-31 (#62); the adult owner has not confirmed it |
| A6 | Self-service account deletion, legal hold, moderation record without names | Packet 11, 12 | Live since 2026-12-23. Item 12 still asks the adult owner whether the internal id of a deleted account may stay in the moderation record | done; one question open |
| A7 | Somebody is told when a deletion gets stuck (#47), or looks every week (`WEEKLY_CHECK.md`); encrypted backups (#51), with a second copy in Google Drive (#75) | `OPERATIONS.md` §13 | Merged, set up, one alert received, one restore tested | code merged; first backup made and its restore tested on 2026-12-24; the alerts wait for an account and a yes, the weekly check for a person and a day |
| A8 | Limits and profile rules (#55, #56) | `ROADMAP.md` backlog, "anti-spam" | Merged and applied | done, 2026-12-24 |
| A9 | The emails last and arrive | `ROLLOUT.md`, row 5 | All steps of `EMAIL_READINESS.md` have a result | checklist written, 2027-01-01; **the adult owner has to do steps 1 and 2 in January** |
| A10 | A check against programs that make accounts (Cloudflare Turnstile) | `ROADMAP.md`; the service itself is not approved | The server refuses a sign-up without it; somebody who can't pass it is told why | done and switched off, 2027-01-01 (#92); the adult owner decides |

### B. The one workflow

Create Project → Add Build Logs → Track Progress → Finish or Archive → Revisit Later (`SCOPE.md`).

| | What | What is missing today | Done when | Status |
|---|---|---|---|---|
| B1 | Write a Build Log | The editor publishes without asking anything, so every update is called "Documentation update" | Updating a project asks what changed, optionally why, what happened, what was learned and what is next; skipping is one click; nothing typed is lost if publishing fails | done, 2026-12-28 (#60) |
| B2 | Correct a Build Log | A typo in a log stays for ever | The owner can correct the text of a log; the snapshot of the project in it never changes | done, 2026-12-28 (#60) |
| B3 | Archive and restore a project | Only "unpublish" exists | A finished or given-up project leaves the Workshop's main list, stays readable at its address as archived, and comes back with one click | done, 2026-12-30 (#64) |
| B4 | Tags | Required for Search, but there are none | A project has up to ten tags; they are shown, and Search finds them | done, 2026-12-30 (#65) |
| B5 | The Workshop answers "what should I continue?" | It shows whatever changed last, even if it is finished | The most relevant unfinished project or draft comes first, with its next step from the last log; projects that rest for a month are shown as such, without pressure | done, 2026-12-30 (#64) |
| B6 | One vocabulary | Pages still say "Blueprint", "Revision", "Creator" | Visible texts follow `TERMINOLOGY.md`; tables, files and addresses keep their names | done, 2026-12-30 (#66) |

### C. Reliability

| | What | From | Done when | Status |
|---|---|---|---|---|
| C1 | Errors in the browser are recorded | `OPERATIONS.md` §7, §13.4 | As designed there: no texts, names or tokens; limited per page and per day; old entries go | done, 2026-12-30 (#67) |
| C2 | The live database equals the migrations | `ROADMAP.md` backlog | Compared read-only, every difference explained | done, 2026-12-30 (#73). Compared on 2026-12-23: the rules about who may do what are the same; `0067` corrects the column types of the oldest tables |
| C3 | A private way to report a weakness | `SECURITY_AUDIT.md` §6 | `SECURITY.md` names the approved address | done, 2026-12-31 (#62) |
| C4 | Remaining gaps of the access test | Review of #58 | The five cases are noticed | done, 2026-12-30 (#69) |
| C5 | Limits for `product-metadata`; an alarm for size | `SECURITY_AUDIT.md` §6 | Counted in the database; the check runs without a new service | done, 2026-12-30 (#68). The alarm for size is ready, but not switched on in production |

### D. Polish

| | What | From | Done when | Status |
|---|---|---|---|---|
| D1 | ~~The homepage logo lights up tile by tile~~ | Odane, 2026-08-22 | Not built. Hours after that request, a repeating animation was removed on purpose (`e4b62d0`, "Keep homepage logo static after entrance"). The later decision stands | dropped |
| D2 | Every page on a phone, with a keyboard and with a screen reader | `ENGINEERING_STANDARDS.md` | No page wider than 360 px; axe finds nothing serious; whole journeys work with the keyboard | #70, #74, #80 and #82 are live since 2026-12-30, #83, #84 and #85 since 2026-12-31. On 2026-12-24 all pages, menus and dialogs were looked at on screenshots from 320 to 768 px, with the longest texts possible; what was wrong is in #82, and the filters on Explore in #83. Since #84 a check opens every page, signed out and signed in, on a phone and a desktop, and finds nothing from axe, no text lost at twice the size and no focus that cannot be seen, also in high contrast. Every browser test now also runs in Firefox, WebKit and an emulated iPhone. A real iPhone, Android phone, Safari on a Mac and a screen reader are still to be tried by a person |
| D2b | A search on Explore finds what was searched for | Seen on 2026-12-30 in the pictures of #84 | A word that is in no project finds nothing; plurals and typing errors still work | done, 2026-12-31 (#86, #89). Short common words such as "the" still find every project that contains them |
| D2c | Nothing is lost or left unsaid when something is slow, fails or is pressed twice | Audit of 2026-12-30: slow, failing and no network on 17 pages; keyboard only on 12 | Every page that cannot load says so and can try again; the first click counts; two presses do one thing | done, 2026-12-31 (#87, #88) |
| D3 | Speed | Master prompt, §13 | No page waits for requests one after another that could run together; pictures have sizes; no layout shift | done, 2026-12-30 (#70, #71) |
| D4 | Documents say what is true | | README, `ARCHITECTURE.md`, `LEGAL.md`; the status lines of 27B and `ROADMAP.md` once those things are live | done, 2026-12-30 (#72) |

---

## Unclear in the approved documents

These are read in the narrow way until Odane decides otherwise.

| Text | How it is read here |
|---|---|
| "Following builders or projects" (`SCOPE.md`) | Following builders exists, and projects can be saved. Following a single project is not built |
| "Settings: profile, password, preferences" | No document says which preferences. None are invented |
| "Build Logs: create, edit" and "a revision is immutable" (`STORAGE_ARCHITECTURE.md`) | The words of the log can be corrected (B2), the recorded state of the project cannot |
| "Archive" | A state of the project, separate from its status and from "unpublished". Nothing is deleted or hidden from people who have the link |

**Numbers that no document names**, chosen here and easy to change: ten tags for a project (B4), a month until a project counts as resting (B5), and the limits of `0060`, `0065` and `0066`.

## Not planned

Trash, collections, forks, AI, messages, marketplace, rankings, and everything else that `SCOPE.md` and `PARKING_LOT.md` rule out. Discord stays off until 100 published builds and its own review.
