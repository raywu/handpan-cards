-- Run only in the disposable populated fixture, with psql ON_ERROR_STOP.
set plpgsql.check_asserts = on;
select set_config('fixture.requests', :'requests', false);
set "request.jwt.claim.sub" to '11111111-1111-4111-8111-111111111111';
do $$
declare
  edit jsonb := current_setting('fixture.requests')::jsonb->'edit';
  removal jsonb := current_setting('fixture.requests')::jsonb->'remove';
  op public.note_dots_operations;
  t uuid;
begin
  assert not exists(table dots_private.trial);
  assert not exists(table dots_private.events);
  assert not exists(table dots_private.consents);
  assert (select count(*)=2 from public.note_dots_enrollments);
  select * into strict op from public.note_dots_operations where user_id=auth.uid();
  assert public.note_dots_apply(op.operation_id, op.request)->>'kind'='saved';
  assert public.note_dots_issue(op.request)->>'kind'<>'issued';
  perform public.note_dots_set_intake(true,'note-dots-v6');
  assert public.note_dots_issue_country(edit || '{"consentRevision":"note-dots-v5"}')->>'kind'='stale-consent';
  t := (public.note_dots_issue_country(edit)->>'operationId')::uuid;
  assert public.note_dots_apply_country(t, edit)->>'kind'='saved','legacy edit';
  assert (select revision='note-dots-v5' from dots_private.promises where user_id=auth.uid());
  assert not exists(table dots_private.events);
  assert not exists(table dots_private.consents);
  perform public.note_dots_set_intake(false,'note-dots-v7');
  removal := removal || '{"consentRevision":"note-dots-v5"}';
  t := (public.note_dots_issue_country(removal)->>'operationId')::uuid;
  assert public.note_dots_apply_country(t, removal)->>'kind'='saved','legacy removal';
  assert not exists(table dots_private.promises);
  perform public.note_dots_set_intake(true,'note-dots-v6');
  begin
    edit := current_setting('fixture.requests')::jsonb->'rejoin';
    t := (public.note_dots_issue_country(edit)->>'operationId')::uuid;
    assert public.note_dots_apply_country(t,edit)->>'kind'='saved';
    assert (select count(*)=1 and min(revision)='note-dots-v6' from dots_private.promises);
    assert (select count(*)=1 from dots_private.events);
    raise exception 'restore';
  exception when raise_exception then if sqlerrm<>'restore' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
  select * into strict op from public.note_dots_operations where user_id=auth.uid();
  assert public.note_dots_apply(op.operation_id, op.request)->>'kind'<>'saved';
  assert public.note_dots_enrollment()->'row'->'sizes'='[]';
  assert not exists(table dots_private.events);
  perform public.note_dots_set_intake(false,'note-dots-v6');
  raise notice 'PASS legacy upgrade, replay, edit, stale client and withdrawal';
end $$;

set "request.jwt.claim.sub" to '33333333-3333-4333-8333-333333333333';
insert into auth.users values(auth.uid(),'three@example.invalid',null);
update dots_private.settings set trial_enabled=true;
create function pg_temp.fail_insert() returns trigger language plpgsql as $$
begin raise exception 'outbox failure'; end $$;
create trigger fail before insert on dots_private.events for each row execute function pg_temp.fail_insert();

do $$
declare
  f jsonb := current_setting('fixture.requests')::jsonb;
  j jsonb := f->'join';
  e jsonb := f->'edit';
  r jsonb := f->'remove';
  k jsonb := f->'rejoin';
  t uuid;
  u uuid := auth.uid();
  v jsonb;
  b jsonb;
  s jsonb;
  g uuid;
