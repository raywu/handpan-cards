-- Note Dots enrollment for v5 and country-aware clients. Apply separately from the Account schema.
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

-- ISO 3166-1 alpha-2 assigned codes, frozen from pycountry 24.6.1.
create or replace function public.note_dots_country_assigned(code text)
returns boolean language sql immutable strict
set search_path = pg_catalog, pg_temp
as $$
  select code collate "C" = any (array[
    'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT',
    'AU', 'AW', 'AX', 'AZ', 'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI',
    'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY',
    'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN',
    'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM',
    'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK',
    'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL',
    'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM',
    'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR',
    'IS', 'IT', 'JE', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN',
    'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS',
    'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK',
    'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW',
    'MX', 'MY', 'MZ', 'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP',
    'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM',
    'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW',
    'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM',
    'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF',
    'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW',
    'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI',
    'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW'
  ])
$$;

create or replace function public.note_dots_country_revision()
returns text language sql immutable
set search_path = pg_catalog, pg_temp
as $$ select 'note-dots-country-v1'::text $$;

alter table public.note_dots_intake
  add column if not exists country_required boolean not null default false;
alter table public.note_dots_enrollments
  add column if not exists country_code text,
  add column if not exists country_disclosure_revision text;
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.note_dots_enrollments'::regclass
      and conname = 'note_dots_country_fields'
  ) then
    alter table public.note_dots_enrollments add constraint note_dots_country_fields check (
      (country_code is null and country_disclosure_revision is null)
      or (country_code is not null and public.note_dots_country_assigned(country_code)
          and country_disclosure_revision is not null and sizes <> '[]'::jsonb)
    );
  end if;
end;
$$;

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

create or replace function public.note_dots_normalize_operation(request jsonb, country_aware boolean)
returns jsonb language plpgsql immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  base jsonb;
begin
  if not country_aware then return public.note_dots_normalize(request); end if;
  if jsonb_typeof(request) is distinct from 'object'
     or not (request ?& array['countryCode', 'countryDisclosureRevision']) then
    return null;
  end if;
  base := public.note_dots_normalize(request - array['countryCode', 'countryDisclosureRevision']);
  if base is null then return null; end if;
  return base || jsonb_build_object(
    'countryCode', request->'countryCode', 'countryDisclosureRevision', request->'countryDisclosureRevision'
  );
end;
$$;

create or replace function public.note_dots_canonical_row(owner_id uuid)
returns jsonb language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'sizes', sizes, 'version', version, 'consentRevision', consent_revision,
    'countryCode', country_code, 'countryDisclosureRevision', country_disclosure_revision
  )
  from public.note_dots_enrollments where user_id = owner_id
$$;

create or replace function public.note_dots_country_row_envelope(snapshot jsonb, country_aware boolean)
returns jsonb language sql immutable strict
set search_path = pg_catalog, pg_temp
as $$
  select case when country_aware then snapshot
    else snapshot - array['countryCode', 'countryDisclosureRevision'] end
$$;

create or replace function public.note_dots_row(owner_id uuid)
returns jsonb language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select public.note_dots_country_row_envelope(public.note_dots_canonical_row(owner_id), false)
$$;

create or replace function public.note_dots_read_enrollment(country_aware boolean)
returns jsonb language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'kind', 'ready',
    'row', public.note_dots_country_row_envelope(public.note_dots_canonical_row(auth.uid()), country_aware),
    'consentRevision', consent_revision, 'open', is_open
  ) || case when country_aware then jsonb_build_object(
    'countryDisclosureRevision', public.note_dots_country_revision(), 'countryRequired', country_required
  ) else '{}'::jsonb end
  from public.note_dots_intake where singleton and auth.uid() is not null
$$;

create or replace function public.note_dots_operation_refusal(
  intended jsonb, country_aware boolean, intake public.note_dots_intake, current_row jsonb
)
returns jsonb language plpgsql stable
set search_path = pg_catalog, pg_temp
as $$
declare
  disclosure text := public.note_dots_country_revision();
