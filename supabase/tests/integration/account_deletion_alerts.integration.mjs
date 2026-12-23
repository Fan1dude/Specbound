// Tests supabase/schedules/account-deletion-alerts on a DISPOSABLE local
// stack with every migration applied, functions served,
// ACCOUNT_DELETION_RECOVERY_SECRET in supabase/functions/.env and no ALERT_*
// setting, so that no email can be sent.
//
//   node supabase/tests/integration/account_deletion_alerts.integration.mjs \
//        <project dir> <database container>
//
// The exact install script runs only inside a transaction that is rolled
// back. It replaces pg_cron, pg_net and the private schema: never use a stack
// whose data you want to keep.
import { spawnSync, execFile } from "node:child_process";
import { readFileSync } from "node:fs";
const [dir, db] = process.argv.slice(2);
const file = name => readFileSync(new URL(`../../schedules/${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const install = file("account-deletion-alerts/1_install.sql"), verify = file("account-deletion-alerts/2_verify.sql"), rollback = file("account-deletion-alerts/3_rollback.sql");
const secret = readFileSync(`${dir}/supabase/functions/.env`, "utf8").match(/^ACCOUNT_DELETION_RECOVERY_SECRET=(.+)$/m)[1].trim();
const args = ["exec", "-i", db, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-f", "-"];
const run = query => { const r = spawnSync("docker", args, { input: query }); return { ok: r.status === 0, out: r.stdout.toString().trim(), err: r.stderr.toString() }; };
const sql = query => { const r = run(query); if (!r.ok) throw new Error(r.err); return r.out; };
let bad = 0; const check = (name, ok, detail = "") => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: " + detail}`); };
const until = async (test, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await new Promise(r => setTimeout(r, 400)); } return false; };
const setSecret = value => sql(`delete from vault.secrets where name = 'account_deletion_recovery_secret'; select vault.create_secret('${value}', 'account_deletion_recovery_secret');`);
const BASE = "https://xpxjqyraizntbtijzoyp.supabase.co/functions/v1/", PRODUCTION = `${BASE}account-deletion-alert`;
const toLocal = script => script.replaceAll(BASE, "http://kong:8000/functions/v1/");
const quiet = () => sql("update public.account_deletion_jobs set state = 'storage_cleaned', review_paths = '{}', claimed_at = null, claimed_by = null");
const fail = () => sql("insert into public.account_deletion_jobs (former_user_id, state) values (gen_random_uuid(), 'failed')");
const responses = status => Number(sql(`select count(*) from net._http_response where status_code = ${status}`));
const ALERT = "select private.alert_on_account_deletion_health()";

sql("drop schema if exists private cascade; drop extension if exists pg_cron cascade; drop extension if exists pg_net cascade");
quiet(); setSecret(secret);
let r = run(install); check("refuses until the recovery schedule is installed", !r.ok && /account-deletion-recovery first/.test(r.err), r.err);
sql(toLocal(file("account-deletion-recovery/1_install.sql")));
const others = () => sql("select string_agg(j::text, ';' order by jobname) from cron.job j where jobname <> 'account-deletion-alert'") + sql("select string_agg(md5(pg_get_functiondef(oid)), ',' order by proname) from pg_proc where pronamespace = 'private'::regnamespace and proname in ('invoke_account_deletion_recovery','check_account_deletion_health','trim_account_deletion_cron_history')");
const before = others();
sql("delete from vault.secrets where name = 'account_deletion_recovery_secret'");
check("refuses without the Vault secret", !run(install).ok); setSecret(secret);

r = run(`${install.replace(/^commit;$/m, "")}
  select 'job=' || count(*) from cron.job where jobname = 'account-deletion-alert';
  select 'secret=' || count(*) from pg_proc where pronamespace = 'private'::regnamespace and prosrc like '%${secret}%';
  select 'open=' || count(*) from unnest(array['anon','authenticated','service_role']) r, pg_proc p where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute');
  select 'table=' || count(*) from unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r, 'private.account_deletion_alerts', 'select,insert,update,delete');
  insert into public.account_deletion_jobs (former_user_id, state) values (gen_random_uuid(), 'failed');
  select 'sent=' || (private.alert_on_account_deletion_health() is not null);
  select 'to=' || string_agg(distinct url, ',') from net.http_request_queue;
  rollback;`);
