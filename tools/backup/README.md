# Encrypted backups

**Status: proposed. Tried only with made-up data on local stacks. It has never
run against production, and nothing is scheduled.**

One command copies the whole database and every Storage file, proves that the
copy can be restored, encrypts it, and puts a second copy in another place.

- **Never on disk unencrypted.** The data stays in memory until it is encrypted.
  It passes through containers that have no disk and no log. (`supabase db dump`
  works differently: Docker keeps what it prints in a log file while it runs.)
- **This computer cannot open its own backups.** They are encrypted to a public
  key. Opening one takes a recovery code, which is shown once and kept by the
  adult owner.
- **Tested every time.** Each backup is restored into an empty database without a
  network and compared with the source: the rows of every table, and every
  function, policy, trigger and grant.
- **Changes do not go unnoticed.** Backups are signed. A changed, swapped or
  renamed one is refused.
- **Old ones go by fixed rules**, and only once the adult owner has turned that
  on.

## What is in a backup

| | |
|---|---|
| **Included** | Specbound's tables, functions, policies and grants; accounts with their password hashes; the migration history; every Storage file |
| **Left out on purpose** | Sessions, sign-in tokens, one-time codes and Supabase's sign-in log. After a restore, everyone signs in again |
| **Has to be set up again** | Scheduled jobs and Vault secrets (their names are listed), Edge Functions and their secrets, Auth settings, API keys |

## Setting it up

**Each step needs the adult owner's approval**, because the result can read
everything in production.

1. **Decide two things.** How long backups are kept ([below](#how-long-they-are-kept));
   the privacy policy has to say so too. And where the second copy goes: storage
   the adult owner controls that is not in this computer, such as a synced
   OneDrive folder, or a USB drive that is unplugged between backups. If this
   computer is lost or ransomware gets in, that copy is all there is.
2. **Turn on disk encryption** (BitLocker). Windows can write parts of memory to
   disk.
3. **Install it** from a checkout of the reviewed commit that is used for nothing
   else: `npm ci` in this folder. It needs Node 20, Docker Desktop running, and
   Git for Windows, which includes GnuPG.
4. **Create the keys:**

   ```
   node backup.js setup <project-ref>
   ```

   The adult owner does this in their own terminal window. Save the recovery code
   in their password manager and on paper. **Without it, no backup can ever be
   opened.** Everything else goes into `%LOCALAPPDATA%\Specbound\backup`.
5. **Give it its own access**, so that it can be withdrawn by itself:
   - In Supabase, under **Settings → API Keys**, add a secret key named `backups`.
     It is used to read the files. Do not copy it: the tool asks for it each time
     and keeps it in memory.
   - Under **Account → Access Tokens**, generate a token for the Specbound project
     only, with an expiry date and these permissions: **Database** (read and
     write), **API keys** (read only) and **API key secrets** (read only). Save it
     so that only this Windows user can read it:

     ```powershell
     Read-Host -AsSecureString "Access token" | Export-Clixml "$env:LOCALAPPDATA\Specbound\backup\token.xml"
     ```

   Neither is read-only in effect. The Supabase CLI needs "read and write" to get
   a temporary database login, and a secret key can change data. The tool itself
   only reads: it uses one read-only transaction.
6. **Name the folder for the second copy** in `config.json` there. It must exist:

   ```json
   { "source": "<project-ref>", "copies": ["D:\\Specbound backups"], "deleteOld": false }
   ```
7. **Try it:** `node backup.js run`, then `node backup.js drill`, then
   `node backup.js status`, which must end with "Everything is in order".
8. **Schedule it**, once all of that works. In PowerShell:

   ```powershell
   $do = New-ScheduledTaskAction -Execute (Get-Command node).Source -Argument "backup.js run" -WorkingDirectory "<this folder>"
   $when = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 11:00
   $how = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)
   Register-ScheduledTask -TaskName "Specbound backup" -Action $do -Trigger $when -Settings $how
   ```

   It runs while that user is signed in, and catches up if the computer was off.

## Looking after it

- **Every week:** `node backup.js status`. **Nobody is told if backups stop**, so
  this is the only way to notice. It checks every backup in both places and says
  what needs a person.
- **Before any risky change:** `node backup.js run`.
- **Every three months:** `node backup.js drill`. It opens the newest second copy
  with the recovery code and rebuilds it, as a real restore would. It also proves
  that the code still works.
- **After changing tables or this tool:** the rehearsal (see [Tests](#tests)).

### How long they are kept

| Age | Kept |
|---|---|
| Up to 14 days | All |
| Up to 28 days | The newest of each week |
| Up to 90 days | The newest of each month |
| Over 90 days | None |

With one backup a week, that is about seven. The two newest good ones always stay.
A backup still holds the data of accounts deleted after it was made, so 90 days is
also how long that data can live on.

Nothing is deleted until `deleteOld` is `true` in `config.json`. Until then,
`node backup.js prune` lists what is due. It deletes nothing if the newest good
backup is over ten days old or the clock looks wrong, never more than three at a
time, and never a damaged one: a person should look at that. The numbers are at
the top of `lib/retention.js`.

## Restoring

To get back single rows, restore into an empty local stack (`--to local:<folder>`) and
copy them by hand. Never restore over production: the tool refuses any project
that is not empty.

1. Create a new project with the same Postgres version. Do not run the migrations.
2. Sign in with `npx supabase login`, as someone who may open the new project.
3. In a terminal window:

   ```
   node backup.js restore --from "<folder>\<backup>" --to <new-project-ref>
   ```

   It fills the project, uploads the files and compares the result with the source.
4. **Repeat what happened after the backup was made:** first place again every
   legal hold, then delete again every account deleted since then. The old project
   lists both, in `legal_holds` and `account_deletion_jobs`, if it can still be
   read. See `docs/OPERATIONS.md` §13.2.
5. Set up again what a backup does not hold (see the table above). The scripts in
   `supabase/schedules/` contain the old project's address.
6. Point the site to the new project (`js/core/config.js` and `_headers`), as a
   reviewed change.

On another computer, the folder with the second copy and the recovery code are
enough. `HOW TO RESTORE.txt` in it explains how to open a backup without this tool.

## Limits

- Someone who controls this computer can read production while it runs, and can
  sign a false backup. They still cannot open the old ones.
- Everything is held in memory. That is fine up to about 1 GB; Specbound has about
  20 MB.
- Files are read just after the database. If one changes in between, everything is
  read again, up to three times.
- If Supabase moves the project to a newer major version of Postgres, the image in
  `lib/database.js` has to follow.

## Tests

- `node --test test/unit.test.js` needs nothing else and also runs in CI.
- `node test/rehearsal.mjs <source folder> <target folder>` does all of it on two
  disposable local stacks: it makes a backup, tampers with copies, runs a drill,
  restores into an empty project, and checks sign-ins, files and access there. Run
  it after changing this tool or how tables, policies or Storage are used.
