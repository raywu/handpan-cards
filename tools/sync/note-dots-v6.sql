-- Apply AFTER note-dots.sql. Never rerun the historical baseline over v6.
-- Reapplying this file preserves existing controls. Only an operator can
-- populate trial, enable synthetic trials or activate the disabled worker.
begin;
select singleton from public.note_dots_intake where singleton for update;
create schema if not exists dots_private;
revoke all on schema dots_private from public, anon, authenticated;

do $$
begin
  if not exists(select from pg_roles where rolname='note_dots_worker') then
    create role note_dots_worker nologin;
  end if;
end $$;

create table if not exists dots_private.settings (
  singleton boolean primary key default true check(singleton),
  worker_enabled boolean not null default false,
  trial_enabled boolean not null default false
);
create table if not exists dots_private.trial (
  user_id uuid primary key references auth.users on delete cascade
);
-- An active legacy promise does not imply a recorded v6 opt-in.
create table if not exists dots_private.promises (
  user_id uuid primary key references auth.users on delete cascade,
  revision text not null,
  generation uuid
);
create table if not exists dots_private.consents (
  user_id uuid references auth.users on delete cascade,
  generation uuid default gen_random_uuid(),
  revision text not null,
  locale text not null,
  recipient_hash bytea not null,
  consented_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  primary key(user_id,generation)
);
create table if not exists dots_private.suppressions (
  recipient_hash bytea primary key
);
create table if not exists dots_private.events (
  event_id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  generation uuid not null,
  kind text not null default 'confirmation' check(kind='confirmation'),
  template text not null default 'note-dots-v6',
  state text not null default 'pending'
    check(state in ('pending','accepted','cancelled','permanent','bounce','quarantine')),
  due_at timestamptz not null default clock_timestamp(),
  lease_id uuid,
  lease_until timestamptz,
  dispatched boolean not null default false,
  payload_hash text,
  attempts integer not null default 0,
  first_attempt timestamptz,
  last_attempt timestamptz,
  last_outcome text,
  provider_reference text,
  unique(user_id,generation,kind),
  foreign key(user_id,generation) references dots_private.consents on delete cascade
);
create index if not exists dots_due on dots_private.events(due_at) where state='pending';
revoke all on all tables in schema dots_private from public, anon, authenticated, note_dots_worker;

-- One atomic cutover, even on a populated open installation.
do $$
begin
  insert into dots_private.settings default values on conflict do nothing;
  if found then
    update public.note_dots_intake set is_open=false, consent_revision='note-dots-v6',
      country_required=true where singleton;
    insert into dots_private.promises(user_id,revision)
      select user_id,consent_revision from public.note_dots_enrollments where sizes<>'[]';
    -- Keep completed snapshots available to replay. Expire uncommitted joins.
    update public.note_dots_operations set expires_at=clock_timestamp()
      where result is null and request->>'action'='join';
  end if;
end $$;

create or replace function dots_private.eligible(globally_open boolean)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select globally_open or exists (
    select from dots_private.settings s, dots_private.trial t
    where s.trial_enabled and t.user_id=auth.uid()
  )
$$;

create or replace function dots_private.recipient_key(address text)
returns bytea language sql immutable strict set search_path=pg_catalog,pg_temp as $$
  select sha256(convert_to(address,'UTF8'))
$$;

create or replace function public.note_dots_normalize_operation(request jsonb, country_aware boolean)
returns jsonb language plpgsql immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  base jsonb;
  extra jsonb := '{}';
begin
  if not country_aware then return public.note_dots_normalize(request); end if;
  if jsonb_typeof(request) is distinct from 'object'
     or not (request ?& array['countryCode', 'countryDisclosureRevision']) then
    return null;
  end if;
  -- Permit exact historical join shapes only for completed operation replay.
  -- The refusal gate below rejects every uncommitted join without opt-in.
  if request->>'action'='join' and request ?| array['emailOptIn','locale'] then
    if request->'emailOptIn' is distinct from 'true'::jsonb
       or jsonb_typeof(request->'locale') is distinct from 'string'
       or request->>'locale' not in ('en','de','es','fr','it','ja','zh-Hans','zh-Hant') then
      return null;
    end if;
    extra := jsonb_build_object('emailOptIn',true,'locale',request->'locale');
    request := request - array['emailOptIn','locale'];
  end if;
  base := public.note_dots_normalize(request - array['countryCode', 'countryDisclosureRevision']);
  if base is null then return null; end if;
  return base || extra || jsonb_build_object(
    'countryCode', request->'countryCode', 'countryDisclosureRevision', request->'countryDisclosureRevision'
  );
