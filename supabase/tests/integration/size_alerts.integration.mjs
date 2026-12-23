// Tests supabase/schedules/size-alerts on a DISPOSABLE local stack with every
// migration applied and ACCOUNT_DELETION_RECOVERY_SECRET in
// supabase/functions/.env. Everything runs inside transactions that are rolled
// back, so no request is ever sent.
//
//   node supabase/tests/integration/size_alerts.integration.mjs \
//        <project dir> <database container>
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [, db] = process.argv.slice(2);
const file = name => readFileSync(new URL(`../../schedules/${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const run = (query) => {
    const r = spawnSync("docker", ["exec", "-i", db, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: query });
    return { ok: r.status === 0, out: r.stdout.toString().trim(), err: r.stderr.toString() };
};
let bad = 0;
const check = (name, ok, detail = "") => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: " + detail}`); };
const open = script => script.replace(/^(begin|commit);$/gm, "");
const install = open(file("size-alerts/1_install.sql")), verify = file("size-alerts/2_verify.sql"), rollback = open(file("size-alerts/3_rollback.sql"));

let r = run(`begin; drop function if exists private.request_account_deletion_alert(jsonb); ${install} rollback;`);
check("refuses until the account deletion alerts are installed", !r.ok && r.err.includes("account-deletion-alerts first"), r.err);

r = run(`begin;
  create extension if not exists pg_cron; create extension if not exists pg_net; create schema if not exists private;
  create or replace function private.request_account_deletion_alert(p_body jsonb default '{"test": true}') returns bigint
    language plpgsql as $f$ begin raise notice 'asked'; perform set_config('size.asked', p_body::text, true); return 7; end $f$;
  do $j$ begin perform cron.unschedule(jobid) from cron.job; end $j$;
  select cron.schedule('other', '1 1 * * *', 'select 1');
  ${install} ${install}
  ${verify}
  select 'quiet=' || (private.alert_on_size() is null);
  select 'sizes=' || (database_mb between 1 and 399) || ' ' || storage_mb || ' ' || needs_attention from private.size_health();
  insert into storage.buckets (id, name) values ('size-test', 'size-test');
  -- Up to 799 MB, whatever other tests left behind.
  insert into storage.objects (bucket_id, name, metadata)
    select 'size-test', 'a', jsonb_build_object('size', 799000000 - coalesce(sum((metadata ->> 'size')::numeric), 0)) from storage.objects;
  insert into storage.objects (bucket_id, name, metadata) values ('size-test', 'b', null);
  select 'below=' || (private.alert_on_size() is null);
  insert into storage.objects (bucket_id, name, metadata) values ('size-test', 'c', '{"size": 1000000}');
  select 'asked=' || private.alert_on_size();
  select 'body=' || (current_setting('size.asked')::jsonb - 'database_mb')::text || ' ' || jsonb_typeof(current_setting('size.asked')::jsonb -> 'database_mb');
  ${rollback} ${rollback}
  select 'left=' || string_agg(jobname, ',') || ' ' || (to_regprocedure('private.alert_on_size()') is null) || (to_regprocedure('private.size_health()') is null) from cron.job;
  rollback;`);
check("installs, twice over, and the verify script finds everything in order", r.ok && (r.out.match(/\|t$/gm) ?? []).length === 2 && !/\|f$/m.test(r.out), r.err + r.out);
check("with room left, it asks for nothing", /^quiet=true$/m.test(r.out) && /^sizes=true \d+ false$/m.test(r.out) && /^below=true$/m.test(r.out), r.err + r.out);
check("at 800 MB of files it asks, with two numbers and nothing else", /^asked=7$/m.test(r.out) && /^body=\{"storage_mb": 800\} number$/m.test(r.out), r.err + r.out);
check("the rollback removes it, twice over, and leaves the other jobs", /^left=other truetrue$/m.test(r.out), r.err + r.out);

console.log(bad ? `${bad} FAILED` : "ALL PASSED");
process.exitCode = bad ? 1 : 0;