begin
  if not intake.is_open then return '{"kind":"closed"}'; end if;
  if intended->>'consentRevision' <> intake.consent_revision then
    return jsonb_build_object('kind', 'stale-consent', 'consentRevision', intake.consent_revision);
  end if;
  if intended->'sizes' = '[]' then
    if country_aware and intended->'countryCode' <> 'null' then
      return '{"kind":"invalid-country"}';
    end if;
    if country_aware and intended->'countryDisclosureRevision' <> 'null' then
      return '{"kind":"invalid"}';
    end if;
  elsif country_aware then
    if jsonb_typeof(intended->'countryCode') is distinct from 'string'
       or not public.note_dots_country_assigned(intended->>'countryCode') then
      return '{"kind":"invalid-country"}';
    end if;
    if intended->'countryDisclosureRevision' is distinct from to_jsonb(disclosure) then
      return jsonb_build_object(
        'kind', 'stale-country-disclosure', 'countryDisclosureRevision', disclosure
      );
    end if;
  elsif intake.country_required and (
    intended->>'action' <> 'edit'
    or public.note_dots_country_assigned(current_row->>'countryCode') is not true
  ) then
    return '{"kind":"invalid-country"}';
  end if;
  return null;
end;
$$;

create or replace function public.note_dots_issue_operation(request jsonb, country_aware boolean)
returns jsonb language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  owner_id uuid := auth.uid();
  intended jsonb := public.note_dots_normalize_operation(request, country_aware);
  intake public.note_dots_intake%rowtype;
  refusal jsonb;
  ticket uuid;
begin
  if owner_id is null or intended is null then return '{"kind":"invalid"}'; end if;
  select * into strict intake from public.note_dots_intake where singleton for update;
  refusal := public.note_dots_operation_refusal(
    intended, country_aware, intake, public.note_dots_canonical_row(owner_id)
  );
  if refusal is not null then return refusal; end if;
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

create or replace function public.note_dots_operation_replay(
  saved_snapshot jsonb, current_row jsonb, country_aware boolean
)
returns jsonb language sql immutable
set search_path = pg_catalog, pg_temp
as $$
  -- Completed incumbent operations stored three keys. Their country fields were null.
  select jsonb_build_object(
    'kind', case when ('{"countryCode":null,"countryDisclosureRevision":null}'::jsonb || saved_snapshot)
                 = current_row then 'saved' else 'conflict' end,
    'row', public.note_dots_country_row_envelope(current_row, country_aware)
  )
$$;

create or replace function public.note_dots_apply_operation(
  ticket uuid, request jsonb, country_aware boolean
)
returns jsonb language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  owner_id uuid := auth.uid();
  intended jsonb := public.note_dots_normalize_operation(request, country_aware);
  intake public.note_dots_intake%rowtype;
  operation public.note_dots_operations%rowtype;
  current_row jsonb;
  refusal jsonb;
  expected bigint;
  next_country text;
  next_disclosure text;
  updated_row jsonb;
begin
  if owner_id is null or intended is null then return '{"kind":"invalid"}'; end if;
  select * into strict intake from public.note_dots_intake where singleton for update;
  select * into operation from public.note_dots_operations as operations
  where operations.user_id = owner_id and operations.operation_id = ticket
  for update;
  if not found or operation.expires_at <= clock_timestamp() then return '{"kind":"expired"}'; end if;
  if (operation.request ? 'countryCode') is distinct from country_aware then
    return '{"kind":"invalid"}';
  end if;
  current_row := public.note_dots_canonical_row(owner_id);
  if operation.result is not null then
    if operation.request is distinct from intended then return '{"kind":"invalid"}'; end if;
    return public.note_dots_operation_replay(operation.result, current_row, country_aware);
  end if;
  if not country_aware and operation.request is distinct from intended then
    return '{"kind":"invalid"}';
  end if;
  refusal := public.note_dots_operation_refusal(intended, country_aware, intake, current_row);
  if refusal is not null then return refusal; end if;
  if operation.request is distinct from intended then return '{"kind":"invalid"}'; end if;

  expected := (intended->>'expectedVersion')::bigint;
  if intended->'sizes' <> '[]' then
    if country_aware then
      next_country := intended->>'countryCode';
      next_disclosure := intended->>'countryDisclosureRevision';
    elsif intended->>'action' = 'edit' then
      next_country := current_row->>'countryCode';
      next_disclosure := current_row->>'countryDisclosureRevision';
    end if;
  end if;
  if expected is null then
    if current_row is not null then
      return jsonb_build_object('kind', 'conflict', 'row',
        public.note_dots_country_row_envelope(current_row, country_aware));
    end if;
    insert into public.note_dots_enrollments (
      user_id, sizes, version, consent_revision, country_code, country_disclosure_revision
    ) values (
      owner_id, intended->'sizes', 1, intake.consent_revision, next_country, next_disclosure
    );
  else
    if (current_row->>'version')::bigint is distinct from expected
       or (intended->>'action' = 'join' and current_row->'sizes' <> '[]')
       or (intended->>'action' = 'edit' and current_row->'sizes' = '[]') then
      return jsonb_build_object('kind', 'conflict', 'row',
        public.note_dots_country_row_envelope(current_row, country_aware));
    end if;
    update public.note_dots_enrollments
    set sizes = intended->'sizes', version = expected + 1,
        consent_revision = intake.consent_revision, updated_at = clock_timestamp(),
        country_code = next_country, country_disclosure_revision = next_disclosure
    where user_id = owner_id;
  end if;

  updated_row := public.note_dots_canonical_row(owner_id);
  update public.note_dots_operations as operations set result = updated_row
  where operations.user_id = owner_id and operations.operation_id = ticket;
  return jsonb_build_object('kind', 'saved', 'row',
    public.note_dots_country_row_envelope(updated_row, country_aware));
