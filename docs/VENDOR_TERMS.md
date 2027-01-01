# Terms of the companies that hold our data

Status: **For the adult owner to confirm.** Decision 17 asks for this review before launch ([decision packet](milestones/MILESTONE_27B_ADULT_OWNER_DECISION_PACKET.md)).

This is a summary by an assistant that is not a lawyer, read on 2026-12-23 from the pages linked below. Those pages count, not this one.

| | Supabase | Cloudflare |
|---|---|---|
| What it does for us | Accounts, database, pictures | Delivers the site, protects it, counts visits |
| Data agreement | [Data Processing Addendum](https://supabase.com/legal/dpa), no date shown | [Customer DPA](https://www.cloudflare.com/cloudflare-customer-dpa/), version 6.4 of 2026-04-03 |
| Does it apply to us already? | It says that accepting the agreement has the same effect as signing | It applies from the day on which the customer signs it or both sides agree to it otherwise |
| Tells us about a breach | In writing without undue delay, and where feasible within 48 hours | Without undue delay; no number of hours |
| Companies it uses itself | A [list](https://supabase.com/legal/customer-resources/subprocessor-list); 30 days' notice of changes to those who subscribe | A [list](https://www.cloudflare.com/gdpr/subprocessors/); new ones are added at least 30 days ahead |
| After we leave | Deletes the data, backups included, within 30 days; logs up to 365 days | Deletes or returns personal data, as the customer chooses; we found no fixed time |
| Where data can be | Anywhere it or its companies have facilities | Worldwide, with the usual clauses for Europe |
| Children | The [privacy notice](https://supabase.com/privacy) says that its services are not intended for children under 13. That is about its own customers | Nothing in the parts we read |

## For the adult owner

- [ ] Read both agreements, or have them read.
- [ ] **Cloudflare:** find out in the dashboard whether its agreement was accepted for this account, and accept it if it should apply.
- [ ] **Supabase:** subscribe to its list of companies, so that notices of changes arrive.
- [ ] Write the date of the review here: ____________

A new company that would hold personal data is reviewed in the same way **before** it is used.

## Not reviewed yet: Microsoft

Since 2026-12-30 we know that **Microsoft 365** sends the emails about accounts, and holds the mailbox support@specboundapp.com. So it sees people's email addresses and what they write to us. It was missing here, and decision 17 asks for the review before launch.

- [ ] Read Microsoft's [Products and Services Data Protection Addendum](https://www.microsoft.com/licensing/docs/view/Microsoft-Products-and-Services-Data-Protection-Addendum-DPA).
- [ ] The mailbox was probably bought through GoDaddy. If so, find out what GoDaddy can see, and read its terms too.
- [ ] If Resend sends the emails later (`EMAIL_READINESS.md`, step 4, says what we found), review its [data agreement](https://resend.com/legal/dpa) (of 2025-12-31) and its [list of companies](https://resend.com/legal/subprocessors) **before** it is used. Microsoft keeps the support mailbox.
- [ ] Cloudflare **Turnstile**, if it is switched on (`BOT_CHECK.md`), is a part of Cloudflare with [its own privacy notice](https://www.cloudflare.com/turnstile-privacy-policy/). Decision 16 asks for a review first.

## Others that receive something

- **Google Fonts** delivers the font, so it sees the internet address of every visitor.
- **Discord** only when somebody links their Discord account.
- **Shops**: when a builder adds a product by its link, our server asks that shop for the name and price. The shop sees our server, not the person.
