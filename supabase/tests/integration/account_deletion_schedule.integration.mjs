// Tests supabase/schedules/account-deletion-recovery on a DISPOSABLE local
// stack with every migration applied, functions served, and
// ACCOUNT_DELETION_RECOVERY_SECRET in supabase/functions/.env.
//
//   node supabase/tests/integration/account_deletion_schedule.integration.mjs \
//        <project dir> <database container>
//
// The exact install script runs only inside a transaction that is rolled
// back, so no local cron job can ever call the production address in it.
// It replaces pg_cron, pg_net and the private schema: never use a stack
// whose data you want to keep.
import { spawnSync, execFile } from "node:child_process";
import { readFileSync } from "node:fs";
const [dir, db] = process.argv.slice(2), here = new URL("../../schedules/account-deletion-recovery/", import.meta.url);
const file = name => readFileSync(new URL(name, here), "utf8");
const install = file("1_install.sql"), verify = file("2_verify.sql"), rollback = file("3_rollback.sql");
const secret = readFileSync(`${dir}/supabase/functions/.env`, "utf8").match(/=(.+)/)[1].trim();
const args = ["exec", "-i", db, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-f", "-"];
const run = query => { const r = spawnSync("docker", args, { input: query }); return { ok: r.status === 0, out: r.stdout.toString().trim(), err: r.stderr.toString() }; };
const sql = query => { const r = run(query); if (!r.ok) throw new Error(r.err); return r.out; };
let bad = 0; const check = (name, ok, detail = "") => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: " + detail}`); };
const until = async (test, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await new Promise(r => setTimeout(r, 400)); } return false; };
const setSecret = value => sql(`delete from vault.secrets where name = 'account_deletion_recovery_secret'; select vault.create_secret('${value}', 'account_deletion_recovery_secret');`);
const PRODUCTION = "https://xpxjqyraizntbtijzoyp.supabase.co/functions/v1/account-deletion-recovery";
const dry = script => script.replace(/^commit;$/m, "");
const quiet = () => sql("update public.account_deletion_jobs set state = 'storage_cleaned', claimed_at = null, claimed_by = null");

// Start clean, in case an earlier run left its extensions behind.
sql("drop schema if exists private cascade; drop extension if exists pg_cron cascade; drop extension if exists pg_net cascade");
quiet(); sql("delete from vault.secrets where name = 'account_deletion_recovery_secret'");
let r = run(install); check("refuses without the Vault secret, and leaves nothing behind", !r.ok && sql("select to_regnamespace('private') is null and not exists (select 1 from pg_extension where extname in ('pg_cron','pg_net'))") === "t", r.err);
setSecret(secret);
const installWithout = change => run(`begin; ${change}; ${install.replace(/^begin;$/m, "")}`);
r = installWithout("drop trigger enforce_media_file_ownership on public.project_media");
check("refuses until 0055 is applied", !r.ok && /0055/.test(r.err), r.err);
r = installWithout("drop trigger enforce_draft_build_ownership on public.project_drafts");
check("refuses until 0056 is applied", !r.ok && /0056/.test(r.err), r.err);
r = run(`begin; set local session_replication_role = replica;
  insert into public.project_drafts (id, user_id, title, category) values ('00000000-0000-0000-0000-00000000cc01', gen_random_uuid(), 'x', 'workstation');
  insert into public.project_media (draft_id, storage_path) values ('00000000-0000-0000-0000-00000000cc01', 'forged.jpg');
  insert into storage.objects (bucket_id, name, owner_id) values ('project-images', 'forged.jpg', gen_random_uuid()::text);
  set local session_replication_role = origin;
  ${install.replace(/^begin;$/m, "")}`);
check("refuses while a draft uses another account's file", !r.ok && /another account/.test(r.err), r.err);
setSecret("short"); check("refuses a short secret", !run(install).ok);
setSecret(secret);
r = run(`${dry(install)}
  select 'jobs=' || count(*) from cron.job where jobname like 'account-deletion-%';
  select 'pinned=' || (position('${PRODUCTION}' in pg_get_functiondef('private.invoke_account_deletion_recovery()'::regprocedure)) > 0);
  select 'secret=' || (select count(*) from cron.job where command like '%${secret}%') || position('${secret}' in pg_get_functiondef('private.invoke_account_deletion_recovery()'::regprocedure));
  select 'open=' || count(*) from unnest(array['anon','authenticated','service_role']) r, pg_proc p where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute');
  insert into public.account_deletion_jobs (former_user_id, state, next_attempt_at) values (gen_random_uuid(), 'auth_deleted', now());
  select 'sent=' || (private.invoke_account_deletion_recovery() is not null);
  select 'to=' || string_agg(distinct url, ',') from net.http_request_queue;
  rollback;`);
