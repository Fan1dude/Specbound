# Email when the database or Storage fills up

**Status: proposed. Not installed, and no alert has ever been sent.** Until it
is, look at the sizes once a month (`docs/OPERATIONS.md` §9).

Once a day the database adds up its own size and the size of the stored files.
From 80 % of what the Free plan includes, it asks for an email in the same way
as the [account deletion alerts](../account-deletion-alerts/README.md): the same
function, the same mailbox, no other service. The email holds two numbers and
fixed text, and comes every day until there is room again.

- **It needs those alerts first**, set up and tested, with the version of
  `account-deletion-alert` that knows this message.
- **It cannot see the traffic** (5 GB a month on the Free plan). Look at Usage
  in the Supabase dashboard for that.
- Everything that can stop the other alerts stops this one too. If one email is
  lost, the next day's says the same.

## Setup

With the adult owner's approval, in the SQL Editor: run `1_install.sql`, then
`2_verify.sql`, where both `ok` must be true. `select * from private.size_health();`
shows the numbers of now. To stop it, run `3_rollback.sql`. Run that one before
the rollback of the account deletion alerts, whose function this uses.

With another plan, change the two limits in `size_health()` and the two numbers
in the text of the email (`supabase/functions/account-deletion-alert/lib.ts`).

## Tests

`supabase/tests/integration/size_alerts.integration.mjs` on a disposable local
stack, and `supabase/functions/account-deletion-alert/index.test.ts`.
