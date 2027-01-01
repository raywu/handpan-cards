#!/usr/bin/env bash
# Runner only: replays every service and account scenario of tests/fixtures/short_links_scenarios_v1.json
# (lane T's oracle) against real Postgres, diffs every reply and the final state of every short_link*
# row, prints "ok <id>" / "not ok <id>", and exits non-zero on any diff or when the replayed count differs
# from the fixture's. It never holds an expected value of its own.
#   SHORT_LINKS_SCENARIOS=<path>  replay another fixture (the runner's own known-bads)
#   SHORT_LINKS_SKIP=<id>         skip one scenario (known-bad: the count check must fail)
#   SHORT_LINKS_REPLIES_ONLY=1    compare replies only (known-bad: the unchanged-rows check must fail)
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
scenarios=${SHORT_LINKS_SCENARIOS:-$root/tests/fixtures/short_links_scenarios_v1.json}

container=$(docker run --detach --rm --pull=never --network none \
  --env POSTGRES_HOST_AUTH_METHOD=trust postgres:16.15 \
  postgres -c listen_addresses= -c fsync=off)
trap 'docker stop --time 2 "$container" >/dev/null 2>&1 || true' EXIT

for _ in {1..120}; do
  if docker exec "$container" pg_isready -U postgres >/dev/null 2>&1 &&
     docker exec "$container" bash -c 'test "$(cat /proc/1/comm)" = postgres'; then break; fi
  sleep 0.25
done

psql() { docker exec -i "$container" psql -X -q -U postgres -v ON_ERROR_STOP=1 "$@"; }

body_md5="select md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '') from pg_proc p where p.oid = 'public.push_scales(jsonb)'::regprocedure"

psql -c 'create database tpl' >/dev/null
psql -d tpl <tools/sync/short-links-local-test.sql
git show origin/main:tools/sync/schema.sql | psql -d tpl
echo "push_scales main md5 and acl:   $(psql -d tpl -Atc "$body_md5")"
psql -d tpl <tools/sync/short-links.sql
new_md5=$(psql -d tpl -Atc "$body_md5")
echo "push_scales new md5 and acl:    $new_md5"
psql -c 'create database tplschema' >/dev/null
psql -d tplschema <tools/sync/short-links-local-test.sql
psql -d tplschema <tools/sync/schema.sql
schema_md5=$(psql -d tplschema -Atc "$body_md5")
echo "push_scales schema.sql md5 acl: $schema_md5"
if [[ "${schema_md5%% *}" != "${new_md5%% *}" ]]; then
  echo "FAIL push_scales in short-links.sql differs from tools/sync/schema.sql" >&2
  exit 1
fi

# W4 / SQL-PUSH-REPLY receipt: the reply's deleted_at equals the row's, as text, in the jsonb rendering,
# for a value with a nonzero sub-millisecond part (repeated on a fresh scale until one is drawn).
psql -c 'create database w4 template tpl' >/dev/null
psql -d w4 -c "insert into auth.users values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')"
psql -d w4 -v ON_ERROR_STOP=1 <<'SQL'
set "request.jwt.claims" = '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}';
do $$
declare
  v_sid uuid; v_reply jsonb; v_row text; v_tries int := 0; v_us int; v_kill jsonb;
begin
  loop
    v_tries := v_tries + 1;
    v_sid := gen_random_uuid();
    perform public.push_scales(jsonb_build_array(jsonb_build_object('scale_id', v_sid, 'base_rev', null, 'record', '{"a":1}'::jsonb, 'deleted', false)));
    perform pg_sleep(0.002 * v_tries);
    v_reply := public.push_scales(jsonb_build_array(jsonb_build_object('scale_id', v_sid, 'base_rev', (select rev from public.saved_scales where scale_id = v_sid), 'record', null, 'deleted', true)));
    select (extract(microseconds from deleted_at))::int % 1000, to_jsonb(deleted_at) #>> '{}' into v_us, v_row
      from public.saved_scales where scale_id = v_sid;
    exit when v_us <> 0 or v_tries >= 20;
  end loop;
  raise notice 'W4 sub-millisecond part %, tries %', v_us, v_tries;
  raise notice 'W4 reply deleted_at: %', v_reply -> 0 ->> 'deleted_at';
  raise notice 'W4 row   deleted_at: %', v_row;
  if v_us = 0 then raise exception 'W4: no row with a nonzero sub-millisecond part in 20 draws'; end if;
  if (v_reply -> 0 ->> 'deleted_at') is distinct from v_row then raise exception 'W4: reply differs from the row'; end if;
  if (select deleted_at::text from public.saved_scales where scale_id = v_sid) = v_row then
    raise exception 'W4: the ::text rendering must differ from the jsonb rendering';
  end if;
  v_kill := public.short_link_scale_delete(v_sid, date_trunc('milliseconds', (v_reply -> 0 ->> 'deleted_at')::timestamptz));
  raise notice 'W4 scale_delete with a millisecond-truncated value: %', v_kill;
  if v_kill ->> 'state' <> 'moved' then raise exception 'W4: a millisecond-truncated deleted_at must answer moved'; end if;
  v_kill := public.short_link_scale_delete(v_sid, (v_reply -> 0 ->> 'deleted_at')::timestamptz);
  raise notice 'W4 scale_delete with the reply string: %', v_kill;
  if v_kill ->> 'state' <> 'deleted' then raise exception 'W4: scale_delete did not accept the reply string'; end if;