check("the exact script adds one job and only ever addresses production", /job=1/.test(r.out) && /sent=true/.test(r.out) && r.out.includes(`to=${PRODUCTION}`) && !/https?:\/\//.test(install.replaceAll(PRODUCTION, "")), r.err + r.out);
check("no secret in the source; no other role can use it", /secret=0/.test(r.out) && /open=0/.test(r.out) && /table=0/.test(r.out), r.out);
check("nothing from that run was kept", sql("select to_regclass('private.account_deletion_alerts') is null") === "t");

const local = toLocal(install);
check("local copy installs, twice over", run(local).ok && run(local).ok && sql("select count(*) from cron.job where jobname = 'account-deletion-alert'") === "1");
check("the three existing jobs are unchanged", others() === before);
check("healthy: no request, and the day is not used up", sql(`${ALERT} is null`) === "t" && sql("select count(*) from private.account_deletion_alerts") === "0");
fail();
sql("delete from vault.secrets where name = 'account_deletion_recovery_secret'");
check("a missing secret fails loudly and does not use up the day", !run(ALERT).ok && sql("select count(*) from private.account_deletion_alerts") === "0");
setSecret(secret);
const ids = await Promise.all([1, 2, 3, 4, 5].map(() => new Promise(done => execFile("docker", ["exec", db, "psql", "-U", "postgres", "-d", "postgres", "-Atc", ALERT], (e, out) => done(e ? "error" : out.trim())))));
check("five runs at once: one request", ids.filter(Boolean).length === 1 && !ids.includes("error"), JSON.stringify(ids));
check("the unconfigured function answers 503 and sends nothing", await until(() => responses(503) === 1) && sql("select content::jsonb ->> 'error' from net._http_response where status_code = 503") === "alerts_not_configured");
check("later the same day: no request", sql(`${ALERT} is null`) === "t");
sql("update private.account_deletion_alerts set sent_on = sent_on - 1");
check("the next day, still unresolved: one more", sql(`${ALERT} is not null`) === "t" && sql(`${ALERT} is null`) === "t");
quiet();
check("the test message can be requested while healthy", sql("select private.request_account_deletion_alert(true) is not null") === "t" && await until(() => responses(503) === 3));
setSecret("w".repeat(64)); sql("select private.request_account_deletion_alert(true)");
check("a wrong secret is rejected", await until(() => responses(401) === 1)); setSecret(secret);
sql("delete from private.account_deletion_alerts"); fail();
sql("select cron.schedule('account-deletion-alert', '2 seconds', 'select private.alert_on_account_deletion_health()')");
check("cron itself sends one, then stops", await until(() => sql("select count(*) >= 3 from cron.job_run_details d join cron.job j using (jobid) where jobname = 'account-deletion-alert' and status = 'succeeded'") === "t") && await until(() => responses(503) === 4) && sql("select count(*) from private.account_deletion_alerts") === "1");
check("the secret is in no history or response", sql(`select (select count(*) from cron.job_run_details d where d::text like '%${secret}%') + (select count(*) from net._http_response n where n::text like '%${secret}%')`) === "0");
check("the verify script runs", run(verify).ok);
r = run(rollback); check("rollback removes the alerts only, twice over", r.ok && run(rollback).ok && others() === before && sql("select (select count(*) from cron.job where jobname = 'account-deletion-alert') + (select count(*) from pg_proc where proname in ('alert_on_account_deletion_health', 'request_account_deletion_alert')) + (to_regclass('private.account_deletion_alerts') is not null)::int") === "0", r.err);
quiet(); sql(file("account-deletion-recovery/3_rollback.sql"));
console.log(bad ? `${bad} FAILED` : "ALL PASSED"); process.exitCode = bad ? 1 : 0;