begin
  assert public.note_dots_issue_country(j)->>'kind'='closed';
  assert public.note_dots_enrollment_country()->>'open'='false';
  insert into dots_private.trial values(u);
  assert public.note_dots_issue_country(j)->>'kind'<>'issued','unverified';
  update auth.users set email_confirmed_at=now() where id=u;
  assert public.note_dots_enrollment_country()->>'open'='true';
  for v in select value from jsonb_array_elements('[false,1,"true",null,{},[]]') loop
    assert public.note_dots_issue_country(j || jsonb_build_object('emailOptIn',v))->>'kind'<>'issued';
  end loop;
  foreach b in array array[j-array['emailOptIn','locale'],j-'emailOptIn',j-'locale',j-'countryCode',j || '{"locale":"ca"}',
    j || '{"unexpected":true}', j || '{"consentRevision":"note-dots-v5"}',
    e || '{"emailOptIn":true}',e || '{"locale":"fr"}'] loop
    assert public.note_dots_issue_country(b)->>'kind'<>'issued','strict shape';
  end loop;
  t := (public.note_dots_issue_country(j)->>'operationId')::uuid;
  assert t is not null;
  delete from dots_private.trial;
  assert public.note_dots_apply_country(t,j)->>'kind'='closed';
  insert into dots_private.trial values(u);
  perform set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
  assert public.note_dots_apply_country(t,j)->>'kind'='expired';
  perform set_config('request.jwt.claim.sub',u::text,true);
  assert public.note_dots_apply_country(t,j || '{"locale":"fr"}')->>'kind'='invalid';
  update public.note_dots_operations set expires_at=now() where operation_id=t;
  assert public.note_dots_apply_country(t,j)->>'kind'='expired';
  t := (public.note_dots_issue_country(j)->>'operationId')::uuid;
  begin
    perform public.note_dots_apply_country(t,j);
    raise exception 'expected injected error';
  exception when raise_exception then
    if sqlerrm <> 'outbox failure' then raise; end if;
  end;
  assert public.note_dots_enrollment_country()->'row'='null';
  assert public.note_dots_receipt_country(t)->>'kind'='uncertain';
  assert not exists(table dots_private.events);
  assert not exists(table dots_private.promises);
  assert not exists(table dots_private.consents);
  drop trigger fail on dots_private.events;
  s := public.note_dots_apply_country(t,j);
  assert s='{"kind":"saved","row":{"sizes":["compact-24"],"version":1,"consentRevision":"note-dots-v6","countryCode":"CA","countryDisclosureRevision":"note-dots-country-v1"}}';
  assert public.note_dots_apply_country(t,j)=s and public.note_dots_receipt_country(t)=s;
  select generation into strict g from dots_private.consents where locale='en';
  b := j || '{"expectedVersion":1}';
  t := (public.note_dots_issue_country(b)->>'operationId')::uuid;
  assert public.note_dots_apply_country(t,b)->>'kind'='conflict';
  t := (public.note_dots_issue_country(e)->>'operationId')::uuid;
  assert public.note_dots_apply_country(t,e)->>'kind'='saved';
  t := (public.note_dots_issue_country(e)->>'operationId')::uuid;
  assert public.note_dots_apply_country(t,e)->>'kind'='conflict';
  assert (select count(*)=1 from dots_private.events);
  assert public.note_dots_mail_claim() is null;
  update dots_private.settings set worker_enabled=true;
  v := public.note_dots_mail_claim();
  assert v is not null and public.note_dots_mail_claim() is null;
  delete from dots_private.trial;
  t := (public.note_dots_issue_country(r)->>'operationId')::uuid;
  perform public.note_dots_set_intake(false,'note-dots-v7');
  assert public.note_dots_apply_country(t,r)->>'kind'='saved';
  assert not public.note_dots_mail_settle((v->>'eventId')::uuid,(v->>'leaseId')::uuid,'accepted','abc');
  assert (select revoked_at is not null from dots_private.consents where generation=g);
  assert (select state='cancelled' from dots_private.events);
  assert public.note_dots_mail_dispatch((v->>'eventId')::uuid,(v->>'leaseId')::uuid,repeat('a',64)) is null;
  insert into dots_private.trial values(u);
  perform public.note_dots_set_intake(false,'note-dots-v6');
  foreach b in array array[e || '{"expectedVersion":3}',j] loop
    t := (public.note_dots_issue_country(b)->>'operationId')::uuid;
    assert public.note_dots_apply_country(t,b)->>'kind'='conflict';
  end loop;
  t := (public.note_dots_issue_country(k)->>'operationId')::uuid;
  assert public.note_dots_apply_country(t,k)->>'kind'='saved';
  assert (select count(*)=2 from dots_private.events);
  assert exists(select from dots_private.consents where generation<>g and locale='fr' and revoked_at is null);
  update public.note_dots_operations set expires_at=now() where user_id=u;
  perform public.note_dots_purge_operations();
  assert public.note_dots_receipt_country(t)->>'kind'='uncertain';
  assert (select count(*)=2 from dots_private.events);
  raise notice 'PASS strict requests, trial, rollback, receipt, conflicts, removal and rejoin';
end $$;

do $$
declare
  c jsonb;
  id uuid;
  l uuid;
  old uuid;
  h text := repeat('b',64);
  reason text;
