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

psql <<'SQL'
create role anon;
create role authenticated;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon;
SQL
psql < tools/sync/schema.sql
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