end;
$$;

create or replace function public.note_dots_receipt_operation(ticket uuid, country_aware boolean)
returns jsonb language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((
    select public.note_dots_operation_replay(
      operation.result, public.note_dots_canonical_row(auth.uid()), country_aware
    )
    from public.note_dots_operations as operation
    where operation.user_id = auth.uid() and operation.operation_id = ticket
      and (operation.request ? 'countryCode') = country_aware
      and operation.expires_at > statement_timestamp() and operation.result is not null
  ), '{"kind":"uncertain"}')
$$;

create or replace function public.note_dots_enrollment()
returns jsonb language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$ select public.note_dots_read_enrollment(false) $$;

create or replace function public.note_dots_issue(request jsonb)
returns jsonb language sql security definer
set search_path = pg_catalog, pg_temp
as $$ select public.note_dots_issue_operation(request, false) $$;

create or replace function public.note_dots_apply(operation_id uuid, request jsonb)
returns jsonb language sql security definer
set search_path = pg_catalog, pg_temp
as $$ select public.note_dots_apply_operation(operation_id, request, false) $$;

create or replace function public.note_dots_receipt(operation_id uuid)
returns jsonb language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$ select public.note_dots_receipt_operation(operation_id, false) $$;

create or replace function public.note_dots_enrollment_country()
returns jsonb language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$ select public.note_dots_read_enrollment(true) $$;

create or replace function public.note_dots_issue_country(request jsonb)
returns jsonb language sql security definer
set search_path = pg_catalog, pg_temp
as $$ select public.note_dots_issue_operation(request, true) $$;

create or replace function public.note_dots_apply_country(operation_id uuid, request jsonb)
returns jsonb language sql security definer
set search_path = pg_catalog, pg_temp
as $$ select public.note_dots_apply_operation(operation_id, request, true) $$;

create or replace function public.note_dots_receipt_country(operation_id uuid)
returns jsonb language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$ select public.note_dots_receipt_operation(operation_id, true) $$;

create or replace function public.note_dots_set_country_required(required boolean)
returns void language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if required is null then raise exception 'invalid Note Dots country requirement'; end if;
  update public.note_dots_intake set country_required = required where singleton;
end;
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
  public.note_dots_country_assigned(text), public.note_dots_country_revision(),
  public.note_dots_normalize_operation(jsonb, boolean), public.note_dots_canonical_row(uuid),
  public.note_dots_country_row_envelope(jsonb, boolean), public.note_dots_read_enrollment(boolean),
  public.note_dots_operation_refusal(jsonb, boolean, public.note_dots_intake, jsonb),
  public.note_dots_issue_operation(jsonb, boolean), public.note_dots_operation_replay(jsonb, jsonb, boolean),
  public.note_dots_apply_operation(uuid, jsonb, boolean), public.note_dots_receipt_operation(uuid, boolean),
  public.note_dots_set_country_required(boolean), public.note_dots_set_intake(boolean, text),
  public.note_dots_purge_operations() from public, anon, authenticated;
revoke execute on function public.note_dots_enrollment(), public.note_dots_issue(jsonb),
  public.note_dots_apply(uuid, jsonb), public.note_dots_receipt(uuid),
  public.note_dots_enrollment_country(), public.note_dots_issue_country(jsonb),
  public.note_dots_apply_country(uuid, jsonb), public.note_dots_receipt_country(uuid) from public, anon;
grant execute on function public.note_dots_enrollment(), public.note_dots_issue(jsonb),
  public.note_dots_apply(uuid, jsonb), public.note_dots_receipt(uuid),
  public.note_dots_enrollment_country(), public.note_dots_issue_country(jsonb),
  public.note_dots_apply_country(uuid, jsonb), public.note_dots_receipt_country(uuid) to authenticated;

commit;