end;
$$;

create or replace function public.note_dots_read_enrollment(country_aware boolean)
returns jsonb language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'kind', 'ready',
    'row', public.note_dots_country_row_envelope(public.note_dots_canonical_row(auth.uid()), country_aware),
    'consentRevision', consent_revision, 'open', country_aware and dots_private.eligible(is_open)
  ) || case when country_aware then jsonb_build_object(
    'countryDisclosureRevision', public.note_dots_country_revision(), 'countryRequired', country_required
  ) else '{}'::jsonb end
  from public.note_dots_intake where singleton and auth.uid() is not null
$$;

create or replace function public.note_dots_operation_refusal(
  intended jsonb, country_aware boolean, intake public.note_dots_intake, current_row jsonb
)
returns jsonb language plpgsql volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  disclosure text := public.note_dots_country_revision();
begin
  if intended->'sizes' <> '[]' then
    if not country_aware or intended->>'consentRevision' <> 'note-dots-v6'
       or intended->>'consentRevision' <> intake.consent_revision then
      return jsonb_build_object('kind','stale-consent','consentRevision',intake.consent_revision);
    end if;
    if not intake.is_open then
      perform 1 from dots_private.settings where trial_enabled for share;
      if not found then return '{"kind":"closed"}'; end if;
      perform 1 from dots_private.trial where user_id=auth.uid() for share;
      if not found then return '{"kind":"closed"}'; end if;
    end if;
    if intended->>'action'='join' then
      if intended->'emailOptIn' is distinct from 'true'::jsonb then return '{"kind":"invalid"}'; end if;
      perform 1 from auth.users where id=auth.uid() and email_confirmed_at is not null
        and nullif(btrim(email),'') is not null for share;
      if not found then return '{"kind":"invalid"}'; end if;
    end if;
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
  end if;
  return null;
end;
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
  new_generation uuid;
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

  if intended->>'action'='join' then
    insert into dots_private.consents(user_id,revision,locale,recipient_hash)
      select owner_id,intake.consent_revision,intended->>'locale',dots_private.recipient_key(email)
      from auth.users where id=owner_id returning generation into strict new_generation;
    insert into dots_private.promises values(owner_id,intake.consent_revision,new_generation);
    insert into dots_private.events(user_id,generation) values(owner_id,new_generation);
  elsif intended->'sizes'='[]' then
    delete from dots_private.promises where user_id=owner_id;
    update dots_private.consents set revoked_at=clock_timestamp()
      where user_id=owner_id and revoked_at is null;
    update dots_private.events set state='cancelled',lease_id=null,lease_until=null
      where user_id=owner_id and state='pending';
  end if;

  updated_row := public.note_dots_canonical_row(owner_id);
  update public.note_dots_operations as operations set result = updated_row
  where operations.user_id = owner_id and operations.operation_id = ticket;
  return jsonb_build_object('kind', 'saved', 'row',
    public.note_dots_country_row_envelope(updated_row, country_aware));
end;
$$;

-- Two minute leases. A lost response can be retried only with the same
-- event key, payload and verified recipient, within the original horizon.
create or replace function public.note_dots_mail_claim()
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  e dots_private.events;
  language_tag text;
begin
  perform 1 from dots_private.settings where worker_enabled for share;
  if not found then return null; end if;
  select * into e from dots_private.events
    where state='pending' and due_at<=clock_timestamp()
      and (lease_until is null or lease_until<=clock_timestamp())
    order by due_at,event_id limit 1 for update skip locked;
  if not found then return null; end if;
  if e.template <> 'note-dots-v6' or e.attempts>=6
     or e.first_attempt<=clock_timestamp()-interval '23 hours' then
    update dots_private.events set state='quarantine' where event_id=e.event_id;
    return null;
  end if;
  select locale into strict language_tag from dots_private.consents
    where user_id=e.user_id and generation=e.generation;
  update dots_private.events set lease_id=gen_random_uuid(),dispatched=false,
    lease_until=clock_timestamp()+interval '2 minutes'
    where event_id=e.event_id returning * into e;
  return jsonb_build_object('eventId',e.event_id,'leaseId',e.lease_id,
    'template',e.template,'locale',language_tag);
