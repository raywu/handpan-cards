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

\if :{?upgrade_seed}
insert into auth.users values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');
select public.note_dots_set_intake(true, 'note-dots-upgrade-fixture');
set role authenticated;
set "request.jwt.claim.sub" = '11111111-1111-4111-8111-111111111111';
\set upgrade_join '{"action":"join","sizes":["large-72"],"consentRevision":"note-dots-upgrade-fixture","expectedVersion":null}'
select public.note_dots_issue(:'upgrade_join')->>'operationId' as before_upgrade \gset
select pg_temp.expect(public.note_dots_apply(:'before_upgrade', :'upgrade_join')->'kind',
  '"saved"', 'incumbent creates completed v5 ticket before upgrade');
set "request.jwt.claim.sub" = '22222222-2222-4222-8222-222222222222';
select pg_temp.expect(public.note_dots_issue(:'upgrade_join')->'kind', '"issued"',
  'incumbent creates pending v5 ticket before upgrade');
\elif :{?upgrade_verify}
\set upgrade_join '{"action":"join","sizes":["large-72"],"consentRevision":"note-dots-upgrade-fixture","expectedVersion":null}'
select operation_id as completed_upgrade from public.note_dots_operations where result is not null \gset
select operation_id as pending_upgrade from public.note_dots_operations where result is null \gset
set role authenticated;
set "request.jwt.claim.sub" = '11111111-1111-4111-8111-111111111111';
select pg_temp.expect(public.note_dots_enrollment_country(),
  '{"kind":"ready","open":true,"consentRevision":"note-dots-upgrade-fixture","countryRequired":false,"countryDisclosureRevision":"note-dots-country-v1","row":{"sizes":["large-72"],"version":1,"consentRevision":"note-dots-upgrade-fixture","countryCode":null,"countryDisclosureRevision":null}}',
  'upgrade preserves existing intake and legacy enrollment');
reset role;
select public.note_dots_set_country_required(true);
set role authenticated;
select pg_temp.expect(public.note_dots_receipt(:'completed_upgrade'),
  '{"kind":"saved","row":{"sizes":["large-72"],"version":1,"consentRevision":"note-dots-upgrade-fixture"}}',
  'real incumbent operation receipt survives upgrade and cutover');
select pg_temp.expect(public.note_dots_apply(:'completed_upgrade', :'upgrade_join'),
  '{"kind":"saved","row":{"sizes":["large-72"],"version":1,"consentRevision":"note-dots-upgrade-fixture"}}',
  'real incumbent operation replay survives upgrade and cutover');
set "request.jwt.claim.sub" = '22222222-2222-4222-8222-222222222222';
select pg_temp.expect(public.note_dots_apply(:'pending_upgrade', :'upgrade_join'), '{"kind":"invalid-country"}',
  'real incumbent pending operation cannot write after upgrade and cutover');
select pg_temp.expect(public.note_dots_enrollment_country()->'row', 'null', 'real pending v5 operation leaves no row');
\else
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

insert into auth.users values
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
\set country_owner 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
\set legacy_owner 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
\set pending_owner 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
\set country_read '{"kind":"ready","row":null,"consentRevision":"note-dots-v6","open":true,"countryDisclosureRevision":"note-dots-country-v1","countryRequired":false}'
\set legacy_join '{"action":"join","sizes":["compact-24"],"consentRevision":"note-dots-v6","expectedVersion":null}'
\set legacy_row '{"sizes":["compact-24"],"version":1,"consentRevision":"note-dots-v6"}'
\set legacy_edit '{"action":"edit","sizes":["large-72"],"consentRevision":"note-dots-v6","expectedVersion":1}'
\set legacy_edited '{"sizes":["large-72"],"version":2,"consentRevision":"note-dots-v6"}'
\set legacy_leave '{"action":"edit","sizes":[],"consentRevision":"note-dots-v6","expectedVersion":2}'
\set country_join '{"action":"join","sizes":["compact-24"],"consentRevision":"note-dots-v6","expectedVersion":null,"countryCode":"US","countryDisclosureRevision":"note-dots-country-v1"}'
\set country_edit '{"action":"edit","sizes":["large-72"],"consentRevision":"note-dots-v6","expectedVersion":2,"countryCode":"JP","countryDisclosureRevision":"note-dots-country-v1"}'
\set country_edited '{"sizes":["large-72"],"version":3,"consentRevision":"note-dots-v6","countryCode":"JP","countryDisclosureRevision":"note-dots-country-v1"}'
\set country_leave '{"action":"edit","sizes":[],"consentRevision":"note-dots-v6","expectedVersion":3,"countryCode":null,"countryDisclosureRevision":null}'
\set country_removed '{"sizes":[],"version":4,"consentRevision":"note-dots-v6","countryCode":null,"countryDisclosureRevision":null}'
\set country_rejoin '{"action":"join","sizes":["large-72"],"consentRevision":"note-dots-v6","expectedVersion":4,"countryCode":"AX","countryDisclosureRevision":"note-dots-country-v1"}'
\set invalid_country '{"kind":"invalid-country"}'