end
$$;
SQL

export CONTAINER=$container SCENARIOS=$scenarios
exec node --input-type=module - <<'NODE'
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const container = process.env.CONTAINER;
const fx = JSON.parse(readFileSync(process.env.SCENARIOS, "utf8"));
const scenarios = fx.scenarios;
const userOf = fx.users;
const labelOf = (map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k]));
const userLabel = labelOf(userOf), scaleLabel = labelOf(fx.scales);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lit = (v) => (v === null || v === undefined ? "null" : `$q$${typeof v === "string" ? v : JSON.stringify(v)}$q$`);
const CODES = { "42501": "insufficient_privilege", "23514": "check_violation", P0001: "raise_exception" };

function run(db, sql) {
  return new Promise((resolve, reject) => {
    const p = spawn("docker", ["exec", "-i", container, "psql", "-X", "-q", "-At", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]);
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(Object.assign(new Error(err.trim()), { out }))));
    p.stdin.end(sql);
  });
}
const errName = (e) => {
  const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(String(e.message));
  return m ? CODES[m[1]] ?? m[1] : String(e.message).split("\n")[0];
};

const SIGS = {
  short_link_put: ["p_id", "p_payload", "p_secret_hash", "p_ip_key"],
  short_link_delete: ["p_id", "p_secret_hash", "p_ip_key"],
  short_link_resolve: ["p_id"],
  short_link_status: [],
  short_link_scale_put: ["p_scale", "p_payload", "p_proposed", "p_items"],
  short_link_scale_delete: ["p_scale", "p_deleted_at"],
  push_scales: ["rows"],
};
const CASTS = { p_scale: "uuid", p_items: "jsonb", p_deleted_at: "timestamptz", rows: "jsonb" };
const SERVICE = new Set(["short_link_put", "short_link_delete", "short_link_resolve", "short_link_status"]);
const ACCOUNT = new Set(["short_link_scale_put", "short_link_scale_delete", "push_scales"]);
const TABLES = ["short_links", "short_link_config", "short_link_budget", "short_link_scale_kills"];

function stepSql(idx, step, last) {
  const a = step.args ?? {};
  const role = step.as_role ?? (SERVICE.has(step.call) ? "service_role" : ACCOUNT.has(step.call) ? "authenticated" : "postgres");
  const claims = step.as ? JSON.stringify({ sub: userOf[step.as] }) : "";
  const pre = `reset role; select set_config('request.jwt.claims', '${claims}', true); ${role === "postgres" ? "" : `set local role ${role};`}`;
  const reply = (expr) => `select 'REPLY ${idx} ' || (${expr})::text;`;
  let body;
  if (SIGS[step.call]) {
    const list = SIGS[step.call].map((n) => `${lit(a[n])}::${CASTS[n] ?? "text"}`).join(", ");
    body = reply(`public.${step.call}(${list})`);
  } else if (step.call === "secret_hash") body = reply(`jsonb_build_object('hash', encode(sha256(convert_to(${lit(a.secret)}, 'UTF8')), 'hex'))`);
  else if (step.call === "rows_checksum") {
    body = reply(`jsonb_build_object('checksum', md5((select coalesce(string_agg(x, '|' order by x), '') from (${TABLES.map((t) => `select '${t}:' || r::text as x from public.${t} r`).join(" union all ")}) s)))`);
  } else if (step.call === "delete_user") body = `delete from auth.users where id = '${userOf[a.user]}'; ${reply(`jsonb_build_object('state', 'ok')`)}`;
  else if (step.call === "table_select") body = `select count(*) from public.${a.table}; ${reply(`jsonb_build_object('state', 'ok')`)}`;
  else if (step.call === "table_insert") body = `insert into public.${a.table} default values; ${reply(`jsonb_build_object('state', 'ok')`)}`;
  else if (step.call === "short_link_takedown") body = `select public.short_link_takedown(${lit(a.id)}); ${reply(`jsonb_build_object('state', 'ok')`)}`;
  else throw new Error(`unknown call ${step.call}`);
  return `${pre} ${body}${step.hold_s && last ? ` select pg_sleep(${step.hold_s});` : ""}`;
}

