#!/usr/bin/env node
// Read-only export of public.short_links for the IR-RECOVERY restore path (plan section 6.9): id, payload,
// secret_hash, owner_id, scale_id and the timestamps, one JSON document on stdout. No budget, config or
// kill-evidence rows. Run by the owner after a prod write window (gated, G13 onwards); CI never runs it.
//   SHORT_LINKS_DB_URL   postgres connection string; it reaches psql only through PG* variables (pgenv.mjs)
import { spawnSync } from "node:child_process";
import { pgEnv } from "./pgenv.mjs";
import { redact } from "./redact.mjs";

const uri = process.env.SHORT_LINKS_DB_URL || "";
if (!uri) {
  console.error("SHORT_LINKS_DB_URL is required");
  process.exit(2);
}

const query = `begin read only;
select coalesce(jsonb_pretty(jsonb_agg(jsonb_build_object(
  'id', id, 'payload', payload, 'secret_hash', secret_hash, 'owner_id', owner_id, 'scale_id', scale_id,
  'attached_at', attached_at, 'created_at', created_at, 'updated_at', updated_at, 'deleted_at', deleted_at
) order by id)), '[]') from public.short_links;
commit;`;

const run = spawnSync("psql", ["-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], {
  env: { ...process.env, ...pgEnv(uri) },
  encoding: "utf8",
});
if (run.status !== 0) {
  console.error(redact(run.stderr || run.error || "psql failed", [uri]));
  process.exit(1);
}
process.stdout.write(run.stdout.replace(/^(BEGIN|COMMIT)\n/gm, ""));
