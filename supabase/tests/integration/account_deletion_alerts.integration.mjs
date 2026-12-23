// Tests supabase/schedules/account-deletion-alerts on a DISPOSABLE local
// stack with every migration applied, functions served,
// ACCOUNT_DELETION_RECOVERY_SECRET in supabase/functions/.env and no ALERT_*
// setting, so that no email can be sent.
//
//   node supabase/tests/integration/account_deletion_alerts.integration.mjs \
//        <project dir> <database container>
//
// The exact install script, which addresses production, runs only inside a
// transaction that is rolled back; the rest uses a copy that addresses the
// local stack. It replaces pg_cron, pg_net and the private schema: never use a
// stack whose data you want to keep.
import { spawnSync, execFile } from "node:child_process";
import { readFileSync } from "node:fs";
const [dir, db] = process.argv.slice(2);
const file = name => readFileSync(new URL(`../../schedules/${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const install = file("account-deletion-alerts/1_install.sql"), verify = file("account-deletion-alerts/2_verify.sql"), rollback = file("account-deletion-alerts/3_rollback.sql");
const secret = readFileSync(`${dir}/supabase/functions/.env`, "utf8").match(/^ACCOUNT_DELETION_RECOVERY_SECRET=(.+)$/m)[1].trim();
const run = (query, user = "postgres") => {
    const r = spawnSync("docker", ["exec", "-i", db, "psql", "-U", user, "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: query });
    return { ok: r.status === 0, out: r.stdout.toString().trim(), err: r.stderr.toString() };
};
const sql = (query, user) => { const r = run(query, user); if (!r.ok) throw new Error(r.err); return r.out; };
let bad = 0; const check = (name, ok, detail = "") => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: " + detail}`); };
const until = async (test, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await new Promise(r => setTimeout(r, 400)); } return false; };
const setSecret = value => sql(`delete from vault.secrets where name = 'account_deletion_recovery_secret'; select vault.create_secret('${value}', 'account_deletion_recovery_secret');`);
const BASE = "https://xpxjqyraizntbtijzoyp.supabase.co/functions/v1/", PRODUCTION = `${BASE}account-deletion-alert`;
const toLocal = script => script.replaceAll(BASE, "http://kong:8000/functions/v1/");
const HEALTHY = "update public.account_deletion_jobs set state = 'storage_cleaned', review_paths = '{}', claimed_at = null, claimed_by = null";
const quiet = () => sql(HEALTHY);
const fail = () => sql("insert into public.account_deletion_jobs (former_user_id, state) values (gen_random_uuid(), 'failed')");
const ALERT = "select private.alert_on_account_deletion_health()";
const row = () => sql("select string_agg(attempts || ' ' || accepted, ', ' order by alert_day) from private.account_deletion_alerts");
const later = interval => {
    sql(`update private.account_deletion_alerts set requested_at = requested_at - interval '${interval}'`);
    sql(`update net._http_response set created = created - interval '${interval}'`, "supabase_admin");
};
const ask = query => new Promise(done => execFile("docker", ["exec", db, "psql", "-U", "postgres", "-d", "postgres", "-Atqc", query], (e, out) => done(e ? "error" : out.trim())));
const status = id => sql(`select coalesce((select status_code || ' ' || content from net._http_response where id = ${id}), '')`);
const answered = id => until(() => status(id) !== "");
// Stands in for a reply from a configured function.
const reply = (id, code, content) => sql(`update net._http_response set status_code = ${code}, content = '${content}' where id = ${id}`, "supabase_admin");

sql("drop schema if exists private cascade; drop extension if exists pg_cron cascade; drop extension if exists pg_net cascade");
quiet(); setSecret(secret);
const refused = install.replace(/^commit;$/m, "rollback;");
let r = run(refused); check("refuses until the recovery schedule is installed", !r.ok && /account-deletion-recovery first/.test(r.err), r.err);
sql(toLocal(file("account-deletion-recovery/1_install.sql")));
const others = () => sql("select string_agg(j::text, ';' order by jobname) from cron.job j where jobname <> 'account-deletion-alert'") + sql("select string_agg(md5(pg_get_functiondef(oid)), ',' order by proname) from pg_proc where pronamespace = 'private'::regnamespace and proname in ('invoke_account_deletion_recovery','check_account_deletion_health','trim_account_deletion_cron_history')");
const before = others();
sql("delete from vault.secrets where name = 'account_deletion_recovery_secret'");
check("refuses without the Vault secret", !run(refused).ok); setSecret(secret);

