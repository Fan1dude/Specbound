# Drafts of the legal pages

Status: **Drafts. Not published, not in force, not approved.** Written on 2026-12-23 and gone through again on 2027-01-01 (UTC) by an assistant that is not a lawyer, from the adult owner's decisions of 2026-08-29 and from what the code does. The pages on the site still say "coming soon".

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
| 9 | **Answered:** the emails go through Microsoft 365 (seen in the settings on 2026-12-30), which also holds the support mailbox. Was it bought through GoDaddy, and does GoDaddy see anything? | Names Microsoft, not GoDaddy |
| 10 ⚖ | Register an agent for copyright complaints? Without one, Specbound [may lose the protection](https://www.copyright.gov/dmca-directory/faq.html) against claims for what its users upload. It costs $6 and lasts three years. **But the directory is public and wants a street address of whoever runs the service, not a P.O. box** unless the Office allows it. That touches decision 4 (no address in public). Decision 15 put it off; the opening is the moment to decide again | Complaints go to support@; no agent is named |
| 11 | Switch on the bot check (`docs/BOT_CHECK.md`)? | Nothing. The sentence is ready below |
| 12 ⚖ | Laws of single states about accounts of minors were **not** looked into, except for the two Californian ones below | Nothing |

## What changed on 2027-01-01

- Microsoft is named. The draft said that Supabase sends the emails, which was wrong.
- **California, [§ 22575](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-22575/)** (sites that collect personal data of people there) wants in a policy, among others: what is collected and who gets it, how changes are announced, the date from which it counts, and what happens with "Do Not Track". The last one was missing. It also asks whether *others* can follow people across sites by way of ours: none that we know of, but Google and Cloudflare see each visitor's internet address. ⚖
- **California, [§ 22581](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-22581/)** lets people under 18 remove what they posted, and wants them to be told how, and that it may not remove every copy. The second part was missing. Hiding a comment while its text stays in the database is enough there.
- "Last updated" has to become the day of publishing, which is also the version in `js/config/agreements.js`.

This is what an assistant found that is not a lawyer. It is not a check that nothing else is missing.

**Ready, if it is needed:**

- With the bot check, under "Who else receives something", in the line about Cloudflare: "When you sign in, sign up, ask for a new password, change your password or delete your account, Cloudflare Turnstile checks whether you are a person. For that it looks at your internet address and at signals from your browser ([its privacy notice](https://www.cloudflare.com/turnstile-privacy-policy/))."
- With Resend, instead of the line about Microsoft: "**Resend** delivers the emails about your account. It sees your email address, and keeps the emails for 30 days. **Microsoft** holds the mailbox support@specboundapp.com, so it sees what you write to us."

## Publishing them

1. Everything below under "Depends on" is live. (It is, since 2026-12-30.)
2. The adult owner answers the questions, reads all three and approves them, in the pull request that publishes them.
3. That pull request puts the text into `pages/legal/`, in `<main class="content-page legal-text">`, with the date, removes "coming soon" and the description that says so, and sets both versions in `js/config/agreements.js`.
4. Then the versions go into the database (`supabase/migrations.md`, `0062`).

A later change that matters gets a new date in both places, and everybody is asked again before they next publish or comment. A change of the wording gets a new date on the page only (decision 22).

## What each statement in the Privacy Policy rests on

Checked against the code on 2026-12-23. On 2027-01-01 the lines about pictures, views, error reports, drafts, the browser, the font, shops and Discord were compared with `main` again: still right.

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
| Microsoft sends the emails and holds the support mailbox | Supabase's settings, read on 2027-01-01; the domain's MX record |
| The site sets no cookies; Cloudflare can set one | Specification §11 |
| The font comes from Google | Every page's `<head>` |
| The shop sees our server, not the person | `supabase/functions/product-metadata` |
| What stays after an account is deleted | `docs/OPERATIONS.md` §10.3, `0045`, `0057` |
| Discord accounts cannot be linked now | `js/core/featureFlags.js` |
| No advertising, no sale, no other tracking | Specification §3; decision 16 |

**Depends on:** nothing that is missing. Live: #64 (`0063`, the archive), #67 (`0065`, error reports) and #68 (`0066`, counting product lookups) since 2026-12-30, #49 (`0057`), #51 (backups) and #56 (`0060`) since 2026-12-24, #60 (`0061`, changing Build Logs) and #61 (`0062`: age, country and agreements) since 2026-12-28.
