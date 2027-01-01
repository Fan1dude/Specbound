# What Only People Can Do

For **the adult owner** and **Odane**. Written on 2027-01-01 (UTC). One list, in the order in which it is best done; the links lead to the exact steps. Nobody has to know the code. Everything that a program can do on the way to the opening is done or waits for one of these.

Never put a password, a recovery code, an API key or a token into a chat, an email, a screenshot or this repository.

## 1. In January 2027: keep the emails working

**About an hour, free, by whoever administers the Microsoft 365 mailbox.** Without it, sign-ups and new passwords can stop from about the end of January.

- [ ] Ask Microsoft for the exemption: [step 1](EMAIL_READINESS.md#1-the-exemption). Ten minutes.
- [ ] Sign our emails (DKIM): [step 2](EMAIL_READINESS.md#2-signing-dkim). Microsoft's page and Cloudflare open side by side.
- [ ] Say "the two records are in Cloudflare". The assistant looks at them from outside (`node tools/email/check-dns.js`), and needs no access for it.
- [ ] Odane asks for a new password for their own account and looks at the email: [step 3](EMAIL_READINESS.md#3-looking-at-a-real-email).

## 2. Any day: three habits

- [ ] Name a person and a day for the [weekly check](WEEKLY_CHECK.md). Ten minutes a week. Until then nobody notices a deletion that is stuck.
- [ ] Choose a day of the month for [the backup](WEEKLY_CHECK.md#the-backup). The first one of 2027 needs a new access token.
- [ ] Go through [`REAL_DEVICE_CHECK.md`](REAL_DEVICE_CHECK.md) on an iPhone and an Android phone. Half an hour each, or ten minutes for the short way at its top.

## 3. Before sign-up opens: decisions of the adult owner

Yes, no, or "ask me again". The recommendation is the assistant's, not a decision.

| | Question | Recommended | Why | Read |
|---|---|---|---|---|
| a | The bot check (Cloudflare Turnstile)? | Yes, **before** b | Free. It also protects b: programs that sign up with made-up addresses make emails bounce, and a mail service stops accounts with many of those | [`BOT_CHECK.md`](BOT_CHECK.md) |
| b | Another mail service? | Yes: Resend, before 31 March | The exemption ends then. Free up to 100 emails a day | [Step 4](EMAIL_READINESS.md#4-a-service-made-for-it) |
| c | The legal texts | Answer the questions, then approve or correct | Sign-up may not open without them ([decision 9](milestones/MILESTONE_27B_ADULT_OWNER_DECISION_PACKET.md)) | [`legal-drafts`](legal-drafts/README.md) |
| d | A copyright agent? | Ask somebody who knows the law | $6, but the directory is public and wants a street address | [Question 10](legal-drafts/README.md) |
| e | How long are backups kept? | Write "up to 150 days" in the Privacy Policy while the backup is made by hand once a month; "up to 120 days" once it runs every week | The tool removes what is older than 80 days, but only when the next backup runs, and only once the adult owner has switched that on. Google Drive's trash keeps it for another 30 days ([why](../tools/backup/README.md#how-long-they-are-kept)) | [Question 5](legal-drafts/README.md) |
| f | The agreements of Supabase, Cloudflare and Microsoft | Read, and write down the date | Decision 17 in the same packet asks for it before launch | [`VENDOR_TERMS.md`](VENDOR_TERMS.md) |

a and b change what the Privacy Policy says. So decide them before c.

## 4. The opening

When everything above is done, and only with the adult owner's yes: one line of code, on a day when somebody can watch for two hours ([`ROLLOUT.md`](ROLLOUT.md), "Opening sign-up to everybody").

## Dates

| When | What |
|---|---|
| End of January 2027 | Microsoft begins. Part 1 has to be done |
| First days of February | The test email again |
| Every month | Backup, test email, traffic |
| Every three months | A backup is opened and restored as a test |
| **31 March 2027** | The exemption ends. The other mail service has to be in use |
| Second half of 2027 | Microsoft names the final end |