r = run(`${install.replace(/^commit;$/m, "")}
  select 'job=' || schedule || ' ' || command || ' ' || active from cron.job where jobname = 'account-deletion-alert';
  select 'rls=' || relrowsecurity from pg_class where oid = 'private.account_deletion_alerts'::regclass;
  select 'secret=' || count(*) from pg_proc where pronamespace = 'private'::regnamespace and prosrc like '%${secret}%';
  select 'open=' || count(*) from unnest(array['anon','authenticated','service_role']) r, pg_proc p where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute');
  select 'table=' || count(*) from unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r, 'private.account_deletion_alerts', 'select,insert,update,delete');
  insert into public.account_deletion_jobs (former_user_id, state, review_paths) values (gen_random_uuid(), 'failed', '{someone/private.jpg}'), (gen_random_uuid(), 'failed', '{}');
  insert into public.account_deletion_jobs (former_user_id, state, created_at) values (gen_random_uuid(), 'auth_deleted', now() - interval '2 days');
  select 'sent=' || (private.alert_on_account_deletion_health() is not null);
  select 'to=' || string_agg(distinct url, ',') from net.http_request_queue;
  select 'body=' || convert_from(body, 'utf8') || ' waits=' || timeout_milliseconds from net.http_request_queue;
  select private.request_account_deletion_alert();
  select 'test=' || convert_from(body, 'utf8') from net.http_request_queue order by id desc limit 1;
  rollback;`);
