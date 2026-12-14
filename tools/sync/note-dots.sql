-- Note Dots v5 enrollment. Apply separately from the Account schema.
-- New environments start closed. Only the database operator can change intake.
begin;

create table if not exists public.note_dots_intake (
  singleton boolean primary key default true check (singleton),
  is_open boolean not null default false,
  consent_revision text not null
);
insert into public.note_dots_intake (consent_revision)
values ('note-dots-v5') on conflict (singleton) do nothing;

create table if not exists public.note_dots_enrollments (
  user_id uuid primary key references auth.users on delete cascade,
  sizes jsonb not null,
  version bigint not null check (version between 1 and 9007199254740991),
  consent_revision text not null,
  updated_at timestamptz not null default clock_timestamp()
);

create table if not exists public.note_dots_operations (
  user_id uuid not null references auth.users on delete cascade,
  operation_id uuid not null default gen_random_uuid(),
  request jsonb not null,
  expires_at timestamptz not null,
  result jsonb,
  primary key (user_id, operation_id)
);
create index if not exists note_dots_operations_expiry
  on public.note_dots_operations (expires_at);

alter table public.note_dots_intake enable row level security;
alter table public.note_dots_enrollments enable row level security;
alter table public.note_dots_operations enable row level security;
revoke all on public.note_dots_intake, public.note_dots_enrollments,
  public.note_dots_operations from public, anon, authenticated;

create or replace view public.note_dots_active_enrollments as
select user_id, sizes, version, consent_revision, updated_at
from public.note_dots_enrollments where sizes <> '[]'::jsonb;
revoke all on public.note_dots_active_enrollments from public, anon, authenticated;

create or replace function public.note_dots_normalize(request jsonb)
returns jsonb language plpgsql immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  choice jsonb;
  normalized_sizes jsonb := '[]';
  action text;
  revision text;
  expected numeric;
begin
  if jsonb_typeof(request) is distinct from 'object' then return null; end if;
  if not (request ?& array['action', 'sizes', 'consentRevision', 'expectedVersion'])
     or request - array['action', 'sizes', 'consentRevision', 'expectedVersion'] <> '{}' then
    return null;
  end if;
  action := request->>'action';
  revision := request->>'consentRevision';
  if action is null or action not in ('join', 'edit')
     or jsonb_typeof(request->'consentRevision') is distinct from 'string'
     or revision !~ '^[a-z0-9][a-z0-9-]{0,63}$'
     or jsonb_typeof(request->'sizes') is distinct from 'array' then
    return null;
  end if;
  for choice in select value from jsonb_array_elements(request->'sizes') loop
    if choice not in ('"compact-24"'::jsonb, '"large-72"'::jsonb)
       or normalized_sizes @> jsonb_build_array(choice) then
      return null;
    end if;
    normalized_sizes := normalized_sizes || jsonb_build_array(choice);
  end loop;
  select coalesce(jsonb_agg(value order by value), '[]') into normalized_sizes
  from jsonb_array_elements(normalized_sizes);
  if action = 'edit' or request->'expectedVersion' <> 'null'::jsonb then
    if jsonb_typeof(request->'expectedVersion') is distinct from 'number'
       or request->>'expectedVersion' !~ '^[1-9][0-9]{0,15}$' then
      return null;
    end if;
    expected := (request->>'expectedVersion')::numeric;
    if expected > 9007199254740990 then return null; end if;
  end if;
  if action = 'join' and normalized_sizes = '[]' then return null; end if;
  return jsonb_build_object(
    'action', action, 'sizes', normalized_sizes, 'consentRevision', revision,
    'expectedVersion', expected
  );
end;
$$;

create or replace function public.note_dots_row(owner_id uuid)
returns jsonb language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object('sizes', sizes, 'version', version, 'consentRevision', consent_revision)
  from public.note_dots_enrollments where user_id = owner_id
$$;

create or replace function public.note_dots_enrollment()
returns jsonb language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'kind', 'ready', 'row', public.note_dots_row(auth.uid()),
    'consentRevision', consent_revision, 'open', is_open
  )
  from public.note_dots_intake where singleton and auth.uid() is not null
$$;