check("the exact script installs three jobs", /jobs=3/.test(r.out), r.err + r.out);
check("the exact script only ever addresses production", /pinned=true/.test(r.out) && r.out.includes(`to=${PRODUCTION}`) && !/https?:\/\//.test(install.replaceAll(PRODUCTION, "")), r.out);
check("no secret in the job or source; no other role can run it", /secret=00/.test(r.out) && /open=0/.test(r.out), r.out);
check("nothing from that run was kept", sql("select to_regnamespace('private') is null") === "t");

const local = install.replaceAll(PRODUCTION, "http://kong:8000/functions/v1/account-deletion-recovery");
r = run(local); check("local copy installs (only the address differs)", r.ok, r.err);
r = run(local); check("running it twice leaves the same three jobs", r.ok && sql("select count(*) from cron.job") === "3", r.err);
check("nothing due: nothing sent", sql("select private.invoke_account_deletion_recovery() is null") === "t" && sql("select count(*) from net.http_request_queue") === "0");
const makeJob = state => { const id = crypto.randomUUID();
    if (state === "db_prepared") sql(`insert into auth.users (instance_id, id, email, aud, role, confirmation_token, recovery_token, email_change_token_new, email_change, created_at, updated_at) values ('00000000-0000-0000-0000-000000000000', '${id}', '${id}@example.test', 'authenticated', 'authenticated', '', '', '', '', now(), now())`);
    sql(`insert into public.account_deletion_jobs (former_user_id, state, next_attempt_at) values ('${id}', '${state}', now())`); return id; };
const state = id => sql(`select state from public.account_deletion_jobs where former_user_id = '${id}'`);
const first = makeJob("auth_deleted");
setSecret("w".repeat(64)); sql("select private.invoke_account_deletion_recovery()");
check("a wrong secret is rejected and changes nothing", await until(() => sql("select count(*) from net._http_response where status_code = 401") === "1") && state(first) === "auth_deleted");
setSecret(secret);
await Promise.all([1, 2, 3, 4].map(() => new Promise(done => execFile("docker", ["exec", db, "psql", "-U", "postgres", "-d", "postgres", "-Atc", "select private.invoke_account_deletion_recovery()"], done))));
check("simultaneous runs finish the job once", await until(() => state(first) === "storage_cleaned") && sql(`select storage_cleanup_attempts from public.account_deletion_jobs where former_user_id = '${first}'`) === "1");
await until(() => sql("select count(*) from net.http_request_queue") === "0"); await new Promise(r => setTimeout(r, 2000));
const second = makeJob("db_prepared"); await new Promise(r => setTimeout(r, 1500));
check("a new job waits for cron", state(second) === "db_prepared");
sql("select cron.schedule('account-deletion-recovery', '3 seconds', 'select private.invoke_account_deletion_recovery()')");
check("cron itself takes it all the way: Auth user gone, job complete", await until(() => state(second) === "storage_cleaned") && sql(`select count(*) from auth.users where id = '${second}'`) === "0", state(second));
sql(`insert into public.account_deletion_jobs (former_user_id, state) values (gen_random_uuid(), 'failed'); select cron.schedule('account-deletion-health', '3 seconds', 'select private.check_account_deletion_health()');`);
check("a failed deletion shows as a failed health run", await until(() => sql("select count(*) > 0 from cron.job_run_details where status = 'failed' and return_message like '%ACCOUNT_DELETION_ALERT failed=1%'") === "t"));
sql("update cron.job_run_details set end_time = now() - interval '15 days' where runid = (select min(runid) from cron.job_run_details); select private.trim_account_deletion_cron_history()");
check("old run history is trimmed, recent history kept", sql("select count(*) filter (where end_time < now() - interval '14 days') = 0 and count(*) > 0 from cron.job_run_details") === "t");
check("the secret is in no history, response or leftover request", await until(() => sql("select count(*) from net.http_request_queue") === "0") && sql(`select (select count(*) from cron.job_run_details d where d::text like '%${secret}%') + (select count(*) from net._http_response n where n::text like '%${secret}%')`) === "0");
check("the verify script runs", run(verify).ok);
r = run(rollback); check("rollback removes the jobs and functions, twice over", r.ok && run(rollback).ok && sql("select (select count(*) from cron.job) + (select count(*) from pg_proc where pronamespace = 'private'::regnamespace)") === "0", r.err);
quiet(); console.log(bad ? `${bad} FAILED` : "ALL PASSED"); process.exitCode = bad ? 1 : 0;
