# The Weekly Check

Ten minutes, on a fixed day, by a **named person** who may sign in to Supabase. Until the alerts (`supabase/schedules/account-deletion-alerts`) are connected, this is the only way in which anybody learns that a deletion is stuck. It is also what row E of "Opening sign-up to everybody" (`ROLLOUT.md`) asks for.

Status: written on 2027-01-01 (UTC). **Not started: the adult owner has to choose the person and the day.** Their name is kept outside this repository.

## Every week

**1. Supabase → SQL Editor → New query.** Paste this, Run. It only reads, and shows numbers, no names.

```sql
with week as (select now() - interval '7 days' as since),
checks (n, what, found, fine) as (
    select 1, 'Account deletions that need a person', case when needs_attention then 'yes' else 'no' end, not needs_attention
        from public.account_deletion_health()
    union all
    select 2, 'Failures of scheduled jobs in 7 days', count(*)::text, count(*) = 0
        from cron.job_run_details, week where status = 'failed' and start_time > since
    union all
    select 3, 'Scheduled jobs that worked in the last 25 hours', count(*) filter (where worked) || ' of ' || count(*), count(*) >= 3 and bool_and(worked)
        from (select exists (select 1 from cron.job_run_details d where d.jobid = j.jobid and d.status = 'succeeded'
            and d.start_time > now() - interval '25 hours') as worked from cron.job j) jobs
    union all
    select 4, 'Kinds of errors on the site in 7 days', count(*)::text, count(*) = 0 from public.client_errors, week where last_seen > since
    union all
    select 5, 'Open reports about content', count(*)::text, count(*) = 0 from public.content_reports where status = 'open'
    union all
    select 6, 'Feedback in 7 days', count(*)::text, null from public.feedback_submissions, week where created_at > since
    union all
    select 7, 'New accounts in 7 days', count(*)::text, null from auth.users, week where created_at > since
    union all
    select 8, 'Database, of 500 MB', round(pg_database_size(current_database()) / 1048576.0) || ' MB',
        pg_database_size(current_database()) < 400 * 1048576.0
    union all
    select 9, 'Files, of 1024 MB', round(coalesce(sum((metadata ->> 'size')::bigint), 0) / 1048576.0) || ' MB',
        coalesce(sum((metadata ->> 'size')::bigint), 0) < 800 * 1048576.0 from storage.objects
)
select what, found, case fine when true then 'ok' when false then 'LOOK' else 'to read' end as result from checks order by n;
```

**2. Where it says LOOK:**

| Line | What to do |
|---|---|
| Account deletions that need a person | `OPERATIONS.md` §10.16, **the same day**. Somebody asked for their data to be deleted, and it isn't yet. If it says that something is held, delete nothing |
| Failures of scheduled jobs; jobs that worked | One of them may be the line above: that job fails on purpose while a deletion needs a person. Otherwise: `select j.jobname, d.start_time, d.return_message from cron.job_run_details d join cron.job j using (jobid) where d.status = 'failed' order by d.start_time desc limit 10;` There should be 3 jobs. Tell the assistant |
| Kinds of errors on the site | `select last_seen, times, page, message from public.client_errors order by last_seen desc limit 20;` Send that to the assistant. Once after a release is normal, the same one every week is not |
| Open reports about content | The Moderation page on the site. Something illegal or dangerous goes to the adult owner at once |
| Database, Files | Four fifths of the free plan are used: `OPERATIONS.md` §9.1 |

**3. Read** new feedback, and `support@specboundapp.com`, the spam folder too. Requests to delete, correct or copy data: `OPERATIONS.md` §10. About copyright: §12.15. Somebody saw data that is not theirs: §12.14. Many new accounts in a week without a reason: §12.6.

**4. Open the site** in a private window, and sign in.

**5. Write it down**, below or in a private note.

## The first week of each month, also

- [ ] **A backup** (below).
- [ ] **An email:** ask for a password reset for your own account (`EMAIL_READINESS.md`, step 3). Nothing else would tell us that the emails have stopped.
- [ ] **Traffic:** Supabase → Usage. 5 GB a month are free.
- [ ] Once the alerts are connected: their test message.

## The backup

By the adult owner, who has the recovery code. 20 to 30 minutes, and every time before a release with a migration. Not a replacement for it: a backup made by hand can be forgotten, which is why it has a fixed day.

- [ ] **A new access token.** The last one was made for 7 days on 2026-12-24. Supabase → Account → Access Tokens, with the four permissions in [`tools/backup/README.md`](../tools/backup/README.md), step 5. Choose 30 days at most, or one day if it is only for today.
- [ ] Big programs closed (6 GB of free memory are needed), Google Drive running and signed in.
- [ ] Double-click **Start backup.cmd** and answer its questions. Recovery code and keys go only into that window.
- [ ] The last line says **"Everything is in order"**. Nothing else counts. Write down the date.
- [ ] It suggests to rename or make new keys: stop, and ask. The old keys open the old backups.

**Once a quarter**, a practice in which a backup is opened and restored into an empty database: `node backup.js drill`.

Later it can [run by itself every Sunday](../tools/backup/README.md) (step 8). Then this check only looks whether it ran. What has to be decided before that: how long backups are kept (question 5 in `legal-drafts/README.md`), and whether the computer may hold an access token all the time.

**So far:** 2026-12-24, 2026-12-28, 2026-12-30, each before a release. The first of them was restored as a test.

## Alerts instead

They send an email the day a deletion gets stuck, and take the first line off this list, not the others. They don't use the mailbox's password, so Microsoft's change (`EMAIL_READINESS.md`) does not concern them. But they need a registered app with its own secret in Microsoft's administration, which a mailbox bought through GoDaddy may not allow. **Recommended:** start with this check now, and connect the alerts when sign-up has opened and there are more accounts than one person can keep in mind.

## Done

| Date | By (initials) | All ok? | What was done |
|---|---|---|---|
| | | | |
