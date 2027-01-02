-- Short links (TRI-127, plan 2026-12-25-short-links-updating.md section 7). Additive, idempotent.
-- Apply after tools/sync/schema.sql. Every table is RLS-on with no policy and no API grant; every
-- function is a security definer with an explicit grant. The file ends with a byte-identical copy of
-- push_scales from tools/sync/schema.sql (D17): the DEV and prod migrations apply both at once.

create table if not exists public.short_links (
  id          text primary key check (id ~ '^[0-9a-hjkmnp-tv-z]{16}$'),
  payload     text check (payload is null or (char_length(payload) <= 4096 and payload ~ '^[0-9A-Za-z%()*+,./;_~-]+$')),
  secret_hash text check (secret_hash is null or secret_hash ~ '^[0-9a-f]{64}$'),
  owner_id    uuid references auth.users on delete set null,
  scale_id    uuid,
  attached_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  check ((deleted_at is null) = (payload is not null)),
  check (owner_id is null or (scale_id is not null and attached_at is not null))
);
create index if not exists short_links_created_at_idx on public.short_links (created_at);
create index if not exists short_links_secret_hash_idx on public.short_links (secret_hash);
create index if not exists short_links_owner_scale_idx on public.short_links (owner_id, scale_id) where owner_id is not null;

create table if not exists public.short_link_config (
  singleton  boolean primary key default true check (singleton),
  issue_open boolean not null default true,
  daily_cap  integer not null default 20000,
  cap_hit_on date
);
insert into public.short_link_config (singleton) values (true) on conflict do nothing;

create table if not exists public.short_link_budget (
  day  date not null,
  key  text not null,
  kind text not null,
  n    integer not null default 0,
  primary key (day, key, kind)
);

create table if not exists public.short_link_scale_kills (
  owner_id         uuid not null references auth.users on delete cascade,
  scale_id         uuid not null,
  saved_deleted_at timestamptz not null,
  killed_at        timestamptz not null default now(),
  primary key (owner_id, scale_id)
);

alter table public.short_links            enable row level security;
alter table public.short_link_config      enable row level security;
alter table public.short_link_budget      enable row level security;
alter table public.short_link_scale_kills enable row level security;

revoke all on table public.short_links            from public, anon, authenticated, service_role;
revoke all on table public.short_link_config      from public, anon, authenticated, service_role;
revoke all on table public.short_link_budget      from public, anon, authenticated, service_role;
revoke all on table public.short_link_scale_kills from public, anon, authenticated, service_role;

-- Service functions (Worker only, service_role). Budgets: per-IP 200 creates a day, one global
-- counter (short_link_config.daily_cap) for device creates, reservations and account creates.