create or replace function public.note_dots_issue(request jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  owner_id uuid := auth.uid();
  intended jsonb := public.note_dots_normalize(request);
  intake public.note_dots_intake%rowtype;
  ticket uuid;
begin
  if owner_id is null or intended is null then return '{"kind":"invalid"}'; end if;
  select * into strict intake from public.note_dots_intake where singleton for update;
  if not intake.is_open then return '{"kind":"closed"}'; end if;
  if intended->>'consentRevision' <> intake.consent_revision then
    return jsonb_build_object('kind', 'stale-consent', 'consentRevision', intake.consent_revision);
  end if;
  delete from public.note_dots_operations
  where user_id = owner_id and expires_at <= clock_timestamp();
  if (select count(*) from public.note_dots_operations where user_id = owner_id) >= 32
     or (select count(*) from public.note_dots_operations
         where user_id = owner_id and result is null) >= 8 then
    return '{"kind":"unavailable"}';
  end if;
  insert into public.note_dots_operations (user_id, request, expires_at)
  values (owner_id, intended, clock_timestamp() + interval '15 minutes')
  returning operation_id into ticket;
  return jsonb_build_object('kind', 'issued', 'operationId', ticket);
end;
$$;

create or replace function public.note_dots_apply(operation_id uuid, request jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  owner_id uuid := auth.uid();
  intended jsonb := public.note_dots_normalize(request);
  intake public.note_dots_intake%rowtype;
  operation public.note_dots_operations%rowtype;
  current_row jsonb;
  expected bigint;
  updated_row jsonb;
begin
  if owner_id is null or intended is null then return '{"kind":"invalid"}'; end if;
  select * into strict intake from public.note_dots_intake where singleton for update;
  select * into operation from public.note_dots_operations as operations
  where operations.user_id = owner_id and operations.operation_id = note_dots_apply.operation_id
  for update;
  if not found or operation.expires_at <= clock_timestamp() then return '{"kind":"expired"}'; end if;
  if operation.request is distinct from intended then return '{"kind":"invalid"}'; end if;
  current_row := public.note_dots_row(owner_id);
  if operation.result is not null then
    if current_row = operation.result then
      return jsonb_build_object('kind', 'saved', 'row', current_row);
    end if;
    return jsonb_build_object('kind', 'conflict', 'row', current_row);
  end if;
  if not intake.is_open then return '{"kind":"closed"}'; end if;
  if intended->>'consentRevision' <> intake.consent_revision then
    return jsonb_build_object('kind', 'stale-consent', 'consentRevision', intake.consent_revision);
  end if;

  expected := (intended->>'expectedVersion')::bigint;
  if expected is null then
    if current_row is not null then return jsonb_build_object('kind', 'conflict', 'row', current_row); end if;
    insert into public.note_dots_enrollments (user_id, sizes, version, consent_revision)
    values (owner_id, intended->'sizes', 1, intake.consent_revision);
  else
    if (current_row->>'version')::bigint is distinct from expected
       or (intended->>'action' = 'join' and current_row->'sizes' <> '[]')
       or (intended->>'action' = 'edit' and current_row->'sizes' = '[]') then
      return jsonb_build_object('kind', 'conflict', 'row', current_row);
    end if;
    update public.note_dots_enrollments
    set sizes = intended->'sizes', version = expected + 1,
        consent_revision = intake.consent_revision, updated_at = clock_timestamp()
    where user_id = owner_id;
  end if;

  updated_row := public.note_dots_row(owner_id);
  update public.note_dots_operations as operations set result = updated_row
  where operations.user_id = owner_id and operations.operation_id = note_dots_apply.operation_id;
  return jsonb_build_object('kind', 'saved', 'row', updated_row);
end;
$$;

create or replace function public.note_dots_receipt(operation_id uuid)
returns jsonb language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((
    select case when operation.result = current_enrollment.row
      then jsonb_build_object('kind', 'saved', 'row', current_enrollment.row)
      else jsonb_build_object('kind', 'conflict', 'row', current_enrollment.row)
    end
    from public.note_dots_operations as operation
    cross join lateral (select public.note_dots_row(auth.uid()) as row) as current_enrollment
    where operation.user_id = auth.uid() and operation.operation_id = note_dots_receipt.operation_id
      and operation.expires_at > statement_timestamp() and operation.result is not null
  ), '{"kind":"uncertain"}')
$$;

create or replace function public.note_dots_set_intake(open_intake boolean, revision text)
returns void language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if open_intake is null or revision is null or revision !~ '^[a-z0-9][a-z0-9-]{0,63}$' then
    raise exception 'invalid Note Dots intake settings';
  end if;
  update public.note_dots_intake set is_open = open_intake, consent_revision = revision where singleton;
end;
$$;

create or replace function public.note_dots_purge_operations()
returns void language sql
set search_path = pg_catalog, pg_temp
as $$
  delete from public.note_dots_operations where expires_at <= statement_timestamp()
$$;

revoke execute on function public.note_dots_normalize(jsonb), public.note_dots_row(uuid),
  public.note_dots_set_intake(boolean, text), public.note_dots_purge_operations()
  from public, anon, authenticated;
revoke execute on function public.note_dots_enrollment(), public.note_dots_issue(jsonb),
  public.note_dots_apply(uuid, jsonb), public.note_dots_receipt(uuid) from public, anon;
grant execute on function public.note_dots_enrollment(), public.note_dots_issue(jsonb),
  public.note_dots_apply(uuid, jsonb), public.note_dots_receipt(uuid) to authenticated;

commit;
