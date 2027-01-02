#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

container=$(docker run --detach --rm --pull=never --network none \
  --env POSTGRES_HOST_AUTH_METHOD=trust postgres:16.15 \
  postgres -c listen_addresses=)
trap 'docker stop --time 2 "$container" >/dev/null 2>&1 || true' EXIT

psql() {
  docker exec -i "$container" psql -X -U postgres -v ON_ERROR_STOP=1 "$@"
}

for attempt in {1..60}; do
  if docker exec "$container" pg_isready -U postgres >/dev/null 2>&1 &&
     docker exec "$container" bash -c 'test "$(cat /proc/1/comm)" = postgres'; then
    break
  fi
  sleep 0.25
done

psql -c 'create role anon; create role authenticated;'
setup_account() {
  psql "$@" <<'SQL'
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon;
SQL
  psql "$@" < tools/sync/schema.sql
}

setup_account
if [[ -f tools/sync/note-dots.sql ]]; then
  psql < tools/sync/note-dots.sql
fi
psql < tools/sync/note-dots-local-test.sql

wait_for_barrier() {
  local session_name=$1
  for attempt in {1..100}; do
    if [[ $(psql -Atc "select count(*) from pg_stat_activity where application_name = '$session_name' and wait_event = 'PgSleep'") == 1 ]]; then
      return
    fi
    sleep 0.02
  done
  echo "PostgreSQL test barrier unavailable: $session_name" >&2
  exit 1
}

owner=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb
request='{"action":"join","sizes":["compact-24"],"consentRevision":"note-dots-v6","expectedVersion":null}'
ticket=$(psql -qAt <<SQL
set role authenticated;
set "request.jwt.claim.sub" = '$owner';
select public.note_dots_issue('$request')->>'operationId';
SQL
)
[[ "$ticket" =~ ^[0-9a-f-]{36}$ ]]

psql 'application_name=note-dots-close-first' <<'SQL' &
begin;
select public.note_dots_set_intake(false, 'note-dots-v6');
select pg_sleep(3);
commit;
SQL
closing=$!
wait_for_barrier note-dots-close-first
kind=$(psql -qAt <<SQL
set role authenticated;
set "request.jwt.claim.sub" = '$owner';
select public.note_dots_apply('$ticket', '$request')->>'kind';
SQL
)
wait "$closing"
if [[ "$kind" != closed ]]; then
  echo "FAIL closure acquired first: expected closed, got $kind" >&2
  exit 1
fi
echo "PASS closure acquired first refuses the concurrent write"

psql -qAtc "select public.note_dots_set_intake(true, 'note-dots-v6')"
psql 'application_name=note-dots-write-first' <<SQL &
begin;
set role authenticated;
set "request.jwt.claim.sub" = '$owner';
select public.note_dots_apply('$ticket', '$request');
select pg_sleep(3);
commit;
SQL
writing=$!
wait_for_barrier note-dots-write-first
psql -qAtc "select public.note_dots_set_intake(false, 'note-dots-v6')"
wait "$writing"
state=$(psql -qAt <<SQL
set role authenticated;
set "request.jwt.claim.sub" = '$owner';
select public.note_dots_enrollment()->>'open',
       public.note_dots_receipt('$ticket')->>'kind';
SQL
)
if [[ "$state" != 'false|saved' ]]; then
  echo "FAIL write acquired first: expected false|saved, got $state" >&2
  exit 1
fi
echo "PASS write acquired first remains recorded after closure"

psql -qAtc "select public.note_dots_set_intake(true, 'note-dots-v6')"
cutover_owner=ffffffff-ffff-4fff-8fff-ffffffffffff
psql -qAtc "insert into auth.users values ('$cutover_owner')"
cutover_ticket=$(psql -qAt <<SQL
set role authenticated;
set "request.jwt.claim.sub" = '$cutover_owner';
select public.note_dots_issue('$request')->>'operationId';
SQL
)
[[ "$cutover_ticket" =~ ^[0-9a-f-]{36}$ ]]
psql 'application_name=note-dots-country-cutover-first' <<'SQL' &
begin;
select public.note_dots_set_country_required(true);
select pg_sleep(3);
commit;
SQL
cutting_over=$!
wait_for_barrier note-dots-country-cutover-first
state=$(psql -qAt <<SQL
set role authenticated;
set "request.jwt.claim.sub" = '$cutover_owner';
select public.note_dots_apply('$cutover_ticket', '$request')->>'kind';
select public.note_dots_enrollment()->'row';
SQL
)
wait "$cutting_over"
if [[ "$state" != $'invalid-country\nnull' ]]; then
  echo "FAIL cutover acquired first: expected invalid-country and null row, got $state" >&2
  exit 1
fi
echo "PASS country cutover acquired first refuses the concurrent legacy write"

psql -qAtc "select public.note_dots_set_country_required(false)"
psql 'application_name=note-dots-country-write-first' <<SQL &
begin;
set role authenticated;
set "request.jwt.claim.sub" = '$cutover_owner';
select public.note_dots_apply('$cutover_ticket', '$request');
select pg_sleep(3);
commit;
SQL
writing=$!
wait_for_barrier note-dots-country-write-first
psql -qAtc "select public.note_dots_set_country_required(true)"
wait "$writing"
state=$(psql -qAt <<SQL
set role authenticated;
set "request.jwt.claim.sub" = '$cutover_owner';
select public.note_dots_enrollment_country()->>'countryRequired',
       public.note_dots_receipt('$cutover_ticket')->>'kind';
SQL
)
if [[ "$state" != 'true|saved' ]]; then
  echo "FAIL write acquired first: expected true|saved, got $state" >&2
  exit 1
