# Getting the Emails Ready

Status: a checklist for **the adult owner**, who administers the mailbox. Written on 2027-01-01 (UTC) after only looking: no setting, password or DNS record was changed. **Nothing here is done until its line in "Results" is filled in.**

Without these emails nobody can confirm an account, set a new password or change their email address. People who are signed in would notice nothing.

## In short

| | What | When | Cost |
|---|---|---|---|
| 1 | Ask Microsoft for the exemption, so that the emails don't stop | **Now, before the end of January 2027** | None |
| 2 | Let Microsoft sign our emails (DKIM) | The same hour | None |
| 3 | Send one password reset and look at it | After 1 and 2, then monthly | None |
| 4 | Move to a service made for such emails | Before sign-up opens, and **before 31 March 2027** in any case | None at this size, see below |

Never put a password, an API key or a screenshot with one into a chat or this repository.

## What was found

| | | Seen |
|---|---|---|
| Who sends | Microsoft 365 (`smtp.office365.com`, port 587) as `no-reply@specboundapp.com`. Supabase signs in with the mailbox's password | 2027-01-01, settings |
| How many | 30 an hour for the whole project, one a minute for each person | same |
| Does it work | On 2026-12-30 Microsoft took an email without an error, and its link was used 34 seconds later. Since then none was sent, so nothing newer proves it | the log |
| Links for a new password | Lead to `https://specboundapp.com/pages/updatePassword.html`, as they should. An address elsewhere is replaced by our home page | 2027-01-01, tried with an invalid code |
| Who may send for us (SPF) | In order: the record names Microsoft, through GoDaddy's | DNS |
| Is it signed (DKIM) | **No key at Microsoft's two names.** So probably not with our domain | DNS |
| What others do with forgeries (DMARC) | Quarantine. Reports go to GoDaddy, not to us | DNS |

