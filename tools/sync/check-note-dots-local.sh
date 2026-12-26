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