fi
echo "PASS legacy write acquired first remains receiptable after country cutover"

# Supply a separately verified incumbent SQL file to rehearse a real upgrade.
if [[ -n ${NOTE_DOTS_INCUMBENT_SQL:-} ]]; then
  psql -c 'create database note_dots_upgrade'
  setup_account -d note_dots_upgrade
  psql -d note_dots_upgrade < "$NOTE_DOTS_INCUMBENT_SQL"
  psql -d note_dots_upgrade -v upgrade_seed=1 < tools/sync/note-dots-local-test.sql
  psql -d note_dots_upgrade < tools/sync/note-dots.sql
  psql -d note_dots_upgrade < tools/sync/note-dots.sql
  psql -d note_dots_upgrade -v upgrade_verify=1 < tools/sync/note-dots-local-test.sql
fi

# Test both clean and populated installs of the additive migration.
for db in clean populated; do
  psql -c "create database $db"
  setup_account -d "$db"
  psql -d "$db" -c "alter table auth.users add email text, add email_confirmed_at timestamptz"
  psql -d "$db" < tools/sync/note-dots.sql
  if [[ $db = populated ]]; then
    psql -d "$db" <<'SQL'
set "request.jwt.claim.sub" to '11111111-1111-4111-8111-111111111111';
insert into auth.users values (auth.uid(),'one@example.invalid',now()),
 ('22222222-2222-4222-8222-222222222222','two@example.invalid',now());
select public.note_dots_set_intake(true,'note-dots-v5');
\set old '{"action":"join","sizes":["large-72"],"consentRevision":"note-dots-v5","expectedVersion":null}'
select public.note_dots_issue(:'old')->>'operationId' as ticket \gset
select public.note_dots_apply(:'ticket', :'old');
set "request.jwt.claim.sub" to '22222222-2222-4222-8222-222222222222';
insert into public.note_dots_enrollments(user_id,sizes,version,consent_revision)
values(auth.uid(),'[]',2,'note-dots-v5');
select public.note_dots_issue(jsonb_set(:'old','{expectedVersion}','2'));
SQL
  fi
  for pass in 1 2; do
    if [[ -f tools/sync/note-dots-v6.sql ]]; then
      psql -d "$db" < tools/sync/note-dots-v6.sql
    fi
    psql -d "$db" -c "do \$\$ begin assert (select not is_open and consent_revision='note-dots-v6' from public.note_dots_intake), 'v6 closed cutover'; end \$\$"
  done
done
fixture=$(python3 -c "import json; print(json.dumps(json.load(open('tests/fixtures/note-dots-opt-in.json'))['requests']))")
psql -d populated -v requests="$fixture" < tools/sync/note-dots-v6-test.sql

owner=44444444-4444-4444-8444-444444444444
request=$(python3 -c "import json; print(json.dumps(json.load(open('tests/fixtures/note-dots-opt-in.json'))['requests']['join']))")
psql -d clean <<SQL
insert into auth.users values ('$owner','race@example.invalid',now());
insert into dots_private.trial values ('$owner');
update dots_private.settings set trial_enabled=true, worker_enabled=true;
create function public.hold_outbox() returns trigger language plpgsql as \$\$
begin
  perform pg_sleep(5);
  return new;
end \$\$;
create trigger hold before insert on dots_private.events
  for each row execute function public.hold_outbox();
SQL
issue_v6() {
  psql -d clean -qAt <<SQL
set role authenticated;
set "request.jwt.claim.sub" = '$owner';
select public.note_dots_issue_country('$request')->>'operationId';
SQL
}
first=$(issue_v6)
second=$(issue_v6)
psql 'dbname=clean application_name=first-join' <<SQL &
begin;
set role authenticated;
set "request.jwt.claim.sub" = '$owner';
select public.note_dots_apply_country('$first','$request');
commit;
SQL
writing=$!
wait_for_barrier first-join
psql 'dbname=clean application_name=second-join' <<SQL &
set role authenticated;
set "request.jwt.claim.sub" = '$owner';
do \$\$
begin
  assert public.note_dots_apply_country('$second','$request')->>'kind' = 'conflict';
end \$\$;
SQL
competing=$!
# Require proof of actual lock contention before the winning insert.
blocked=0
for attempt in {1..50}; do
  blocked=$(psql -Atc "select count(*) from pg_stat_activity a join pg_stat_activity b
    on b.pid=any(pg_blocking_pids(a.pid)) where a.application_name='second-join'
    and b.application_name='first-join' and b.wait_event='PgSleep'")
  [[ $blocked = 1 ]] && break
  sleep 0.02
done
wait "$writing"
wait "$competing"
[[ $blocked = 1 ]] || { echo 'FAIL contender never blocked before outbox insert'; exit 1; }
echo 'PASS observed blocked contender before outbox insert'
psql -d clean < tools/sync/note-dots-v6.sql
psql -d clean -c 'do $$ begin assert (select count(*)=1 from dots_private.events); end $$'
psql 'dbname=clean application_name=first-claim' <<'SQL' &
begin;
set role note_dots_worker;
do $$ begin assert public.note_dots_mail_claim() is not null; end $$;
select pg_sleep(3);
commit;
SQL
writing=$!
wait_for_barrier first-claim
[[ $(psql -d clean -qAtc 'select public.note_dots_mail_claim() is null') = t ]]
wait "$writing"
echo 'PASS competing joins and claims each have one winner across reapplication'
