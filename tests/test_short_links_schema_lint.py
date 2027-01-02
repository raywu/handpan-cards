import hashlib
import os
import re
import unittest

from tests.paths import ROOT

SQL_DIR = os.path.join(ROOT, "tools", "sync")
SHORT = os.path.join(SQL_DIR, "short-links.sql")
SCHEMA = os.path.join(SQL_DIR, "schema.sql")

TABLES = ("short_links", "short_link_config", "short_link_budget", "short_link_scale_kills")
API_ROLES = ("public", "anon", "authenticated", "service_role")
GRANTEES = {
    "short_link_put": "service_role",
    "short_link_delete": "service_role",
    "short_link_resolve": "service_role",
    "short_link_status": "service_role",
    "short_link_scale_put": "authenticated",
    "short_link_scale_delete": "authenticated",
    "short_link_takedown": None,
}
ACCOUNT = ("short_link_scale_put", "short_link_scale_delete")

# sha256 of main's push_scales body at 15d59700, whitespace-collapsed and lower-cased (plan D17, W3): the
# accepted-branch edit may add the declare line, the two `returning` clauses, the insert branch's
# `v_dat := null` and the reply key, and nothing else.
MAIN_PUSH_SCALES_SHA256 = "88899e0da329a3219ed83416b60fb537eb1b4df14240c73cab20e2aff1262a71"


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def norm(text):
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text).lower().strip()


def sql():
    return norm(read(SHORT))


def body(fn, text=None):
    text = sql() if text is None else text
    m = re.search(r"create or replace function public\.%s\(.*?\$\$;" % fn, text)
    assert m, fn
    return m.group(0)


def push_scales_raw(path):
    m = re.search(r"create or replace function public\.push_scales\(rows jsonb\).*?\n\$\$;\n", read(path), re.S)
    assert m, path
    return m.group(0)


def unwrap(text):
    text = re.sub(r"\s+", " ", re.sub(r"--[^\n]*", "", text)).lower().strip()
    return text


def main_body_from_new(new_body):
    out = unwrap(new_body)
    out = out.replace("v_dat timestamptz; ", "", 1)
    out = out.replace("v_dat := null; ", "")
    out = out.replace(" returning deleted_at into v_dat", "")
    out = out.replace(", 'deleted_at', v_dat)", ")")
    return out