function subst(v, vars) {
  if (typeof v === "string" && v.startsWith("$ref:")) return vars[v.slice(5)];
  if (Array.isArray(v)) return v.map((x) => subst(x, vars));
  if (v && typeof v === "object") {
    if (Object.keys(v).length === 1 && "$pad" in v) return "x".repeat(v.$pad);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, subst(x, vars)]));
  }
  return v;
}
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?\+00:00$/;
function match(want, have, vars, ctx) {
  if (typeof want === "string" && want.startsWith("$")) {
    if (want === "$any") return true;
    if (want === "$today") return have === ctx.today;
    if (want === "$id16") return typeof have === "string" && /^[0-9a-hjkmnp-tv-z]{16}$/.test(have);
    if (want.startsWith("$ts:")) { if (typeof have === "string" && ISO.test(have)) { vars[want.slice(4)] = have; return true; } return false; }
    if (want.startsWith("$save:")) { vars[want.slice(6)] = have; return true; }
    if (want.startsWith("$ref:")) return have === vars[want.slice(5)];
  }
  if (Array.isArray(want)) return Array.isArray(have) && want.length === have.length && want.every((w, i) => match(w, have[i], vars, ctx));
  if (want && typeof want === "object") {
    if (!have || typeof have !== "object" || Array.isArray(have)) return false;
    const a = Object.keys(want).sort(), b = Object.keys(have).sort();
    return JSON.stringify(a) === JSON.stringify(b) && a.every((k) => match(want[k], have[k], vars, ctx));
  }
  return want === have;
}

async function runUnit(db, unit, vars, ctx, record) {
  const sql = `begin; ${unit.map(([i, s], k) => stepSql(i, s, k === unit.length - 1)).join(" ")} commit;`;
  let out = "";
  try {
    out = await run(db, sql);
  } catch (e) {
    const done = (e.out ?? "").split("\n").map((l) => /^REPLY (\d+) (.*)$/.exec(l)).filter(Boolean);
    done.forEach((m) => record(Number(m[1]), JSON.parse(m[2])));
    const failed = unit.find(([i]) => !done.some((m) => Number(m[1]) === i));
    if (failed) record(failed[0], { error: errName(e) });
    return;
  }
  for (const l of out.split("\n").filter((x) => x.startsWith("REPLY "))) {
    const m = /^REPLY (\d+) (.*)$/.exec(l);
    record(Number(m[1]), JSON.parse(m[2]));
  }
}

function unitsOf(steps) {
  const bySession = new Map();
  steps.forEach((s, i) => {
    const k = s.session ?? "s1";
    if (!bySession.has(k)) bySession.set(k, []);
    const units = bySession.get(k);
    const last = units[units.length - 1];
    if (s.txn && last && last[last.length - 1][1].txn === s.txn) last.push([i, s]);
    else units.push([[i, s]]);
  });
  return [...bySession.values()];
}

async function replay(db, steps, vars, ctx, problems, base) {
  await Promise.all(unitsOf(steps).map(async (units) => {
    for (const unit of units) {
      const delay = unit[0][1].sleep_before_ms;
      if (delay) await sleep(delay);
      const live = unit.map(([i, s]) => [i, { ...s, args: subst(s.args, vars) }]);
      await runUnit(db, live, vars, ctx, (i, reply) => {
        const want = steps[i].expect;
        if (want !== undefined && !match(want, reply, vars, ctx)) problems.push(`step ${base + i} ${steps[i].call}: got ${JSON.stringify(reply).slice(0, 240)} want ${JSON.stringify(want).slice(0, 240)}`);
      });
    }
  }));
}

const dayLabel = (d, today) => { const n = Math.round((Date.parse(today) - Date.parse(d)) / 86400000); return n === 0 ? "today" : n === 1 ? "yesterday" : `today-${n}`; };
const dayDate = (label, today) => { const n = label === "today" ? 0 : label === "yesterday" ? 1 : Number(label.split("-")[1]); return new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10); };

async function finalState(db, ctx) {
  const q = async (sql) => JSON.parse(await run(db, `select coalesce(jsonb_agg(t), '[]') from (${sql}) t`));
  const lab = (map, v) => (v === null ? null : map[v] ?? v);
  return {
    short_links: (await q(`select id, deleted_at is null as live, payload, owner_id, scale_id, secret_hash from public.short_links order by id`)).map((r) => ({ id: r.id, state: r.live ? "live" : "tombstone", payload: r.payload, owner: lab(userLabel, r.owner_id), scale: lab(scaleLabel, r.scale_id), secret_hash: r.secret_hash })),
    short_link_scale_kills: (await q(`select owner_id, scale_id, to_jsonb(saved_deleted_at) #>> '{}' as saved_deleted_at from public.short_link_scale_kills`))
      .map((r) => ({ owner: lab(userLabel, r.owner_id), scale: lab(scaleLabel, r.scale_id), saved_deleted_at: r.saved_deleted_at }))
      .sort((a, b) => (a.owner + a.scale < b.owner + b.scale ? -1 : 1)),
    short_link_budget: (await q(`select day::text as day, key, kind, n from public.short_link_budget`))
      .map((r) => ({ day: dayLabel(r.day, ctx.today), key: r.key, kind: r.kind, n: r.n }))
      .sort((a, b) => ((a.day + "|" + a.key + "|" + a.kind) < (b.day + "|" + b.key + "|" + b.kind) ? -1 : 1)),
    short_link_config: (await q(`select issue_open, daily_cap, cap_hit_on::text as cap_hit_on from public.short_link_config`)),
  };
}