create or replace function public.short_link_put(p_id text, p_payload text, p_secret_hash text, p_ip_key text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_day  date := (now() at time zone 'utc')::date;
  v_row  public.short_links%rowtype;
  v_cfg  public.short_link_config%rowtype;
  v_n    integer;
  v_hit  text;
  v_pass integer := 0;
begin
  delete from public.short_link_budget where day < v_day - 1;
  loop
    v_pass := v_pass + 1;
    select * into v_row from public.short_links where id = p_id for update;
    if found then
      if v_row.deleted_at is not null then return jsonb_build_object('state', 'deleted'); end if;
      if v_row.secret_hash is distinct from p_secret_hash then return jsonb_build_object('state', 'forbidden'); end if;
      if v_row.owner_id is not null then return jsonb_build_object('state', 'adopted'); end if;
      if v_row.payload = p_payload then return jsonb_build_object('state', 'same'); end if;
      update public.short_links set payload = p_payload, updated_at = now() where id = p_id;
      return jsonb_build_object('state', 'updated');
    end if;

    select * into v_cfg from public.short_link_config;
    if not v_cfg.issue_open then return jsonb_build_object('state', 'closed'); end if;
    v_n := null;
    insert into public.short_link_budget as b (day, key, kind, n) values (v_day, 'global', 'create', 1)
      on conflict (day, key, kind) do update set n = b.n + 1 where b.n < v_cfg.daily_cap
      returning b.n into v_n;
    if v_n is null then
      update public.short_link_config set cap_hit_on = v_day;
      return jsonb_build_object('state', 'closed');
    end if;
    v_n := null;
    insert into public.short_link_budget as b (day, key, kind, n) values (v_day, p_ip_key, 'create', 1)
      on conflict (day, key, kind) do update set n = b.n + 1 where b.n < 200
      returning b.n into v_n;
    if v_n is null then
      update public.short_link_budget set n = n - 1 where day = v_day and key = 'global' and kind = 'create';
      return jsonb_build_object('state', 'limit');
    end if;
    insert into public.short_links (id, payload, secret_hash) values (p_id, p_payload, p_secret_hash)
      on conflict (id) do nothing returning id into v_hit;
    if v_hit is not null then return jsonb_build_object('state', 'created'); end if;
    update public.short_link_budget set n = n - 1 where day = v_day and key in ('global', p_ip_key) and kind = 'create';
    if v_pass > 2 then return jsonb_build_object('state', 'forbidden'); end if;
  end loop;
end;
$$;

create or replace function public.short_link_delete(p_id text, p_secret_hash text, p_ip_key text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_day  date := (now() at time zone 'utc')::date;
  v_row  public.short_links%rowtype;
  v_cfg  public.short_link_config%rowtype;
  v_n    integer;
  v_hit  text;
  v_pass integer := 0;
begin
  delete from public.short_link_budget where day < v_day - 1;
  loop
    v_pass := v_pass + 1;
    select * into v_row from public.short_links where id = p_id for update;
    if found then
      if v_row.deleted_at is not null then return jsonb_build_object('state', 'deleted'); end if;
      if v_row.secret_hash is distinct from p_secret_hash then return jsonb_build_object('state', 'forbidden'); end if;
      update public.short_links set payload = null, deleted_at = now(), updated_at = now() where id = p_id;
      return jsonb_build_object('state', 'deleted');
    end if;

    select * into v_cfg from public.short_link_config;
    if not v_cfg.issue_open then return jsonb_build_object('state', 'closed'); end if;
    v_n := null;
    insert into public.short_link_budget as b (day, key, kind, n) values (v_day, 'global', 'create', 1)
      on conflict (day, key, kind) do update set n = b.n + 1 where b.n < v_cfg.daily_cap
      returning b.n into v_n;
    if v_n is null then
      update public.short_link_config set cap_hit_on = v_day;
      return jsonb_build_object('state', 'closed');
    end if;
    v_n := null;
    insert into public.short_link_budget as b (day, key, kind, n) values (v_day, p_ip_key, 'create', 1)
      on conflict (day, key, kind) do update set n = b.n + 1 where b.n < 200
      returning b.n into v_n;
    if v_n is null then
      update public.short_link_budget set n = n - 1 where day = v_day and key = 'global' and kind = 'create';
      return jsonb_build_object('state', 'limit');
    end if;
    insert into public.short_links (id, payload, secret_hash, deleted_at) values (p_id, null, p_secret_hash, now())
      on conflict (id) do nothing returning id into v_hit;
    if v_hit is not null then return jsonb_build_object('state', 'deleted'); end if;
    update public.short_link_budget set n = n - 1 where day = v_day and key in ('global', p_ip_key) and kind = 'create';
    if v_pass > 2 then return jsonb_build_object('state', 'forbidden'); end if;
  end loop;
end;
$$;

create or replace function public.short_link_resolve(p_id text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.short_links%rowtype;
begin
  select * into v_row from public.short_links where id = p_id;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  if v_row.deleted_at is not null then return jsonb_build_object('state', 'deleted'); end if;
  return jsonb_build_object('state', 'ok', 'payload', v_row.payload);
end;
$$;

create or replace function public.short_link_status()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg public.short_link_config%rowtype;
begin
  select * into v_cfg from public.short_link_config;
  return jsonb_build_object('issue_open', v_cfg.issue_open, 'cap_hit_on', v_cfg.cap_hit_on);
end;
$$;

-- Account functions (authenticated only). The first statement after the identity check is the
-- per-account-and-scale advisory lock, so a put, a probe and a delete of one scale are serialised.

create or replace function public.short_link_scale_put(p_scale uuid, p_payload text, p_proposed text, p_items jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_day     date := (now() at time zone 'utc')::date;
  v_cfg     public.short_link_config%rowtype;
  v_sav     public.saved_scales%rowtype;
  v_probe   boolean := p_payload is null and p_proposed is null;
  v_item    jsonb;
  v_iid     text;
  v_hash    text;
  v_hit     text;
  v_chg     integer;
  v_n       integer;
  v_id      text;
  v_pass    integer := 0;
  v_adopted jsonb := '[]'::jsonb;
  v_foreign jsonb := '[]'::jsonb;
  v_resv    jsonb := '[]'::jsonb;
  v_killed  jsonb := '[]'::jsonb;
  v_live    boolean;
  v_changed boolean := false;
  v_abs     integer;
  v_lost    integer;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_scale::text, 0));
  if (p_payload is null) <> (p_proposed is null) then raise exception 'payload and proposed id go together'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 20 then
    raise exception 'items must be an array of at most 20';
  end if;
  delete from public.short_link_budget where day < v_day - 1;

  if v_probe then
    select count(*) into v_abs
      from jsonb_array_elements(p_items) i
     where (i.value ->> 'id') ~ '^[0-9a-hjkmnp-tv-z]{16}$' and (i.value ->> 'secret') ~ '^[A-Za-z0-9_-]{43}$'
       and not exists (select 1 from public.short_links s where s.id = i.value ->> 'id');
    if v_abs > 0 then
      select * into v_cfg from public.short_link_config;
      if not v_cfg.issue_open then return jsonb_build_object('state', 'limit'); end if;
      v_n := null;
      if v_abs <= v_cfg.daily_cap then
        insert into public.short_link_budget as b (day, key, kind, n) values (v_day, 'global', 'create', v_abs)
          on conflict (day, key, kind) do update set n = b.n + v_abs where b.n + v_abs <= v_cfg.daily_cap
          returning b.n into v_n;
      end if;
      if v_n is null then
        update public.short_link_config set cap_hit_on = v_day;
        return jsonb_build_object('state', 'limit');
      end if;
      v_n := null;
      insert into public.short_link_budget as b (day, key, kind, n) values (v_day, 'u:' || v_uid::text, 'create', v_abs)
        on conflict (day, key, kind) do update set n = b.n + v_abs where b.n + v_abs <= 500
        returning b.n into v_n;
      if v_n is null then
        update public.short_link_budget set n = n - v_abs where day = v_day and key = 'global' and kind = 'create';
        return jsonb_build_object('state', 'limit');
      end if;
    end if;
    v_lost := 0;
    for v_item in select value from jsonb_array_elements(p_items) loop
      v_iid := v_item ->> 'id';
      if v_iid ~ '^[0-9a-hjkmnp-tv-z]{16}$' and (v_item ->> 'secret') ~ '^[A-Za-z0-9_-]{43}$'
         and not exists (select 1 from public.short_links s where s.id = v_iid) then
        v_hit := null;
        insert into public.short_links (id, payload, secret_hash, deleted_at)
          values (v_iid, null, encode(sha256(convert_to(v_item ->> 'secret', 'UTF8')), 'hex'), now())
          on conflict (id) do nothing returning id into v_hit;
        if v_hit is null then v_lost := v_lost + 1; else v_resv := v_resv || to_jsonb(v_iid); end if;
      end if;
    end loop;
    if v_lost > 0 then
      update public.short_link_budget set n = n - v_lost
       where day = v_day and kind = 'create' and key in ('global', 'u:' || v_uid::text);
    end if;

    select * into v_sav from public.saved_scales where user_id = v_uid and scale_id = p_scale;
    if not found then
      return jsonb_build_object('state', 'deleted', 'killed', v_killed, 'reserved', v_resv);
    end if;
    if v_sav.deleted and exists (
         select 1 from public.short_link_scale_kills k
          where k.owner_id = v_uid and k.scale_id = p_scale and k.saved_deleted_at = v_sav.deleted_at) then
      for v_item in select value from jsonb_array_elements(p_items) loop
        v_iid := v_item ->> 'id';
        if v_iid ~ '^[0-9a-hjkmnp-tv-z]{16}$' and (v_item ->> 'secret') ~ '^[A-Za-z0-9_-]{43}$' then
          v_hit := null;
          update public.short_links set payload = null, deleted_at = now(), updated_at = now()
           where id = v_iid and secret_hash = encode(sha256(convert_to(v_item ->> 'secret', 'UTF8')), 'hex')
             and owner_id is null and deleted_at is null
          returning id into v_hit;
          if v_hit is not null then v_killed := v_killed || to_jsonb(v_hit); end if;
        end if;
      end loop;
      return jsonb_build_object('state', 'deleted', 'killed', v_killed, 'reserved', v_resv);
    end if;
  else
    select exists (select 1 from public.short_links where owner_id = v_uid and scale_id = p_scale and deleted_at is null)
      into v_live;
    if not v_live and not exists (
         select 1 from public.saved_scales where user_id = v_uid and scale_id = p_scale and deleted = false) then
      return jsonb_build_object('state', 'deleted');
    end if;
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_iid := v_item ->> 'id';
    if v_iid !~ '^[0-9a-hjkmnp-tv-z]{16}$' or (v_item ->> 'secret') !~ '^[A-Za-z0-9_-]{43}$' then continue; end if;
    v_hash := encode(sha256(convert_to(v_item ->> 'secret', 'UTF8')), 'hex');
    v_hit := null;
    update public.short_links
       set owner_id = v_uid, scale_id = p_scale, attached_at = coalesce(attached_at, now())
     where id = v_iid and secret_hash = v_hash and deleted_at is null
       and (owner_id is null or (owner_id = v_uid and scale_id = p_scale))
    returning id into v_hit;
    if v_hit is not null then
      v_adopted := v_adopted || to_jsonb(v_hit);
    elsif exists (select 1 from public.short_links
                   where id = v_iid and secret_hash = v_hash and deleted_at is null and owner_id is not null) then
      v_foreign := v_foreign || to_jsonb(v_iid);
    end if;
  end loop;

  if v_probe then
    return jsonb_build_object('state', 'ok', 'adopted', v_adopted, 'reserved', v_resv);
  end if;

  if not exists (select 1 from public.short_links where owner_id = v_uid and scale_id = p_scale and deleted_at is null) then
    select * into v_cfg from public.short_link_config;
    if not v_cfg.issue_open then return jsonb_build_object('state', 'closed'); end if;
    v_n := null;
    insert into public.short_link_budget as b (day, key, kind, n) values (v_day, 'global', 'create', 1)
      on conflict (day, key, kind) do update set n = b.n + 1 where b.n < v_cfg.daily_cap
      returning b.n into v_n;
    if v_n is null then
      update public.short_link_config set cap_hit_on = v_day;
      return jsonb_build_object('state', 'closed');
    end if;
    v_n := null;
    insert into public.short_link_budget as b (day, key, kind, n) values (v_day, 'u:' || v_uid::text, 'create', 1)
      on conflict (day, key, kind) do update set n = b.n + 1 where b.n < 500
      returning b.n into v_n;
    if v_n is null then
      update public.short_link_budget set n = n - 1 where day = v_day and key = 'global' and kind = 'create';
      return jsonb_build_object('state', 'limit');
    end if;
    v_id := p_proposed;
    loop
      v_pass := v_pass + 1;
      insert into public.short_links (id, payload, owner_id, scale_id, attached_at)
        values (v_id, p_payload, v_uid, p_scale, now())
        on conflict (id) do nothing returning id into v_hit;
      exit when v_hit is not null;
      if v_pass > 8 then raise exception 'no free short link id'; end if;
      v_id := (select string_agg(substr('0123456789abcdefghjkmnpqrstvwxyz', (get_byte(r.b, g) & 31) + 1, 1), '')
                 from (select decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex') as b) r,
                      generate_series(0, 15) g);
    end loop;
    v_changed := true;
  end if;

  select count(*) into v_chg from public.short_links
   where owner_id = v_uid and scale_id = p_scale and deleted_at is null and payload is distinct from p_payload;
  if v_chg > 0 then
    insert into public.short_link_budget as b (day, key, kind, n) values (v_day, 'u:' || v_uid::text, 'change', v_chg)
      on conflict (day, key, kind) do update set n = b.n + v_chg where b.n + v_chg <= 5000
      returning b.n into v_n;
    if v_n is null then return jsonb_build_object('state', 'limit'); end if;
    update public.short_links set payload = p_payload, updated_at = now()
     where owner_id = v_uid and scale_id = p_scale and deleted_at is null and payload is distinct from p_payload;
    v_changed := true;
  end if;

  select id into v_id from public.short_links
   where owner_id = v_uid and scale_id = p_scale and deleted_at is null
   order by attached_at, created_at, id limit 1;
  return jsonb_build_object('state', 'ok', 'id', v_id, 'changed', v_changed, 'adopted', v_adopted, 'foreign', v_foreign);
end;
$$;

create or replace function public.short_link_scale_delete(p_scale uuid, p_deleted_at timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sav public.saved_scales%rowtype;
  v_n   integer;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_scale::text, 0));
  select * into v_sav from public.saved_scales where user_id = v_uid and scale_id = p_scale;
  if found then
    if not v_sav.deleted then return jsonb_build_object('state', 'live'); end if;
    if p_deleted_at is not null and p_deleted_at is distinct from v_sav.deleted_at then
      return jsonb_build_object('state', 'moved');
    end if;
  end if;
  update public.short_links set payload = null, deleted_at = now(), updated_at = now()
   where owner_id = v_uid and scale_id = p_scale and deleted_at is null;
  get diagnostics v_n = row_count;
  if v_sav.deleted_at is not null then
    insert into public.short_link_scale_kills (owner_id, scale_id, saved_deleted_at)
      values (v_uid, p_scale, v_sav.deleted_at)
      on conflict (owner_id, scale_id) do update
        set saved_deleted_at = excluded.saved_deleted_at, killed_at = now();
  end if;
  return jsonb_build_object('state', 'deleted', 'n', v_n);
end;
$$;

create or replace function public.short_link_takedown(id text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.short_links as l set payload = null, deleted_at = coalesce(l.deleted_at, now()), updated_at = now() where l.id = short_link_takedown.id;
end;
$$;

alter function public.short_link_put(text, text, text, text)            owner to postgres;
alter function public.short_link_delete(text, text, text)               owner to postgres;
alter function public.short_link_resolve(text)                          owner to postgres;
alter function public.short_link_status()                               owner to postgres;
alter function public.short_link_scale_put(uuid, text, text, jsonb)     owner to postgres;
alter function public.short_link_scale_delete(uuid, timestamptz)        owner to postgres;
alter function public.short_link_takedown(text)                         owner to postgres;

revoke execute on function public.short_link_put(text, text, text, text)        from public, anon, authenticated, service_role;
revoke execute on function public.short_link_delete(text, text, text)           from public, anon, authenticated, service_role;
revoke execute on function public.short_link_resolve(text)                      from public, anon, authenticated, service_role;
revoke execute on function public.short_link_status()                           from public, anon, authenticated, service_role;
revoke execute on function public.short_link_scale_put(uuid, text, text, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.short_link_scale_delete(uuid, timestamptz)    from public, anon, authenticated, service_role;
revoke execute on function public.short_link_takedown(text)                     from public, anon, authenticated, service_role;

grant execute on function public.short_link_put(text, text, text, text)        to service_role;
grant execute on function public.short_link_delete(text, text, text)           to service_role;
grant execute on function public.short_link_resolve(text)                      to service_role;
grant execute on function public.short_link_status()                           to service_role;
grant execute on function public.short_link_scale_put(uuid, text, text, jsonb) to authenticated;
grant execute on function public.short_link_scale_delete(uuid, timestamptz)    to authenticated;

-- push_scales, byte-identical to tools/sync/schema.sql (D17; the lint asserts the two are equal).
create or replace function public.push_scales(rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_rev   bigint;
  v_live  integer;
  v_total integer;
  v_hist  integer;
  v_out   jsonb := '[]'::jsonb;
  v_item  jsonb;
  v_sid   uuid;
  v_base  bigint;
  v_del   boolean;
  v_rec   jsonb;
  v_cur   public.saved_scales%rowtype;
  v_found boolean;
  v_res   jsonb;
  v_dat   timestamptz;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if rows is null or jsonb_typeof(rows) <> 'array' then raise exception 'rows must be an array'; end if;
  if jsonb_array_length(rows) > 200 then raise exception 'too many rows'; end if;

  insert into public.sync_users (user_id) values (v_uid) on conflict do nothing;
  select last_rev into v_rev from public.sync_users where user_id = v_uid for update;

  select count(*) filter (where not deleted), count(*) into v_live, v_total
    from public.saved_scales where user_id = v_uid;
  select count(*) into v_hist from public.scale_history where user_id = v_uid;

  for v_item in select value from jsonb_array_elements(rows) loop
    if coalesce(v_item ->> 'scale_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_out := v_out || jsonb_build_array(jsonb_build_object('scale_id', null, 'refused', 'invalid'));
      continue;
    end if;
    v_sid  := (v_item ->> 'scale_id')::uuid;
    v_base := (v_item ->> 'base_rev')::bigint;
    v_del  := coalesce((v_item ->> 'deleted')::boolean, false);
    v_rec  := case when jsonb_typeof(v_item -> 'record') = 'object' then v_item -> 'record' else null end;
    v_res  := null;

    select * into v_cur from public.saved_scales where user_id = v_uid and scale_id = v_sid;
    v_found := found;

    if not v_del and v_rec is null then
      v_res := jsonb_build_object('scale_id', v_sid, 'refused', 'invalid');
    elsif v_rec is not null and octet_length(v_rec::text) > 8192 then
      v_res := jsonb_build_object('scale_id', v_sid, 'refused', 'size');
    elsif not v_found then
      if v_del then
        v_res := jsonb_build_object('scale_id', v_sid, 'refused', 'unknown');
      elsif v_base is not null then
        v_res := jsonb_build_object('scale_id', v_sid, 'conflict', true);
      elsif v_live >= 500 or v_total >= 5000 then
        v_res := jsonb_build_object('scale_id', v_sid, 'refused', 'cap');
      else
        v_rev := v_rev + 1;
        insert into public.saved_scales (user_id, scale_id, rev, record, deleted, updated_at)
          values (v_uid, v_sid, v_rev, v_rec, false, now());
        v_live := v_live + 1;
        v_total := v_total + 1;
        v_dat := null;
        v_res := jsonb_build_object('scale_id', v_sid, 'rev', v_rev, 'deleted_at', v_dat);
      end if;
    elsif v_base is null and not v_cur.deleted then
      v_res := jsonb_build_object('scale_id', v_sid, 'conflict', true);
    elsif v_base is not null and v_base <> v_cur.rev then
      v_res := jsonb_build_object('scale_id', v_sid, 'conflict', true);
    elsif v_rec is not null and v_cur.record is not null and v_hist >= 2000 then
      v_res := jsonb_build_object('scale_id', v_sid, 'refused', 'rate');
    elsif not v_del and v_cur.deleted and v_live >= 500 then
      v_res := jsonb_build_object('scale_id', v_sid, 'refused', 'cap');
    else
      if v_rec is not null and v_cur.record is not null then
        insert into public.scale_history (user_id, scale_id, record) values (v_uid, v_sid, v_cur.record);
        v_hist := v_hist + 1;
      end if;
      v_rev := v_rev + 1;
      if v_del then
        update public.saved_scales
           set rev = v_rev, record = coalesce(v_rec, v_cur.record), deleted = true,
               deleted_at = case when v_cur.deleted then v_cur.deleted_at else now() end, updated_at = now()
         where user_id = v_uid and scale_id = v_sid
        returning deleted_at into v_dat;
        if not v_cur.deleted then v_live := v_live - 1; end if;
      else
        update public.saved_scales
           set rev = v_rev, record = v_rec, deleted = false, deleted_at = null, updated_at = now()
         where user_id = v_uid and scale_id = v_sid
        returning deleted_at into v_dat;
        if v_cur.deleted then v_live := v_live + 1; end if;
      end if;
      v_res := jsonb_build_object('scale_id', v_sid, 'rev', v_rev, 'deleted_at', v_dat);
    end if;

    v_out := v_out || jsonb_build_array(v_res);
  end loop;

  update public.sync_users set last_rev = v_rev where user_id = v_uid;
  return v_out;
end;
$$;