check("the exact script adds one hourly job", r.out.split("\n").filter(l => l.startsWith("job=")).join() === "job=12 * * * * select private.alert_on_account_deletion_health() true", r.err + r.out);
check("it only ever addresses production", /sent=true/.test(r.out) && r.out.includes(`to=${PRODUCTION}\n`) && !/https?:\/\//.test(install.replaceAll(PRODUCTION, "")), r.err + r.out);
check("it sends three counts and nothing else, and waits a minute", r.out.includes('body={"failed": 2, "overdue": 1, "review_required": 1} waits=60000\n'), r.out);
check("with no argument, it asks for the test message", r.out.includes('test={"test": true}'), r.out);
check("no secret in the source; no other role can use it", /secret=0/.test(r.out) && /open=0/.test(r.out) && /table=0/.test(r.out) && /rls=true/.test(r.out), r.out);
check("nothing from that run was kept", sql("select to_regclass('private.account_deletion_alerts') is null") === "t");

const local = toLocal(install);
check("local copy installs, twice over", run(local).ok && run(local).ok && sql("select count(*) from cron.job where jobname = 'account-deletion-alert'") === "1");
check("the three existing jobs are unchanged", others() === before);
sql("select cron.unschedule('account-deletion-alert')");
check("healthy: no request, nothing recorded", sql(`${ALERT} is null`) === "t" && row() === "");
fail();
sql("delete from vault.secrets where name = 'account_deletion_recovery_secret'");
check("a missing secret fails loudly and uses up no attempt", !run(ALERT).ok && row() === "");
setSecret(secret);
// The second starts while the first has asked but not yet committed.
const first = ask(`begin; ${ALERT}; select pg_sleep(3); commit`);
const overlapping = await until(() => sql("select count(*) from pg_stat_activity where wait_event = 'PgSleep'") === "1");
const second = await ask(ALERT);
let id = await first;
check("two runs at once: one request", overlapping && /^\d+$/.test(id) && second === "" && row() === "1 false", JSON.stringify([overlapping, id, second, row()]));
check("the unconfigured function answers 503 and sends nothing", await answered(id) && status(id) === '503 {"error":"alerts_not_configured"}', status(id));
check("not yet an hour later: no second request", sql(ALERT) === "" && row() === "1 false", row());
later("1 hour"); id = sql(ALERT);
check("refused, an hour later: one more", id !== "" && row() === "2 false" && await answered(id), row());
// Each of these must leave it unaccepted. Undone every time, so no attempt is used up.
const accepts = (code, content, created) => {
    const out = run(`begin; update net._http_response set status_code = ${code}, content = '${content}', created = ${created} where id = ${id}; ${ALERT}; select 'accepted=' || accepted from private.account_deletion_alerts; rollback;`, "supabase_admin");
    if (!out.ok) throw new Error(out.err);
    return out.out.includes("accepted=true");
};
check("only the exact success reply, in time, counts", accepts(200, '{"sent":true}', "created") && !accepts(500, '{"sent":true}', "created")
    && !accepts(200, '{"sent":false}', "created") && !accepts(200, '{"sent":true}', "created + interval '10 minutes'") && !accepts(200, '{"sent":true}', "created - interval '10 minutes'"));
later("1 hour");
const waiting = (requestId, first = "") => run(`begin; ${first}; insert into net.http_request_queue (id, method, url, headers, timeout_milliseconds) select ${requestId}, 'POST', 'http://kong:8000/', '{}', 1000 from private.account_deletion_alerts; ${ALERT}; select 'attempts=' || attempts from private.account_deletion_alerts; rollback;`);
r = waiting("request_id"); check("while the last request still waits to be sent: no other, and it fails loudly", !r.ok && /still waiting: pg_net/.test(r.err) && row() === "2 false", r.err + r.out);
r = waiting("request_id", HEALTHY); check("but once healthy again, it neither asks nor fails", r.ok && /attempts=2/.test(r.out), r.err + r.out);
r = waiting("request_id + 1000000"); check("somebody else's waiting request does not hold it up", r.ok && /attempts=3/.test(r.out), r.err + r.out);
id = sql(ALERT);
check("refused twice: a third", id !== "" && row() === "3 false" && await answered(id), row());
later("1 hour");
check("three attempts a day at most", sql(ALERT) === "" && row() === "3 false", row());
sql("update private.account_deletion_alerts set alert_day = alert_day - 1"); id = sql(ALERT);
check("the next day, still unresolved: one more", id !== "" && row() === "3 false, 1 false" && await answered(id), row());
reply(id, 200, '{"sent":true}'); later("1 hour");
check("once accepted: recorded, and nothing more that day", sql(ALERT) === "" && row() === "3 false, 1 true", row());
sql("update private.account_deletion_alerts set accepted = false"); quiet();
check("acceptance is recorded even after the problem is resolved", sql(ALERT) === "" && row() === "3 false, 1 true", row());
id = sql("select private.request_account_deletion_alert()");
check("the test message can be requested while healthy, and uses up no attempt", await answered(id) && status(id).startsWith("503") && row() === "3 false, 1 true");
setSecret("w".repeat(64)); id = sql("select private.request_account_deletion_alert()");
check("a wrong secret is rejected", await answered(id) && status(id).startsWith("401"), status(id)); setSecret(secret);
sql("delete from private.account_deletion_alerts; insert into private.account_deletion_alerts (alert_day) select (now() at time zone 'utc')::date - n from unnest(array[90, 91]) as n"); fail();
sql("select cron.schedule('account-deletion-alert', '2 seconds', 'select private.alert_on_account_deletion_health()')");
check("cron itself sends one, then waits; records over 90 days old are cleared", await until(() => sql("select count(*) >= 3 from cron.job_run_details d join cron.job j using (jobid) where jobname = 'account-deletion-alert' and status = 'succeeded'") === "t") && row() === "1 false, 1 false", row());
check("the secret is in no history or response", sql(`select (select count(*) from cron.job_run_details d where d::text like '%${secret}%') + (select count(*) from net._http_response n where n::text like '%${secret}%')`) === "0");
// Everything it checks is as installed, apart from the address and the interval changed above.
sql("select cron.schedule('account-deletion-alert', '12 * * * *', 'select private.alert_on_account_deletion_health()')");
r = run(verify.replaceAll(BASE, "http://kong:8000/functions/v1/")); check("the verify script finds everything in order", r.ok && r.out.split("\n").length === 6 && r.out.split("\n").every(l => l.endsWith("|t")), r.err + r.out);
const wrong = (change, script = verify.replaceAll(BASE, "http://kong:8000/functions/v1/")) => run(`begin; ${change}; ${script} rollback;`).out.split("\n").filter(l => l.includes("|")).flatMap((l, i) => l.endsWith("|t") ? [] : [i]).join();
const job = (name, change) => `select cron.alter_job(jobid, ${change}) from cron.job where jobname = '${name}'`;
const noticed = [wrong(job("account-deletion-alert", "schedule := '12 3 * * *'")), wrong(job("account-deletion-alert", "active := false")), wrong(job("account-deletion-health", "active := false")), wrong("select 1", verify),
    wrong("grant execute on function private.request_account_deletion_alert(jsonb) to service_role"), wrong("grant execute on function private.alert_on_account_deletion_health() to anon"),
    ...["select", "insert", "update", "delete"].map(privilege => wrong(`grant ${privilege} on private.account_deletion_alerts to authenticated`)), wrong("alter table private.account_deletion_alerts disable row level security")];
check("and each of its six checks notices when it is not", noticed.join(" ") === "0 0 1 2 3 3 4 4 4 4 5", noticed.join(" "));
r = run(rollback); check("rollback removes the alerts only, twice over", r.ok && run(rollback).ok && others() === before && sql("select (select count(*) from cron.job where jobname = 'account-deletion-alert') + (select count(*) from pg_proc where proname in ('alert_on_account_deletion_health', 'request_account_deletion_alert')) + (to_regclass('private.account_deletion_alerts') is not null)::int") === "0", r.err);
quiet(); sql(file("account-deletion-recovery/3_rollback.sql"));
console.log(bad ? `${bad} FAILED` : "ALL PASSED"); process.exitCode = bad ? 1 : 0;
