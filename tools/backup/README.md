# Encrypted backups

**Status: proposed. Tried only with made-up data on local stacks. It has never
run against production, and nothing is scheduled.**

One command copies the whole database and every Storage file, tests the copy,
encrypts it, and puts a second copy in another place.

- **Never on disk unencrypted.** The data stays in memory until it is encrypted.
  It passes through containers that have no disk and no log. (`supabase db dump`
  works differently: Docker keeps what it prints in a log file while it runs.)
- **This computer cannot open its own backups.** They are encrypted to a public
  key. Opening one takes a recovery code, which is shown once and kept by the
  adult owner.
- **Tested every time.** The database is restored into an empty one without a
  network and compared with the source: the rows of every table, and every
  function, policy, trigger and grant. Each file is compared with its record in
  the database. Putting files back into Storage is only tried in the
  [rehearsal](#tests).
- **Changes do not go unnoticed.** Backups are signed. A changed, swapped or
  renamed one is refused.
- **Old ones go by fixed rules**, and only once the adult owner has turned that
  on.

## What is in a backup

| | |
|---|---|
| **Included** | Specbound's tables, functions, policies and grants; accounts with their password hashes; the migration history; every Storage file |
| **Left out on purpose** | Sessions, sign-in tokens and Supabase's sign-in log. After a restore, everyone signs in again |
| **Has to be set up again** | Scheduled jobs and Vault secrets (a restore lists their names), Edge Functions and their secrets, Auth settings, API keys. If there ever are any: tables turned on for Realtime, Realtime policies, event triggers and changed role settings (a restore lists what differs) |

A code that was emailed to someone just before the backup, for example to reset a
password, is in it too. It stops working when it expires, as it would have anyway.

## Setting it up

**Each step needs the adult owner's approval**, because the result can read
everything in production. Before backups become regular (step 8), migration `0060` has
to be applied: it limits how much one person can add in a day, and with it how fast the
backups can grow. A single backup before a risky change does not have to wait for it.

1. **Decide two things.** How long backups are kept ([below](#how-long-they-are-kept));
   the privacy policy has to say so too. And where the second copy goes: storage
   the adult owner controls that is not in this computer, such as
   [Google Drive](#google-drive), or a USB drive that is unplugged between backups. If this
   computer is lost or ransomware gets in, that copy is all there is. Ransomware
   could damage a synced folder too; it cannot reach a drive that is unplugged.
2. **Turn on disk encryption** (BitLocker). Windows can write parts of memory to
   disk.
3. **Install it** from a checkout of the reviewed commit that is used for nothing
   else: `npm ci` in this folder. It needs Node 22 or newer, Docker Desktop, and Git
   for Windows, which includes GnuPG. Let Docker Desktop start when you sign in: a
   scheduled run waits for it, but only for ten minutes.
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
     write), **Connection pooling** (read only; needed where there is no IPv6),
     **API keys** (read only) and **API key secrets** (read only). Every run fails
     after the expiry date, so note it down. Save the token so that only this
     Windows user can read it:

     ```powershell
     Read-Host -AsSecureString "Access token" | Export-Clixml "$env:LOCALAPPDATA\Specbound\backup\token.xml"
     ```

   Neither is read-only in effect. The Supabase CLI needs "read and write" to get
   a temporary database login, and a secret key can change data. The tool itself
   only reads: it uses one read-only transaction.
6. **Name the folder for the second copy** in `config.json` there. It must exist,
   and every backslash must be doubled:

   ```json
   { "source": "<project-ref>", "copies": ["D:\\Specbound backups"], "deleteOld": false }
   ```
   If a program copies that folder to the cloud, name it a second time, written the
   same way: `"cloud": "G:\\My Drive\\Specbound backups"`. `status` then reports a
   problem until a download has shown that the newest backup really is there.
7. **Try it:** `node backup.js run`, then `node backup.js confirm` for a cloud folder
   (see [Google Drive](#google-drive)), then `node backup.js drill`, then
   `node backup.js status`, which must end with "Everything is in order".
8. **Schedule it**, once all of that works. In PowerShell:

   ```powershell
   $do = New-ScheduledTaskAction -Execute (Get-Command node).Source -Argument "backup.js run --window" -WorkingDirectory "<this folder>"
   $when = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 11:00
   $how = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 3)
   Register-ScheduledTask -TaskName "Specbound backup" -Action $do -Trigger $when -Settings $how
   ```

   It runs while that user is signed in, and catches up if the computer was off. If
   anything needs a person, it opens a window that says so, also if the run dies or
   is not done after two and a half hours. **While it runs, there is an empty black
   window. Leave it open:** closing it ends the run, and so does turning off the
   computer. The next run then says so in a window as soon as it starts.

## Google Drive

It needs only what is there already: Google Drive for desktop, signed in, and a
browser. No new access, no other program, nothing to pay while the account has
room. The tool writes the second copy into a folder in **My Drive**, and Google
Drive uploads it.

**A full folder on this computer does not show that anything was uploaded.** So a
person downloads the folder in the browser, and `confirm` compares it: the
signature, the SHA-256 of the encrypted backup, and the key files have to be the same
as here.

`guide.ps1` leads through all of it, one question at a time. In PowerShell, in this
folder:

```powershell
powershell -ExecutionPolicy Bypass -File guide.ps1 -Practice
powershell -ExecutionPolicy Bypass -File guide.ps1 -Commit <reviewed commit> -Project <project-ref>
```

- **`-Practice` comes first.** It sends 3 MB of made-up data to Google Drive, opens
  its folder in the browser and waits for the download. The one thing to do is to click
  the folder's name, then **Download**. It needs no Docker, no recovery code and
  nothing from production, and it removes what it made.
- **The backup** asks the adult owner to approve the copy and the account before
  anything is read, and stops at every question that is not answered.
- It takes only a zip file that Windows has marked as a download from Google, unpacks it
  (it is still encrypted), compares it, and deletes it.

By hand: download the folder, unpack it, and run
`node backup.js confirm --from "<unpacked folder>"`. Never copy it from the
Google Drive folder on this computer: that would prove nothing.

**What the adult owner has to know before approving it:**

- **What Google gets:** the encrypted backups, their dates and sizes, and
  `private-key.asc`. That key is locked with the recovery code; without it there, a lost
  computer would mean lost backups. **The recovery code never goes into Google Drive**,
  nor into the password manager of the same Google account, which is the one in Chrome.
- **Who can get at it:** whoever gets into that Google account, or this computer. They
  can delete the copy but not read it. Turn on 2-Step Verification, and keep the
  folder unshared.
- **It is not a drive that is unplugged.** Deleting on this computer also deletes in
  Google Drive, and ransomware here could reach both copies. If the account is closed
  or locked, its copy is gone.
- **Deleted files stay in the trash for 30 days**
  ([Google](https://support.google.com/drive/answer/2375102)) and take up room until
  then. Someone can empty the trash sooner. This counts for the
  [privacy policy](#how-long-they-are-kept).

## Looking after it

- **Every month:** `node backup.js status`. It checks every backup in both places
  and says what needs a person. **If the scheduled task itself stops, nobody is
  told**, so this is the only way to notice. The same goes for a run that ends in
  its first second.
- **Before any risky change:** `node backup.js run`, and `confirm` if the second copy is
  in the cloud.
- **Every three months:** `node backup.js drill`. It opens the newest second copy
  with the recovery code and rebuilds its database, which also shows that the code
  still works. Better still, do this on another computer, with
  `--from <folder of the second copy>`: then the code is not typed on the one that
  makes the backups (see [Limits](#limits)). A drill leaves its date beside the
  backups, where `status` finds it.
- **After changing tables or this tool:** the rehearsal (see [Tests](#tests)).

### If config.json is lost

It holds no secret, only which project is backed up and where the copies go. The keys
beside it are what matters: **never rename, move or delete their folder, and never run
`setup` again.** New keys cannot open the old backups. Write the file again, in PowerShell:

```powershell
$file = "$env:LOCALAPPDATA\Specbound\backup\config.json"
if (-not (Test-Path $file)) { [IO.File]::WriteAllText($file, '{ "source": "<project-ref>", "copies": [], "deleteOld": false }') }
```

`guide.ps1` adds the folder in Google Drive again by itself. Any other copy, and
`"deleteOld": true` if that was on, have to be put back by hand.

### How long they are kept

For 80 days. With one a week, that is about twelve backups. The two newest good
ones always stay.

**What the privacy policy has to say.** A backup still holds the data of accounts
deleted after it was made. Old backups are deleted during a run, so with weekly
runs that are at most three days late, none gets older than **90 days**. That
holds only while nobody leaves a reported problem unsolved, because some problems
stop the deleting. Add the time that the place of the second copy keeps deleted
files: Google Drive's trash keeps them for another 30 days, so up to **120 days** in
all. OneDrive's recycle bin keeps them for 30 too, or 93 in a work account.

Nothing is deleted until `deleteOld` is `true` in `config.json`. Until then,
`node backup.js prune` lists what is due. It deletes nothing if the newest good
backup is over ten days old or the clock looks wrong, never more than ten at a
time, and never a damaged one: a person has to look at that and delete it. The
numbers are at the top of `lib/retention.js`.

### If a table cannot be read

A single damaged row can make a table unreadable. Everything else is still backed up
and copied, and the run names the table: `rows public.builds (unreadable, XX001)`,
with Postgres' code for the reason. Such a backup does not count as good, so older
ones are kept. Find and repair the row soon: until then, no new backup has that table.

There are five exceptions, because the tool itself needs to read them:
`storage.objects`, `storage.buckets`, `supabase_migrations.schema_migrations`, `cron.job`
and `vault.secrets`. If one of those is damaged, the run fails, nothing is saved, and the
message shows only the code.

### If a file cannot be read

If Storage has lost a file, refuses it or does not answer, everything else is still
backed up and copied, and the run names the file by its id in `storage.objects`.
Reading all the files may take an hour; after that, the backup is made without the
rest. Such a backup does not count as good, so older ones that may still have the
file are kept. Get the file back from one of those, or delete its record if it is
not needed.

### If a restore cannot put a file back

It goes on, and names the file by its id, with Storage's answer. The new project
then has the file's record without its content, so the site shows a broken image.
Files that were missing or different in the backup already are named too. If
only the connection failed, start again with another new project. But Storage never
takes some files back: whoever uploads a file chooses its type, and it refuses a few
of those. Of others it keeps only a part; the restore reads every file again, and
says "kept differently". Such a file is still complete in the backup. Take it out by
hand, as `HOW TO RESTORE.txt` explains, and upload it again with a normal type, or
delete its record.

## Restoring

To get back single rows, restore into an empty local stack
(`--to "local:<full path>"`) and copy them by hand. A local stack keeps everything
on this computer's disk without encryption, so delete it afterwards with
`supabase stop --no-backup`. Never restore over production: the tool refuses any
project that is not empty.

1. Create a new project with the same Postgres version. Do not run the migrations.
2. Sign in with `npx supabase login`, as someone who may open the new project.
3. In a terminal window:

   ```
   node backup.js restore --from "<folder>\<backup>" --to <new-project-ref>
   ```

   It fills the project, uploads the files and compares the result with the source.
   If it stops halfway, delete that project and start again with another new one.
4. **Repeat what happened after the backup was made:** first place again every
   legal hold, then delete again every account deleted since then. The old project
   lists both, in `legal_holds` and `account_deletion_jobs`, if it can still be
   read. See `docs/OPERATIONS.md` §10 and §10.15.
5. Set up again what a backup does not hold (see the table above). The scripts in
   `supabase/schedules/` contain the old project's address.
6. Point the site to the new project (`js/core/config.js` and `_headers`), as a
   reviewed change.
7. Point the backups to it too: change `source` in `config.json` and repeat step 5
   of [Setting it up](#setting-it-up) for the new project. Otherwise they go on
   saving the old one.

**On another computer** you need the folder with the second copy, the recovery
code, and a checkout of this repository with what step 3 of
[Setting it up](#setting-it-up) lists. `HOW TO RESTORE.txt` in that folder explains
how to open a backup without this tool. Not every GnuPG will do: with libgcrypt
1.12.0, which Ubuntu 26.04 has (`gpg --version` shows it), it sometimes refuses the
right code. This tool says so if that happens.

## Limits

- **Whoever gets control of this computer can read and change production** with the
  saved token. If that ever happens, withdraw the token and replace every secret
  key, because the token can read them all. Such a person can also make false
  backups, and delete the real ones that this computer can reach. Old backups stay
  closed to them unless they see the recovery code: setup shows it on this
  computer, and a drill or restore here asks for it.
- Everything is held in memory, about seven times over. Tried with 500 MB; Specbound
  has about 20 MB. One run reads at most 1 GB of files, the smallest first, and
  names those it left out.
- Files are read just after the database. If one changes in between, the database is
  read again, and with it the files that were not right, up to three times.
- Grants that someone changed on Supabase's own tables (`auth`, `storage`) are
  neither backed up nor noticed. Specbound has none.
- The Supabase CLI sometimes asks GitHub whether there is a newer version.
- If Supabase moves the project to a newer major version of Postgres, the image in
  `lib/database.js` has to follow.

## Tests

- `node --test test/unit.test.js` needs nothing else. CI runs it too, on Windows. It
  practises the guide with a folder that stands in for Google Drive.
- `node test/rehearsal.mjs <source folder> <target folder>` does all of it on two
  disposable local stacks: it makes a backup, loses a file, damages a table, kills a
  run, tampers with copies, runs a drill, restores into an empty project, and checks
  sign-ins, files and access there. Run it after changing this tool or how tables,
  policies or Storage are used.
- **Not tried yet:** a real Supabase project, and the scheduled task.
