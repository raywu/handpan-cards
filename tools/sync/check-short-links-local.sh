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
const fixture = JSON.parse(readFileSync(process.env.SCENARIOS, "utf8"));
const scenarios = fixture.scenarios ?? fixture;
const USERS = { U: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", V: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", W: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (v) => (v === null || v === undefined ? "null" : `$q$${typeof v === "string" ? v : JSON.stringify(v)}$q$`);

function run(db, sql) {
  return new Promise((resolve, reject) => {
    const p = spawn("docker", ["exec", "-i", container, "psql", "-X", "-q", "-At", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1"]);
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err.trim() || `psql exit ${code}`))));
    p.stdin.end(sql);
  });
}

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

function callSql(step) {
  const names = SIGS[step.call];
  if (!names) throw new Error(`unknown call ${step.call}`);
  const args = Array.isArray(step.args) ? step.args : names.map((n) => (step.args ?? {})[n]);
  const list = names.map((n, i) => `${q(args[i])}::${CASTS[n] ?? "text"}`).join(", ");
  const role = step.role ?? (SERVICE.has(step.call) ? "service_role" : "authenticated");
  const who = SERVICE.has(step.call) && !step.as && !step.user
    ? `set local role ${role};`
    : `set local role ${role}; select set_config('request.jwt.claims', json_build_object('sub','${USERS[step.as ?? step.user ?? "U"]}')::text, true);`;
  const pause = step.hold_ms ? `select pg_sleep(${step.hold_ms / 1000});` : "";
  return `begin; ${who} select 'REPLY ' || (public.${step.call}(${list}))::text; ${pause} commit;`;
}

async function replaySteps(db, steps) {
  const bySession = new Map();
  steps.forEach((s, i) => {
    const k = s.session ?? "s1";
    if (!bySession.has(k)) bySession.set(k, []);
    bySession.get(k).push([i, s]);
  });
  const replies = new Array(steps.length);
  await Promise.all([...bySession.values()].map(async (list) => {
    for (const [i, s] of list) {
      if (s.sleep_before_ms) await sleep(s.sleep_before_ms);
      try {
        const out = await run(db, callSql(s));
        const line = out.split("\n").find((l) => l.startsWith("REPLY "));
        replies[i] = { ok: true, value: JSON.parse(line.slice(6)) };
      } catch (e) {
        replies[i] = { ok: false, error: String(e.message).split("\n")[0] };
      }
    }
  }));
  return replies;
}

const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

async function rowsOf(db) {
  const rows = await run(db, `select coalesce(jsonb_agg(jsonb_build_object('id', id, 'payload', payload, 'owner_id', owner_id, 'scale_id', scale_id, 'secret_hash', secret_hash, 'deleted', deleted_at is not null) order by id), '[]') from public.short_links`);
  return JSON.parse(rows);
}

let replayed = 0, failed = 0, n = 0;
const skip = process.env.SHORT_LINKS_SKIP;
for (const sc of scenarios) {
  if (skip && sc.id === skip) continue;
  n += 1;
  const db = `scn${n}`;
  await run("postgres", `create database ${db} template tpl`);
  let problem = null;
  try {
    const setup = sc.setup ?? {};
    if (setup.config) {
      const c = setup.config;
      await run(db, `update public.short_link_config set issue_open = coalesce(${q(c.issue_open)}::boolean, issue_open), daily_cap = coalesce(${q(c.daily_cap)}::integer, daily_cap), cap_hit_on = ${q(c.cap_hit_on)}::date`);
    }
    for (const r of setup.short_links ?? []) {
      await run(db, `insert into public.short_links (id, payload, secret_hash, owner_id, scale_id, attached_at, created_at, deleted_at) values (${q(r.id)}, ${q(r.payload)}, ${q(r.secret_hash)}, ${q(r.owner_id)}::uuid, ${q(r.scale_id)}::uuid, ${q(r.attached_at)}::timestamptz, coalesce(${q(r.created_at)}::timestamptz, now()), ${q(r.deleted_at)}::timestamptz)`);
    }
    for (const r of setup.short_link_budget ?? []) {
      await run(db, `insert into public.short_link_budget values (${q(r.day)}::date, ${q(r.key)}, ${q(r.kind)}, ${Number(r.n)})`);
    }
    for (const s of setup.steps ?? []) await replaySteps(db, [s]);
    const steps = sc.steps ?? [];
    const got = await replaySteps(db, steps);
    steps.forEach((s, i) => {
      const want = s.expect ?? s.reply;
      if (want === undefined) return;
      const have = got[i].ok ? got[i].value : { error: got[i].error };
      const refused = want && typeof want.error === "string" && typeof have.error === "string" && have.error.includes(want.error);
      if (!refused && !same(have, want)) problem ??= `step ${i} ${s.call}: got ${JSON.stringify(have)} want ${JSON.stringify(want)}`;
    });
    const wantRows = sc.final?.short_links ?? sc.expect_final?.short_links;
    if (wantRows && !process.env.SHORT_LINKS_REPLIES_ONLY) {
      const norm = (r) => ({ id: r.id, payload: r.payload ?? null, owner_id: r.owner_id ?? null, scale_id: r.scale_id ?? null, secret_hash: r.secret_hash ?? null, deleted: r.deleted ?? r.tombstone ?? false });
      const a = (await rowsOf(db)).map(norm);
      const b = [...wantRows].map(norm).sort((x, y) => (x.id < y.id ? -1 : 1));
      if (!same(a, b)) problem ??= `rows: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`;
    }
  } catch (e) {
    problem = `error: ${String(e.message).split("\n")[0]}`;
  }
  replayed += 1;
  if (problem) { failed += 1; console.log(`not ok ${sc.id}: ${problem}`); } else console.log(`ok ${sc.id}`);
  await run("postgres", `drop database ${db} with (force)`);
}

const want = scenarios.length;
console.log(`replayed ${replayed} of ${want} scenarios, ${failed} failed`);
if (failed > 0 || replayed !== want) {
  if (replayed !== want) console.log(`not ok count: replayed ${replayed}, fixture holds ${want}`);
  process.exit(1);
}
NODE