let replayed = 0, failed = 0, n = 0;
const skip = process.env.SHORT_LINKS_SKIP;
for (const sc of scenarios) {
  if (skip && sc.id === skip) continue;
  n += 1;
  const db = `scn${n}`;
  await run("postgres", `create database ${db} template tpl`);
  const problems = [];
  const vars = {};
  try {
    const today = await run(db, "select current_date::text");
    const ctx = { today };
    await run(db, `insert into auth.users (id) values ${Object.values(userOf).map((u) => `('${u}')`).join(", ")}`);
    const su = sc.setup ?? {};
    if (su.config) {
      const c = su.config;
      await run(db, `update public.short_link_config set issue_open = coalesce(${lit(c.issue_open)}::boolean, issue_open), daily_cap = coalesce(${lit(c.daily_cap)}::integer, daily_cap), cap_hit_on = ${lit(c.cap_hit_on)}::date`);
    }
    for (const r of su.short_links ?? []) {
      const at = (s) => (s === undefined ? "null" : `now() + make_interval(secs => ${Number(s)})`);
      await run(db, `insert into public.short_links (id, payload, secret_hash, owner_id, scale_id, attached_at, created_at, deleted_at) values (${lit(r.id)}, ${r.state === "tombstone" ? "null" : lit(r.payload)}, ${lit(r.secret_hash)}, ${r.owner ? `'${userOf[r.owner]}'` : "null"}, ${r.scale ? `'${fx.scales[r.scale]}'` : "null"}, ${r.owner ? (r.attached_s === undefined ? "now()" : at(r.attached_s)) : "null"}, ${r.created_s === undefined ? "now()" : at(r.created_s)}, ${r.state === "tombstone" ? "now()" : "null"})`);
    }
    for (const r of su.budget ?? []) {
      await run(db, `insert into public.short_link_budget values (${lit(dayDate(r.day, today))}::date, ${lit(r.key)}, ${lit(r.kind)}, ${Number(r.n)})`);
    }
    for (const r of su.saved_bulk ?? []) {
      await run(db, `insert into public.sync_users (user_id, last_rev) values ('${userOf[r.user]}', ${r.live}) on conflict (user_id) do update set last_rev = excluded.last_rev; insert into public.saved_scales (user_id, scale_id, rev, record, deleted) select '${userOf[r.user]}', gen_random_uuid(), g, '{"n":1}', false from generate_series(1, ${r.live}) g`);
    }
    for (const r of su.history_bulk ?? []) {
      await run(db, `insert into public.scale_history (user_id, scale_id, record) select '${userOf[r.user]}', gen_random_uuid(), '{"n":1}' from generate_series(1, ${r.n})`);
    }
    for (const [i, s] of (su.steps ?? []).entries()) await replay(db, [s], vars, ctx, problems, -1 - i);
    await replay(db, sc.steps ?? [], vars, ctx, problems, 0);
    if (!process.env.SHORT_LINKS_REPLIES_ONLY) {
      const have = await finalState(db, ctx);
      for (const t of TABLES) {
        if (sc.final?.[t] === undefined) continue;
        if (!match(sc.final[t], have[t], vars, ctx)) problems.push(`${t}: got ${JSON.stringify(have[t]).slice(0, 400)} want ${JSON.stringify(sc.final[t]).slice(0, 400)}`);
      }
    }
  } catch (e) {
    problems.push(`error: ${String(e.message).split("\n")[0]}`);
  }
  replayed += 1;
  if (problems.length) { failed += 1; console.log(`not ok ${sc.id}: ${problems[0]}`); } else console.log(`ok ${sc.id}`);
  await run("postgres", `drop database ${db} with (force)`);
}

const want = scenarios.length;
console.log(`replayed ${replayed} of ${want} scenarios (fixture says ${fx.scenario_count}), ${failed} failed`);
if (failed > 0 || replayed !== want || replayed !== fx.scenario_count) {
  if (replayed !== want) console.log(`not ok count: replayed ${replayed}, fixture holds ${want}`);
  process.exit(1);
}
NODE