set role authenticated;
set "request.jwt.claim.sub" = :'legacy_owner';
select public.note_dots_issue(:'legacy_join')->>'operationId' as completed_legacy \gset
select pg_temp.expect(public.note_dots_apply(:'completed_legacy', :'legacy_join')->'row', :'legacy_row', 'v5 pre-cutover join has exactly three row keys');
select public.note_dots_issue(:'legacy_edit')->>'operationId' as legacy_edit_ticket \gset
select pg_temp.expect(public.note_dots_apply(:'legacy_edit_ticket', :'legacy_edit')->'row', :'legacy_edited', 'v5 pre-cutover legacy-null edit remains available');
select public.note_dots_issue(:'legacy_leave')->>'operationId' as legacy_leave_ticket \gset
set "request.jwt.claim.sub" = :'pending_owner';
select public.note_dots_issue(:'legacy_join')->>'operationId' as drafted_v5 \gset
reset role;
-- An operation persisted by the incumbent contains only the three v5 result keys.
update public.note_dots_operations set result = :'legacy_edited' where operation_id = :'legacy_edit_ticket';

set role authenticated;
set "request.jwt.claim.sub" = :'country_owner';
select pg_temp.expect(public.note_dots_enrollment_country(), :'country_read', 'country capability and pre-cutover ready envelope');

select pg_temp.expect(to_jsonb(has_function_privilege('anon', 'public.note_dots_enrollment_country()', 'EXECUTE')
  or has_function_privilege('anon', 'public.note_dots_issue_country(jsonb)', 'EXECUTE')
  or has_function_privilege('anon', 'public.note_dots_apply_country(uuid,jsonb)', 'EXECUTE')
  or has_function_privilege('anon', 'public.note_dots_receipt_country(uuid)', 'EXECUTE')),
  'false', 'anonymous role cannot execute country RPCs');
select pg_temp.expect(to_jsonb(has_function_privilege('authenticated', 'public.note_dots_set_country_required(boolean)', 'EXECUTE')
  or has_function_privilege('authenticated', 'public.note_dots_canonical_row(uuid)', 'EXECUTE')
  or has_function_privilege('authenticated', 'public.note_dots_apply_operation(uuid,jsonb,boolean)', 'EXECUTE')
  or has_table_privilege('authenticated', 'public.note_dots_enrollments', 'SELECT,INSERT,UPDATE,DELETE')
  or has_table_privilege('authenticated', 'public.note_dots_active_enrollments', 'SELECT')
  or has_table_privilege('authenticated', 'public.note_dots_operations', 'SELECT,INSERT,UPDATE,DELETE')
  or has_table_privilege('authenticated', 'public.note_dots_intake', 'SELECT,INSERT,UPDATE,DELETE')),
  'false', 'members cannot access private functions, cutoff or stored data directly');

select pg_temp.expect(public.note_dots_issue_country(:'country_join'::jsonb || '{"countryCode":"ZZ"}'), :'invalid_country', 'country membership rejects unassigned uppercase codes');
select pg_temp.expect(public.note_dots_issue_country(:'country_join'::jsonb || '{"countryCode":"us"}'), :'invalid_country', 'country code must be uppercase');
select pg_temp.expect(public.note_dots_issue_country(:'country_join'::jsonb || '{"countryCode":" US"}'), :'invalid_country', 'country code cannot include whitespace');
select pg_temp.expect(public.note_dots_issue_country(:'country_join'::jsonb || '{"countryCode":["US"]}'), :'invalid_country', 'country code must be a JSON string');
select pg_temp.expect(public.note_dots_issue_country(:'country_join'::jsonb || '{"countryCode":null}'), :'invalid_country', 'nonempty saves require country even before cutover');
select pg_temp.expect(public.note_dots_issue_country(:'country_join'::jsonb - 'countryCode')->'kind', '"invalid"', 'country request includes six keys');
select pg_temp.expect(public.note_dots_issue(:'country_join')->'kind', '"invalid"', 'v5 rejects country request keys');
select pg_temp.expect(public.note_dots_issue_country(:'country_join'::jsonb || '{"countryDisclosureRevision":"previous"}'),
  '{"kind":"stale-country-disclosure","countryDisclosureRevision":"note-dots-country-v1"}', 'stale country disclosure is typed');