begin
  c := public.note_dots_mail_claim();
  id := (c->>'eventId')::uuid;
  l := (c->>'leaseId')::uuid;
  assert c=jsonb_build_object('eventId',id,'leaseId',l,'template','note-dots-v6','locale','fr');
  update dots_private.settings set worker_enabled=false;
  assert public.note_dots_mail_dispatch(id,l,h) is null;
  update dots_private.settings set worker_enabled=true;
  assert public.note_dots_mail_dispatch(id,l,h)=
    (c-'leaseId') || '{"recipient":"three@example.invalid"}';
  assert public.note_dots_mail_dispatch(id,l,h) is null;
  begin
    c := (current_setting('fixture.requests')::jsonb->'remove') || '{"expectedVersion":4}';
    old := (public.note_dots_issue_country(c)->>'operationId')::uuid;
    assert public.note_dots_apply_country(old,c)->>'kind'='saved';
    assert not public.note_dots_mail_settle(id,l,'transient',null);
    assert public.note_dots_mail_claim() is null;
    raise exception 'restore';
  exception when raise_exception then if sqlerrm<>'restore' then raise; end if;
  end;
  update dots_private.events set lease_until=now() where event_id=id;
  assert not public.note_dots_mail_settle(id,l,'accepted','abc');
  foreach reason in array array['timeout','transient','rate-limit','accepted'] loop
    old := l;
    c := public.note_dots_mail_claim();
    l := (c->>'leaseId')::uuid;
    assert (c->>'eventId')::uuid=id and l<>old;
    assert public.note_dots_mail_dispatch(id,old,h) is null;
    assert public.note_dots_mail_dispatch(id,l,h)->>'recipient'='three@example.invalid';
    assert not public.note_dots_mail_settle(id,old,'accepted','abc');
    assert public.note_dots_mail_settle(id,l,reason,'abc');
    assert public.note_dots_mail_claim() is null;
    update dots_private.events set due_at=now() where event_id=id;
  end loop;
  assert public.note_dots_mail_claim() is null;
  assert (select state='accepted' and provider_reference='abc' from dots_private.events where event_id=id);
  begin
    update dots_private.events set state='pending', template='unknown' where event_id=id;
    assert public.note_dots_mail_claim() is null;
    assert (select state='quarantine' from dots_private.events where event_id=id);
    raise exception 'restore';
  exception when raise_exception then if sqlerrm<>'restore' then raise; end if;
  end;
  -- Each subtransaction starts from the same synthetic pending event.
  foreach reason in array array['address','unverified','suppressed','age','payload','permanent','bounce','deleted'] loop
    begin
      update dots_private.events set state='pending', attempts=1 where event_id=id;
      c := public.note_dots_mail_claim();
      l := (c->>'leaseId')::uuid;
      assert l is not null;
      case reason
        when 'address' then update auth.users set email='changed@example.invalid' where users.id=auth.uid();
        when 'unverified' then update auth.users set email_confirmed_at=null where users.id=auth.uid();
        when 'suppressed' then insert into dots_private.suppressions select recipient_hash from dots_private.consents where revoked_at is null;
        when 'age' then update dots_private.events set first_attempt=now()-interval '23 hours' where event_id=id;
        when 'deleted' then delete from auth.users where users.id=auth.uid();
        else null;
      end case;
      if reason in ('permanent','bounce') then
        assert public.note_dots_mail_dispatch(id,l,h) is not null;
        assert public.note_dots_mail_settle(id,l,reason,null);
        assert public.note_dots_enrollment_country()->'row'->'sizes'<>'[]';
      else
        assert public.note_dots_mail_dispatch(id,l,case when reason='payload' then repeat('d',64) else h end) is null;
      end if;
      assert not exists(select from dots_private.events where state='pending');
      if reason='deleted' then assert not exists(table dots_private.events); end if;
      raise exception 'restore';
    exception when raise_exception then if sqlerrm<>'restore' then raise; end if;
    end;
  end loop;
  raise notice 'PASS exclusive claim, pause, dispatch fence, retries, settlement and cancellation';
end $$;

set role note_dots_worker;
select public.note_dots_mail_claim();
reset role;
do $$
declare
  principal text;
begin
  foreach principal in array array['anon','authenticated','note_dots_worker'] loop
    assert not has_schema_privilege(principal,'dots_private','usage');
    assert not exists(select from pg_class where relnamespace='dots_private'::regnamespace
      and relkind='r' and has_table_privilege(principal,oid,'select,insert,update,delete'));
    if principal <> 'note_dots_worker' then
      assert not exists(select from pg_proc where proname like 'note_dots_mail_%'
        and has_function_privilege(principal,oid,'execute'));
    end if;
  end loop;
  foreach principal in array array['anon','authenticated'] loop
    execute format('set local role %I', principal);
    begin
      perform public.note_dots_mail_claim();
      raise exception 'unexpected claim access';
    exception when insufficient_privilege then null;
    end;
    begin
      perform 1 from dots_private.events;
      raise exception 'unexpected event access';
    exception when insufficient_privilege then null;
    end;
    if principal='anon' then
      begin
        perform public.note_dots_issue_country(current_setting('fixture.requests')::jsonb->'join');
        raise exception 'anonymous issue allowed';
      exception when insufficient_privilege then null;
      end;
      begin
        perform public.note_dots_apply_country(gen_random_uuid(),current_setting('fixture.requests')::jsonb->'join');
        raise exception 'anonymous apply allowed';
      exception when insufficient_privilege then null;
      end;
    end if;
    reset role;
  end loop;
  raise notice 'PASS private table and RPC privileges';
end $$;
