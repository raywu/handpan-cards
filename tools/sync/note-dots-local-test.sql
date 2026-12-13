\set QUIET on
create function pg_temp.expect(actual jsonb, expected jsonb, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception '%: expected %, got %', label, expected, actual;
  end if;
  raise notice 'PASS %', label;
end;
$$;

insert into auth.users values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

set role authenticated;
set "request.jwt.claim.sub" = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select pg_temp.expect(
  public.note_dots_enrollment(),
  '{"kind":"ready","row":null,"consentRevision":"note-dots-v5","open":false}',
  'new database starts with intake closed'
);

\set join '{"action":"join","sizes":["compact-24","large-72"],"consentRevision":"note-dots-v5","expectedVersion":null}'
\set duplicate '{"action":"join","sizes":["compact-24","compact-24"],"consentRevision":"note-dots-v5","expectedVersion":null}'
\set clear '{"action":"edit","sizes":[],"consentRevision":"note-dots-v5","expectedVersion":1}'
\set stale '{"action":"edit","sizes":["compact-24"],"consentRevision":"note-dots-v5","expectedVersion":2}'
\set first_row '{"sizes":["compact-24","large-72"],"version":1,"consentRevision":"note-dots-v5"}'
\set removed '{"sizes":[],"version":2,"consentRevision":"note-dots-v5"}'

select pg_temp.expect(public.note_dots_issue(:'join')->'kind', '"closed"', 'closed intake refuses a ticket');
reset role;
set role anon;
do $$
begin
  begin
    perform public.note_dots_enrollment();
    raise exception 'anonymous enrollment read succeeded';
  exception when insufficient_privilege then
    raise notice 'PASS anonymous enrollment read refused';
  end;
end;
$$;
reset role;
select public.note_dots_set_intake(true, 'note-dots-v5');
set role authenticated;
select pg_temp.expect(public.note_dots_issue(:'duplicate')->'kind', '"invalid"', 'duplicate choices refused');
select public.note_dots_issue(:'join')->>'operationId' as ticket \gset
select public.note_dots_issue(:'join')->>'operationId' as competitor \gset
select pg_temp.expect(public.note_dots_apply(:'ticket', :'join')->'row', :'first_row', 'first confirmed join');
select pg_temp.expect(public.note_dots_apply(:'competitor', :'join')->'kind', '"conflict"', 'identical competing join cannot overwrite');
select pg_temp.expect(public.note_dots_receipt(:'competitor')->'kind', '"uncertain"', 'identical competing row is not an exact receipt');
select pg_temp.expect(public.note_dots_receipt(:'ticket')->'row', :'first_row', 'exact lost acknowledgment recovered');
select pg_temp.expect(public.note_dots_apply(:'ticket', :'clear')->'kind', '"invalid"', 'changed request on the same ticket refused');

set "request.jwt.claim.sub" = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select pg_temp.expect(public.note_dots_enrollment()->'row', 'null', 'another owner cannot see first row');
select pg_temp.expect(public.note_dots_receipt(:'ticket')->'kind', '"uncertain"', 'another owner cannot read first receipt');
select pg_temp.expect(public.note_dots_apply(:'ticket', :'join')->'kind', '"expired"', 'another owner cannot apply first ticket');
set "request.jwt.claim.sub" = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
select public.note_dots_issue(:'clear')->>'operationId' as unused \gset
reset role;
select public.note_dots_set_intake(false, 'note-dots-v5');
set role authenticated;
select pg_temp.expect(public.note_dots_apply(:'ticket', :'join')->'row', :'first_row', 'exact committed replay during intake closure');
select pg_temp.expect(public.note_dots_apply(:'unused', :'clear')->'kind', '"closed"', 'unused ticket cannot write during closure');
reset role;
select public.note_dots_set_intake(true, 'note-dots-v5');
set role authenticated;
select pg_temp.expect(public.note_dots_apply(:'unused', :'clear')->'row', :'removed', 'clear retains versioned empty row');
select pg_temp.expect(public.note_dots_enrollment()->'row', :'removed', 'empty row survives a fresh read');
select pg_temp.expect(public.note_dots_receipt(:'ticket')->'kind', '"conflict"', 'old receipt cannot confirm superseded row');
select public.note_dots_issue(:'stale')->>'operationId' as old_revision \gset
reset role;
select public.note_dots_set_intake(true, 'note-dots-v6');
set role authenticated;
select pg_temp.expect(public.note_dots_apply(:'old_revision', :'stale')->'kind', '"stale-consent"', 'old disclosure cannot commit after revision advances');
select pg_temp.expect(public.note_dots_enrollment()->'row', :'removed', 'stale disclosure preserves row');
reset role;
update public.note_dots_operations set expires_at = now() - interval '1 hour' where operation_id = :'old_revision';
set role authenticated;
select pg_temp.expect(public.note_dots_apply(:'old_revision', :'stale')->'kind', '"expired"', 'expired ticket fails closed');
reset role;
select public.note_dots_purge_operations();
select pg_temp.expect((select to_jsonb(count(*)) from public.note_dots_operations where operation_id = :'old_revision'), '0', 'expired operation cleaned up');
select pg_temp.expect((select to_jsonb(count(*)) from public.note_dots_active_enrollments), '0', 'removed row is outside active enrollment list');
set role authenticated;
\set rejoin '{"action":"join","sizes":["large-72"],"consentRevision":"note-dots-v6","expectedVersion":2}'
select pg_temp.expect(public.note_dots_enrollment()->'row', :'removed', 'cancel and reload preserve confirmed removal');
select public.note_dots_issue(:'rejoin')->>'operationId' as rejoin_ticket \gset
select pg_temp.expect(public.note_dots_apply(:'rejoin_ticket', :'rejoin')->'row',
  '{"sizes":["large-72"],"version":3,"consentRevision":"note-dots-v6"}',
  'explicit nonempty rejoin advances the retained version');
reset role;
select pg_temp.expect((select to_jsonb(count(*)) from public.note_dots_active_enrollments), '1', 'rejoined row is active');
set role authenticated;
select public.delete_my_account();
reset role;
select pg_temp.expect((select to_jsonb(count(*)) from public.note_dots_enrollments), '0', 'deletion cascades enrollments');
select pg_temp.expect((select to_jsonb(count(*)) from public.note_dots_operations), '0', 'deletion cascades operation receipts');