select pg_temp.expect(public.note_dots_issue_country(:'country_join'::jsonb || '{"consentRevision":"previous"}'),
  '{"kind":"stale-consent","consentRevision":"note-dots-v6"}', 'stale base consent retains v5 envelope');
select pg_temp.expect(public.note_dots_enrollment_country()->'row', 'null', 'typed refusals preserve missing enrollment');
reset role;
select pg_temp.expect((select to_jsonb(count(*)) from public.note_dots_operations where user_id = :'country_owner'),
  '0', 'invalid country and disclosure create no operation records');
set role authenticated;
select public.note_dots_issue(:'legacy_join')->>'operationId' as legacy_for_country \gset
select public.note_dots_issue_country(:'country_join')->>'operationId' as country_ticket \gset
select pg_temp.expect(public.note_dots_apply_country(:'legacy_for_country', :'country_join')->'kind', '"invalid"', 'country apply rejects v5 ticket');
select pg_temp.expect(public.note_dots_apply(:'country_ticket', :'legacy_join')->'kind', '"invalid"', 'v5 apply rejects country ticket');
select pg_temp.expect(public.note_dots_apply_country(:'country_ticket', :'country_join'::jsonb || '{"countryCode":"JP"}')->'kind', '"invalid"', 'country ticket binds the original country');

select pg_temp.expect(public.note_dots_apply_country(:'country_ticket', :'country_join'::jsonb || '{"countryCode":"ZZ"}'),
  :'invalid_country', 'apply checks country membership and leaves its ticket usable');
select pg_temp.expect(public.note_dots_apply_country(:'country_ticket', :'country_join'::jsonb || '{"countryDisclosureRevision":"previous"}'),
  '{"kind":"stale-country-disclosure","countryDisclosureRevision":"note-dots-country-v1"}', 'apply checks country disclosure and leaves its ticket usable');
set "request.jwt.claim.sub" = :'pending_owner';
select pg_temp.expect(public.note_dots_apply_country(:'country_ticket', :'country_join')->'kind', '"expired"', 'country apply is owner scoped');
set "request.jwt.claim.sub" = :'country_owner';
select pg_temp.expect(public.note_dots_apply_country(:'country_ticket', :'country_join')->'row',
  '{"sizes":["compact-24"],"version":1,"consentRevision":"note-dots-v6","countryCode":"US","countryDisclosureRevision":"note-dots-country-v1"}', 'country join stores code and disclosure');
select pg_temp.expect(public.note_dots_receipt(:'country_ticket')->'kind', '"uncertain"', 'v5 receipt cannot see country ticket');
set "request.jwt.claim.sub" = :'pending_owner';
select pg_temp.expect(public.note_dots_receipt_country(:'country_ticket')->'kind', '"uncertain"', 'country receipt is owner scoped');
select pg_temp.expect(public.note_dots_enrollment_country()->'row', 'null', 'country read is owner scoped');

reset role;
select public.note_dots_set_country_required(true);
set role authenticated;
select pg_temp.expect(public.note_dots_enrollment_country()->'countryRequired', 'true', 'country read reports enforcement');
select pg_temp.expect(public.note_dots_apply(:'drafted_v5', :'legacy_join'), :'invalid_country', 'cutover refuses previously issued v5 join');
select pg_temp.expect(public.note_dots_issue(:'legacy_join'), :'invalid_country', 'cutover refuses newly issued v5 join');
set "request.jwt.claim.sub" = :'legacy_owner';
select pg_temp.expect(public.note_dots_enrollment_country()->'row',
  :'legacy_edited'::jsonb || '{"countryCode":null,"countryDisclosureRevision":null}', 'historical null country row remains readable');
select pg_temp.expect(public.note_dots_receipt(:'legacy_edit_ticket')->'row', :'legacy_edited', 'historical three-key v5 receipt survives cutover');
select pg_temp.expect(public.note_dots_apply(:'legacy_edit_ticket', :'legacy_edit')->'row', :'legacy_edited', 'historical three-key v5 replay survives cutover without second write');
select pg_temp.expect(public.note_dots_receipt_country(:'legacy_edit_ticket')->'kind', '"uncertain"', 'country receipt cannot see v5 ticket');
select pg_temp.expect(public.note_dots_issue(:'legacy_edit'::jsonb || '{"expectedVersion":2}'), :'invalid_country', 'cutover refuses v5 edit retaining sizes on null-country row');
select pg_temp.expect(public.note_dots_apply(:'legacy_leave_ticket', :'legacy_leave')->'kind', '"saved"', 'cutover allows previously issued v5 leave for legacy-null row');
select pg_temp.expect(public.note_dots_issue(:'legacy_join'::jsonb || '{"expectedVersion":3}'), :'invalid_country', 'cutover refuses v5 rejoin of removed row');