**The mailbox was probably bought through GoDaddy:** the SPF record and the address for the DMARC reports are GoDaddy's. The steps are for Microsoft's own pages. There, [the Microsoft 365 address and password count, not the GoDaddy ones](https://www.godaddy.com/help/enable-and-add-dkim-to-my-domain-for-microsoft-365-41748).

## 1. The exemption

Microsoft is ending the sign-in with a password for programs that send email, and Supabase knows no other way.

- It [begins toward the end of January 2027](https://techcommunity.microsoft.com/blog/exchange/reminder-smtp-auth-basic-authentication-will-be-disabled-by-default-soon/4583078), slowly, one organisation after the other. (Earlier notes here said the end of December 2026. Microsoft moved it.)
- Up to 50 mailboxes can be exempted **until 31 March 2027**. What comes after that is not announced. Microsoft wants to name the final end [in the second half of 2027](https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835).
- **"Authenticated SMTP" being switched on for the mailbox is not enough.** Microsoft says so itself: no setting replaces the exemption.

- [ ] Sign in to the [Microsoft 365 admin center](https://admin.microsoft.com) as Global Admin or Exchange Admin.
- [ ] Open <https://aka.ms/SMTPBasicAuthDiag>. It opens Microsoft's own check in the admin center.
- [ ] Enter the address of the mailbox that **Supabase signs in with**: Supabase → Authentication → Emails → SMTP Settings → Username. It can be another one than `no-reply@`. Ask for the exemption.
- [ ] Write down what it answers, and the date.

If it says that you lack the role, GoDaddy's support can say who has it. Don't move the mailbox for this; go to step 4 instead.

**Only if emails fail already**, look at these (they worked on 2026-12-30, so they should be right):

| Where | Has to be |
|---|---|
| admin center → Users → Active users → the mailbox → Mail → Manage email apps | "Authenticated SMTP" ticked |
| [Exchange admin center](https://admin.exchange.microsoft.com) → Settings → Mail flow | "Turn off SMTP AUTH protocol for your organization" not ticked. The [mailbox's own setting wins](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission) |
| Entra → Properties → Security defaults | Off, because they [block this sign-in](https://learn.microsoft.com/en-us/entra/fundamentals/security-defaults). **Don't switch them off for this** without thinking: they protect every account of the organisation. GoDaddy's own switch for SMTP [turns them off for the whole organisation](https://www.godaddy.com/help/enable-smtp-authentication-40981) |
| The mailbox's password | The same as in Supabase. Changing one without the other stops the emails at once |

The error for a sign-in that Microsoft has ended is [`550 5.7.30 Basic authentication is not supported for Client Submission`](https://techcommunity.microsoft.com/blog/exchange/exchange-online-to-retire-basic-auth-for-client-submission-smtp-auth/4114750). It would be in Supabase → Logs → Auth.

## 2. Signing (DKIM)

- [ ] Sign in to <https://security.microsoft.com/dkimv2> with the Microsoft 365 account, choose `specboundapp.com`, then **Create DKIM keys**. It shows two CNAME records. Copy them exactly as shown.
- [ ] Add both in **Cloudflare** → specboundapp.com → DNS. Not at GoDaddy: the domain's DNS is at Cloudflare, so GoDaddy's guide is wrong for us in this step. Type CNAME, names `selector1._domainkey` and `selector2._domainkey`, **proxy off** (grey cloud, "DNS only").
- [ ] Back on Microsoft's page, switch on **Sign messages for this domain with DKIM signatures**. If it says that the records are missing, wait an hour. It can take up to two days.

These two records add to what is there. Don't change the SPF, DMARC or MX records.

To look from outside, without signing in anywhere: `node tools/email/check-dns.js`. On 2027-01-01 it said MISSING for both DKIM records and ok for the rest.

## 3. Looking at a real email

Odane does this with their own account, no new one needed. Once after 1 and 2, in the first days of February, and then monthly with the [weekly check](WEEKLY_CHECK.md).

- [ ] On the site, "Forgot password?", your own address. The email should be there within a minute, **not in the spam folder**.
- [ ] Gmail: ⋮ → **Show original**. Outlook on the web: ⋯ → View → View message details. It has to say `spf=pass`, `dkim=pass` with `d=specboundapp.com`, and `dmarc=pass`.
- [ ] Open the link. It leads to "Set a new password" on specboundapp.com. The password needn't be changed.
- [ ] Before the opening, the same once with an address at the other one of the two (Gmail, Outlook).

If no email comes, see the table in step 1 and the log. Then tell the assistant the error's text, without addresses.

## 4. A service made for it

A mailbox is made for people who write letters, and this one loses its way of signing in. Supabase [advises](https://supabase.com/docs/guides/auth/auth-smtp) a service for such emails, on a domain of its own, so that other mail cannot harm it.

| | Free plan | Suits us |
|---|---|---|
| [Resend](https://resend.com/pricing) | 3,000 a month, **100 a day** | **Recommended.** Made for this, and [the way is described](https://resend.com/docs/send-with-supabase-smtp) |
| [Postmark](https://postmarkapp.com/pricing) | 100 a month | Too few for an opening |
| [Amazon SES](https://aws.amazon.com/ses/pricing/) | $0.10 for 1,000 emails | Cheap, but much more to set up |

### What there is to know about Resend

Read on 2027-01-01.

- **The company** is Plus Five Five, Inc. in San Francisco, and works [mainly in the United States](https://resend.com/legal/dpa). It uses [22 others](https://resend.com/legal/subprocessors), all in the United States, among them Amazon, which sends the emails.
- **It keeps each email for [30 days](https://resend.com/docs/knowledge-base/account-quotas-and-limits), with its text.** So whoever gets into that account sees people's addresses, and the links for new passwords that are still valid. Two-step sign-in is a must, and nobody but the adult owner needs access.
- **100 a day** counts from midnight UTC. Beyond it, Resend refuses and doesn't try again later. Sign-ups and new passwords then fail until the next day.
- **Too many bounces stop everything.** From [4 % of bounced emails or 0.08 % marked as spam](https://resend.com/docs/knowledge-base/account-quotas-and-limits) it can pause the account. Programs that sign up with made-up addresses cause exactly that. So the bot check ([`BOT_CHECK.md`](BOT_CHECK.md)) should be on before the opening.
- **Links stay as they are.** Counting opens and clicks is [off unless somebody switches it on](https://resend.com/docs/dashboard/domains/tracking). It has to stay off: it would send every link for a new password through another address.

### What the site does when emails fail

Tried on 2027-01-01 with a local Supabase and a made-up mail server that refused, was away, never answered, or was at its limit:

- Nobody gets half an account: if the email can't be sent, there is no account, and the same name and address work later.
- People are told that it failed. Better words, and a button that sends the confirmation again, are in #94.
- Supabase has its own limit before that, for the whole site. Somebody who is signed in notices nothing.

Not tried: Resend itself. That needs an account, which is the adult owner's decision.

### The steps

**This is a new company that sees people's email addresses.** So the adult owner decides, reads its terms first ([`VENDOR_TERMS.md`](VENDOR_TERMS.md)), and the Privacy Policy names it. About an hour, and up to three days until the domain is confirmed.

- [ ] Decide, and make the account, with an address that isn't `@specboundapp.com` and two-step sign-in.
- [ ] Domains → Add `mail.specboundapp.com`, region in the United States. Leave receiving and tracking off.
- [ ] Enter the three records it shows in **Cloudflare** → DNS, proxy off. Cloudflare wants only the part before `.specboundapp.com`:

| Type | Name | What it is for |
|---|---|---|
| MX, priority 10 | `send.mail` | Where bounced emails go |
| TXT | `send.mail` | SPF |
| TXT | `resend._domainkey.mail` | DKIM, the signature |

- [ ] They are new names. **Don't touch the MX and TXT records of `specboundapp.com` itself**, or the support mailbox stops. To look from outside: `node tools/email/check-dns.js resend`. Every line has to say ok, the one about support@ too.
- [ ] When Resend says "Verified": make an API key for this domain only and, if it offers that, only for sending.
- [ ] **Write down the old values** in Supabase → Authentication → Emails → SMTP Settings, all but the password. That is the way back, as long as the exemption holds.
- [ ] Enter there: host `smtp.resend.com`, port `465`, user `resend`, the key as password, sender `no-reply@mail.specboundapp.com`, name `Specbound`. It counts at once.
- [ ] Step 3 again, with Gmail and Outlook. `dkim=pass` now has `d=mail.specboundapp.com`. If no email comes, enter the old values again and look at the log.
- [ ] The limit for emails an hour (Authentication → Rate Limits) stays at 30 for now. 100 a day is soon reached with more.
- [ ] After a good week, change the mailbox's password at Microsoft. Supabase no longer needs it, and then nobody else has it either.

The mailbox `support@` stays where it is.

## Results

| Step | Date | Result |
|---|---|---|
| 1 Exemption | | |
| 2 DKIM | | |
| 3 Real email: Gmail / Outlook | | |
| 4 Service: decision | | |
| 4 Service: in use | | |