end $$;

create or replace function public.note_dots_mail_dispatch(event_id uuid, lease_id uuid, payload_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  e dots_private.events;
  address text;
  language_tag text;
  submitted timestamptz;
begin
  perform 1 from dots_private.settings where worker_enabled for share;
  if not found then return null; end if;
  select * into e from dots_private.events q
    where q.event_id=$1 and q.lease_id=$2 and q.state='pending' and not q.dispatched
    for update;
  if not found or e.lease_until<=clock_timestamp() then return null; end if;
  if $3 is null or $3 !~ '^[a-f0-9]{64}$' or e.payload_hash<>$3
     or e.template<>'note-dots-v6' or e.attempts>=6 then
    update dots_private.events q set state='quarantine' where q.event_id=$1;
    return null;
  end if;
  select u.email,c.locale into address,language_tag
    from dots_private.consents c
    join dots_private.promises p using(user_id,generation)
    join auth.users u on u.id=c.user_id
    join public.note_dots_enrollments m on m.user_id=c.user_id
    where c.user_id=e.user_id and c.generation=e.generation and c.revoked_at is null
      and c.revision=e.template and m.sizes<>'[]' and u.email_confirmed_at is not null
      and c.recipient_hash=dots_private.recipient_key(u.email)
      and not exists(select from dots_private.suppressions s where s.recipient_hash=c.recipient_hash)
    for share of u;
  if not found then
    update dots_private.events q set state='cancelled' where q.event_id=$1;
    return null;
  end if;
  submitted := clock_timestamp();
  if e.lease_until<=submitted then return null; end if;
  if e.first_attempt<=submitted-interval '23 hours' then
    update dots_private.events q set state='quarantine' where q.event_id=$1;
    return null;
  end if;
  update dots_private.events q set attempts=e.attempts+1, payload_hash=$3,dispatched=true,
    first_attempt=coalesce(e.first_attempt,submitted), last_attempt=submitted,last_outcome='unknown'
    where q.event_id=$1;
  return jsonb_build_object('eventId',e.event_id,'template',e.template,
    'locale',language_tag,'recipient',address);
end $$;

create or replace function public.note_dots_mail_settle(event_id uuid, lease_id uuid, outcome text, provider_ref text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  e dots_private.events;
  next_state text := outcome;
  retry_at timestamptz;
begin
  if outcome is null or outcome not in
     ('accepted','permanent','bounce','timeout','rate-limit','transient','quarantine')
     or provider_ref !~ '^[a-zA-Z0-9_-]{1,128}$' then return false; end if;
  select * into e from dots_private.events q
    where q.event_id=$1 and q.lease_id=$2 and q.state='pending' for update;
  if not found or e.lease_until<=clock_timestamp()
     or (not e.dispatched and outcome<>'quarantine') then return false; end if;
  if outcome in ('timeout','rate-limit','transient') then
    retry_at := clock_timestamp()+interval '1 minute' * power(2,e.attempts);
    next_state := case when e.attempts>=6 or retry_at>=e.first_attempt+interval '23 hours'
      then 'quarantine' else 'pending' end;
  elsif outcome='bounce' then
    insert into dots_private.suppressions select recipient_hash from dots_private.consents
      where user_id=e.user_id and generation=e.generation on conflict do nothing;
  end if;
  update dots_private.events q set state=next_state, due_at=coalesce(retry_at,e.due_at),
    last_outcome=outcome,provider_reference=provider_ref,lease_id=null,lease_until=null
    where q.event_id=$1;
  return true;
end $$;

revoke all on all functions in schema dots_private from public,anon,authenticated,note_dots_worker;
revoke execute on function public.note_dots_mail_claim(),
  public.note_dots_mail_dispatch(uuid,uuid,text),public.note_dots_mail_settle(uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.note_dots_mail_claim(),
  public.note_dots_mail_dispatch(uuid,uuid,text),public.note_dots_mail_settle(uuid,uuid,text,text)
  to note_dots_worker;
commit;