class ShortLinksSchemaLintTest(unittest.TestCase):
    def test_four_tables_enable_row_level_security_with_no_policy(self):
        text = sql()
        for table in TABLES:
            self.assertRegex(text, r"alter table public\.%s enable row level security" % table, table)
        self.assertNotIn("create policy", text)

    def test_no_api_role_holds_a_table_privilege(self):
        text = sql()
        for table in TABLES:
            self.assertRegex(
                text, r"revoke all on table public\.%s from public, anon, authenticated, service_role;" % table, table)
        self.assertNotRegex(text, r"grant [^;]*\bon (table )?public\.short_link")

    def test_owner_foreign_keys_and_checks(self):
        text = sql()
        links = re.search(r"create table if not exists public\.short_links \(.*?\);", text).group(0)
        self.assertRegex(links, r"owner_id uuid references auth\.users on delete set null")
        self.assertNotIn("on delete cascade", links)
        kills = re.search(r"create table if not exists public\.short_link_scale_kills \(.*?\);", text).group(0)
        self.assertIn("references auth.users on delete cascade", kills)
        self.assertIn("primary key (owner_id, scale_id)", kills)
        self.assertIn("check ((deleted_at is null) = (payload is not null))", links)
        self.assertIn("char_length(payload) <= 4096", links)
        self.assertIn("id ~ '^[0-9a-hjkmnp-tv-z]{16}$'", links)

    def test_exactly_seven_short_link_functions(self):
        names = re.findall(r"create or replace function public\.(short_link_\w+)\(", sql())
        self.assertEqual(sorted(names), sorted(GRANTEES))

    def test_every_function_is_a_volatile_definer_with_an_empty_search_path(self):
        text = sql()
        for fn in GRANTEES:
            b = body(fn, text)
            self.assertIn("security definer", b, fn)
            self.assertIn("set search_path = ''", b, fn)
            self.assertIn(" volatile ", b, fn)
            self.assertNotRegex(b, r"\b(stable|immutable)\b", fn)

    def test_every_function_revokes_all_api_roles_then_grants_exactly_one(self):
        text = sql()
        for fn, grantee in GRANTEES.items():
            self.assertRegex(
                text,
                r"revoke execute on function public\.%s\([^)]*\) from public, anon, authenticated, service_role;" % fn,
                fn)
            grants = re.findall(r"grant execute on function public\.%s\([^)]*\) to ([a-z_, ]+);" % fn, text)
            self.assertEqual(grants, [grantee] if grantee else [], fn)

    def test_account_functions_raise_without_a_user_and_take_the_scale_lock_first(self):
        text = sql()
        lock = "perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_scale::text, 0));"
        for fn in ACCOUNT:
            b = body(fn, text)
            self.assertIn("if v_uid is null then raise exception 'not authenticated'; end if; " + lock, b, fn)

    def test_saved_scales_is_read_only_where_the_plan_allows(self):
        text = sql()
        head = text[: text.index("create or replace function public.push_scales")]
        for fn in GRANTEES:
            n = len(re.findall(r"(?:from|join) public\.saved_scales", body(fn, head)))
            expected = {"short_link_scale_put": 2, "short_link_scale_delete": 1}.get(fn, 0)
            self.assertEqual(n, expected, fn)
        self.assertNotRegex(head, r"(insert into|update|delete from) public\.saved_scales")

    def test_delete_check_and_kill_evidence_use_deleted_at_never_rev(self):
        text = sql()
        for fn in ACCOUNT:
            self.assertNotRegex(body(fn, text), r"\brev\b", fn)
        put = body("short_link_scale_put", text)
        self.assertIn("k.saved_deleted_at = v_sav.deleted_at", put)
        self.assertIn("public.short_link_scale_kills k", put)
        delete = body("short_link_scale_delete", text)
        self.assertIn("p_deleted_at is distinct from v_sav.deleted_at", delete)

    def test_adoption_is_one_conditional_update_returning(self):
        put = body("short_link_scale_put")
        claim = re.search(r"update public\.short_links set owner_id = v_uid, scale_id = p_scale, attached_at = "
                          r"coalesce\(attached_at, now\(\)\) where (.*?) returning id into v_hit;", put)
        self.assertIsNotNone(claim)
        where = claim.group(1)
        self.assertIn("secret_hash = v_hash", where)
        self.assertIn("deleted_at is null", where)
        self.assertIn("(owner_id is null or (owner_id = v_uid and scale_id = p_scale))", where)
        before = put[: claim.start()]
        self.assertNotRegex(before[before.rfind("for v_item"):], r"from public\.short_links")

    def test_probe_checks_breaker_and_global_counter_before_any_reservation(self):
        put = body("short_link_scale_put")
        probe = put[put.index("if v_probe then"):]
        first_write = probe.index("insert into public.short_links")
        gate = probe[:first_write]
        self.assertIn("if not v_cfg.issue_open then return jsonb_build_object('state', 'limit')", gate)
        self.assertIn("values (v_day, 'global', 'create', v_abs)", gate)
        self.assertIn("set cap_hit_on = v_day", gate)
        self.assertIn("where b.n + v_abs <= v_cfg.daily_cap", gate)
        self.assertIn("on conflict (id) do nothing", probe[first_write:])

    def test_secret_hash_uses_the_frozen_encoding(self):
        text = sql()
        self.assertIn("encode(sha256(convert_to(v_item ->> 'secret', 'utf8')), 'hex')", text)
        self.assertNotIn("decode(", body("short_link_put", text))
        self.assertNotRegex(text, r"sha256\(decode\(")

    def test_push_scales_copy_is_byte_identical_to_schema_sql(self):
        self.assertTrue(read(SHORT).endswith(push_scales_raw(SCHEMA)))
        self.assertEqual(push_scales_raw(SHORT), push_scales_raw(SCHEMA))

    def test_push_scales_differs_from_main_only_in_the_accepted_branch(self):
        new = push_scales_raw(SCHEMA)
        reply = main_body_from_new(new)
        self.assertEqual(hashlib.sha256(reply.encode()).hexdigest(), MAIN_PUSH_SCALES_SHA256)
        self.assertEqual(new.count("returning deleted_at into v_dat"), 2)
        self.assertEqual(unwrap(new).count("'deleted_at', v_dat)"), 2)

    def test_push_scales_keeps_main_grants(self):
        text = norm(read(SCHEMA))
        self.assertIn("revoke execute on function public.push_scales(jsonb) from public, anon;", text)
        self.assertIn("grant execute on function public.push_scales(jsonb) to authenticated;", text)


if __name__ == "__main__":
    unittest.main()
