# hpt-short-links Worker

Device-path short links (plan `docs/plans/2026-12-25-short-links-updating.md`, section 7, rule IR-WORKER).
Routes `PUT /api/l/<id>`, `POST /api/l/<id>/delete`, `GET|HEAD /api/l/<id>`, `GET /api/l/_status`; the
handler is the pure `handle(request, env, deps)` in `src/handler.js`, the store is `src/store-supabase.js`
(the four service RPCs only, never an account RPC).

- Wrangler is pinned: `npx wrangler@4.177.0` (the registry's latest on 2026-12-31; not installed locally, so the
  `unsafe.bindings` rate-limit syntax in `wrangler.toml` is unverified until the first `--dry-run`). Nothing here deploys by itself; every `wrangler secret put` and
  `wrangler deploy` is a gated owner action (G5, G10, G11).
- `SUPABASE_URL` in `wrangler.toml` holds the two project-ref placeholders until G4/G9 names them; the
  Worker refuses nothing on a placeholder, so replace them in the same PR as the gate.
- `src/engine.gen.js` and `src/engine-hash.gen.js` are generated: `python3 tools/build_short_links_engine.py`
  (`--check` fails on drift). A change to `engine.gen.js` needs "Worker redeploy required" in its PR.
- Dry run: `npx wrangler@4.177.0 deploy --dry-run --outdir <tmp> --env dev`; record the bundle SHA-256.
- Secret-key rotation: create the new key, gated `wrangler secret put`, revoke the old one.
- The first `--dry-run` must also confirm the three rate-limit bindings (`RL_PUT`, `RL_DELETE`, `RL_RESOLVE`) exist in the
  bundle: `limited()` in `src/handler.js` fails open when a binding is missing, so a misnamed binding disables the limit silently.
