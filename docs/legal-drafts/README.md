# Drafts of the legal pages

Status: **Drafts. Not published, not in force, not approved.** Written on 2026-12-23 by an assistant that is not a lawyer, from the adult owner's decisions of 2026-08-29 and from what the code does. The pages on the site still say "coming soon".

- [Privacy Policy](PRIVACY_POLICY.md)
- [Terms of Service](TERMS_OF_SERVICE.md)
- [Affiliate Disclosure](AFFILIATE_DISCLOSURE.md)

Only the adult owner can approve them (decision 20). No attorney review is planned for the first launch (decision 21); it stays possible at any time, and **the points marked with a scale below are where one would help most**.

## For the adult owner to decide

| | Question | What the draft says now |
|---|---|---|
| 1 ⚖ | Whose name stands in the documents? Decisions 1 and 4 keep it out of this repository. An agreement normally names the person on the other side | "The adult who runs Specbound" |
| 2 ⚖ | Which state's law applies? | Nothing |
| 3 ⚖ | How far is Specbound liable? | It comes "as it is", as far as the law allows. No amount |
| 4 ⚖ | Agreements with people of 13 to 17: does a parent have to agree? | Asks them to read it with a parent. Nothing is checked |
| 5 | How long are encrypted backups kept? Undecided (`docs/OPERATIONS.md` §13.2) | "[NUMBER] days" |
| 6 ⚖ | Is a change that matters announced some days before? Nothing on the site can do that yet | No. People are asked to agree before they next publish or comment. Who does neither is not asked |
| 7 | People from before the age question: ask them too? | Nothing; they will agree to the Terms, which say 13 or older |
| 8 | "Promoting" (decision 13): may Specbound show a project outside the site? | Yes, public ones, with the builder's name, and it stops when asked |
| 9 | Has a mail service been set up for sign-up emails in the Supabase dashboard? It would have to be named | Supabase sends them |

## Publishing them

1. Everything below under "Depends on" is live.
2. The adult owner answers the questions, reads all three and approves them, in the pull request that publishes them.
3. That pull request puts the text into `pages/legal/`, with the date, removes "coming soon" and the description that says so, and sets both versions in `js/config/agreements.js`.
4. Then the versions go into the database (`supabase/migrations.md`, `0062`).

A later change that matters gets a new date in both places, and everybody is asked again before they next publish or comment. A change of the wording gets a new date on the page only (decision 22).

## What each statement in the Privacy Policy rests on

Checked against the code on 2026-12-23.

| Statement | Where |
|---|---|
| Everybody can read a profile, and who follows whom | `0000`, `0012`; `access_matrix.test.sql` |
| Drafts, saved projects and likes are only for the person; nobody sees who liked or saved | `0001`, `0008`, `0009`; same test |
| A deleted comment is hidden, and its text stays | `0007`, `delete_comment()` |
| A picture's address works for up to 7 days after a project is hidden | `docs/STORAGE_ARCHITECTURE.md` §6 |
| A view is remembered until somebody opens the project again after 30 minutes. Nothing else removes it, so for a project that nobody opens it stays | `0060`, live since 2026-12-24 |
| An error report does not say who, and goes after 30 days | `0065`, `js/core/errorMonitoring.js`. Old ones go when the next one arrives |
| There is no button to delete a draft | `docs/ROADMAP.md`, "Recoverable project Trash" |
| Supabase keeps the internet address and the browser of each sign-in | The columns `ip` and `user_agent` of `auth.sessions` in production |
| A view goes with the account | `0057`, live since 2026-12-24 |
| Unfinished text, a random number and the sign-in stay in the browser | `draftRecovery.js`, `anonViewerId.js`, Supabase's library |
| The site sets no cookies; Cloudflare can set one | Specification §11 |
| The font comes from Google | Every page's `<head>` |
| The shop sees our server, not the person | `supabase/functions/product-metadata` |
| What stays after an account is deleted | `docs/OPERATIONS.md` §10.3, `0045`, `0057` |
| Discord accounts cannot be linked now | `js/core/featureFlags.js` |
| No advertising, no sale, no other tracking | Specification §3; decision 16 |

**Depends on:** #64 (`0063`, the archive), #67 (`0065`, error reports) and #68 (`0066`, counting product lookups), all in Release 3. Already live: #49 (`0057`), #51 (backups) and #56 (`0060`) since 2026-12-24, #60 (`0061`, changing Build Logs) and #61 (`0062`: age, country and agreements) since 2026-12-28.