set "request.jwt.claim.sub" = :'country_owner';
select public.note_dots_issue(:'legacy_edit')->>'operationId' as retained_ticket \gset
select pg_temp.expect(public.note_dots_apply(:'retained_ticket', :'legacy_edit')->'row', :'legacy_edited', 'cutover v5 edit retains valid stored country with three-key row');
select pg_temp.expect(public.note_dots_enrollment_country()->'row',
  :'legacy_edited'::jsonb || '{"countryCode":"US","countryDisclosureRevision":"note-dots-country-v1"}', 'v5 edit preserves both stored country fields');
select pg_temp.expect(public.note_dots_receipt(:'retained_ticket')->'row', :'legacy_edited', 'v5 receipt for canonical snapshot returns three-key row');
select public.note_dots_issue_country(:'country_edit')->>'operationId' as country_edit_ticket \gset

select public.note_dots_issue_country(:'country_edit'::jsonb || '{"countryCode":"KR"}')->>'operationId' as country_edit_competitor \gset
select pg_temp.expect(public.note_dots_apply_country(:'country_edit_ticket', :'country_edit')->'row', :'country_edited', 'country-only edit advances version');
select pg_temp.expect(public.note_dots_apply(:'retained_ticket', :'legacy_edit')->'kind', '"conflict"', 'country-only edit supersedes completed v5 replay');
select pg_temp.expect(public.note_dots_receipt(:'retained_ticket')->'kind', '"conflict"', 'country-only edit supersedes completed v5 receipt');
select pg_temp.expect(public.note_dots_receipt_country(:'country_edit_ticket')->'row', :'country_edited', 'country receipt recovers exact lost acknowledgment');

select pg_temp.expect(public.note_dots_apply_country(:'country_edit_competitor', :'country_edit'::jsonb || '{"countryCode":"KR"}'),
  jsonb_build_object('kind', 'conflict', 'row', :'country_edited'::jsonb), 'stale country edit returns confirmed winning row');
select pg_temp.expect(public.note_dots_receipt_country(:'country_edit_competitor')->'kind', '"uncertain"', 'stale country attempt cannot claim a receipt');
select pg_temp.expect(public.note_dots_apply_country(:'country_edit_ticket', :'country_edit')->'row', :'country_edited', 'country replay does not write twice');
select public.note_dots_issue_country(:'country_leave')->>'operationId' as country_leave_ticket \gset
select pg_temp.expect(public.note_dots_apply_country(:'country_leave_ticket', :'country_leave')->'row', :'country_removed', 'country leave clears both fields and retains version');
select public.note_dots_issue_country(:'country_rejoin')->>'operationId' as country_rejoin_ticket \gset
select pg_temp.expect(public.note_dots_apply_country(:'country_rejoin_ticket', :'country_rejoin')->'row',
  '{"sizes":["large-72"],"version":5,"consentRevision":"note-dots-v6","countryCode":"AX","countryDisclosureRevision":"note-dots-country-v1"}', 'country rejoin accepts removed row and assigned AX code');
select public.note_dots_issue(:'legacy_leave'::jsonb || '{"expectedVersion":5}')->>'operationId' as country_v5_leave_ticket \gset
select pg_temp.expect(public.note_dots_apply(:'country_v5_leave_ticket', :'legacy_leave'::jsonb || '{"expectedVersion":5}')->'row',
  '{"sizes":[],"version":6,"consentRevision":"note-dots-v6"}', 'v5 leave returns a three-key tombstone');
select pg_temp.expect(public.note_dots_enrollment_country()->'row',
  '{"sizes":[],"version":6,"consentRevision":"note-dots-v6","countryCode":null,"countryDisclosureRevision":null}', 'v5 leave clears both stored country fields');
reset role;
select public.note_dots_set_country_required(false);
set role authenticated;
set "request.jwt.claim.sub" = :'pending_owner';
select public.note_dots_issue(:'legacy_join')->>'operationId' as rolled_back_ticket \gset
select pg_temp.expect(public.note_dots_apply(:'rolled_back_ticket', :'legacy_join')->'row', :'legacy_row',
  'explicit rollback reopens v5 join without country');
reset role;
\endif
