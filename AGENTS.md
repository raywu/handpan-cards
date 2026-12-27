# Agent entry point

Read [CLAUDE.md](CLAUDE.md) for the existing project requirements, verified
instrument conventions, generated-source rules and DEV branch model. These
project rules apply regardless of agent. Read [tests/CONTRACT.md](tests/CONTRACT.md)
before adding or changing tests.

For UI/copy/localization, layout, input/focus/navigation, browser harness,
printing or release-verification work, consult the shared
[browser validation runbook](docs/testing/browser.md) during planning and use it
to select checks, schedule browser access and report evidence. Do not infer
browser success from an exit code without checking that required tests ran.

Use a workstream plan with file-owned lanes, independent engineering review and
design review where relevant before implementation. Parallel editors use
separate worktrees; host browser jobs are serialized by the integrator. Final
review is independent of the author, findings are addressed, and full `validate`
must pass at the exact final head before dev integration. Verify the actual
served DEV revision and affected behavior after integration. Never merge into
`main` without the owner's explicit consent.

On “check in”, verify current workstream status, then interview the owner about
unresolved decisions and blockers, one question per item with the recommendation
first. Reuse settled answers, record new ones in the workstream plan, and continue
independent authorized work while waiting. A check-in is not a main-merge grant.

Send the owner a notification when the required plan reviews pass, when
implementation is complete and verified at the requested release target, or
when a decision, approval, or missing information requires their input.
Link to the reviewed plan or verified result when available. A review-pass
notification is an update. When the last required plan review passes, record
the lane as ready with its first executable step, send the notification, and
start that step in the same turn if it is already authorized; otherwise ask
for the build go. Record the started action or its blocker.

When the owner asks to track a multi-step outcome as a goal, keep the goal
active until the requested delivery and verification are complete. Check-ins
and completed slices are progress updates. Continue with the next authorized
action after sending them.

For each active multi-step execution goal in Codex, register its lanes in
`.context/codex-workstreams/$CODEX_THREAD_ID.json` in the primary checkout when
the work starts. Use a JSON object keyed by lane name. Each lane has a `state`
(`ready`, `blocked`, `waiting`, `paused` or `complete`), a `revision` that is the
full lowercase hex commit SHA (40 or 64 characters), and nonempty `finish_line`,
`worktree` and `next_action` strings.
Update the ledger when the next action changes, including after reviews pass.
Use `ready` when authorized work is available and `waiting` while a running
dependency needs monitoring. Use `blocked` for a concrete blocker and name
the condition that clears it in `next_action`. Use `paused` for an owner pause
or planning-only request and `complete` once the finish line is verified.
The ledger records approvals already given. It grants no approvals itself.

Sweep the active workstreams after a review, milestone, check-in, or a new
wait, and before the final response:

- Keep Linear current when a tracked milestone, blocker or release status
  changes. Check GitHub, CI and the served target for delivery evidence.
  Use the workstream ledger for branch, worktree and execution state.
- Record each lane's finish line, last verified revision, and next executable
  action in its plan. Include the branch or worktree needed to resume.
- Dispatch independent ready actions before waiting. Confirm prerequisites,
  current job ownership, and any shared lease before dispatch. Track each
  running review, CI job, or deployment and resume the lane when it clears.
  A blocker in one lane leaves the other authorized lanes active.
- Report intermediate milestones through commentary or notifications and
  continue working. Use the final response when the requested finish lines
  are met, the owner asks to stop, or every remaining lane has a concrete
  blocker. Identify each blocker and the exact action that resumes the lane.

Treat every check-in as a checkpoint in the owner's active goals. Start
with a fresh Linear read for the relevant issues, statuses, priorities and
dependencies before reading the local ledger or checking GitHub. Re-read
each goal's finish line, verify current evidence and identify the next
authorized action.

Before reporting the check-in, write and verify a dated update on each
active Linear issue in scope. Record the latest verified result, any
blocker and the next action. Include a brief update when the status is
unchanged, and change status or labels only when the evidence warrants
it. Use one update per issue per check-in. If Linear is unavailable,
record the pending reads and writes in the ledger, disclose the outage,
and reconcile in Linear when access returns.

Report progress in commentary, then execute those actions in the same turn.
While reviews, CI or deployments run, advance independent lanes or monitor the
dependency and resume as soon as it clears. Keep going until the finish lines
are verified, the owner asks to pause, or every remaining lane has a concrete
blocker.

Ask the owner about unresolved decisions or approvals that block progress, one
question per item with the recommendation first. Reuse settled answers, record
new ones in the plan and ledger, and continue independent work while waiting.
All existing release gates apply, including explicit consent to merge to
`main`.

Saved-variants performance is gated by the SV-PG e2e test plus owner phone QA (owner, 2026-10-27). Do not build frame-timing, rAF A-B-A or profiler infrastructure; see docs/plans/2026-10-26-saved-variants-selection-performance.md.

## Offline check-in procedure

Only the integrator maintains sweep evidence. At session start, each check-in,
owner input, milestone, new wait and before any final or turn-ending question,
honor owner stops and pauses immediately in scope. Preserve remaining work.
Complete the manual sweep even when the offline check passes. Neither a plan,
a checker result, a reservation nor an automated reminder grants approval.

1. Reopen current owner messages and paged Linear issues, assignments, open
   refs, plans, lifecycle and dependencies before local state and GitHub.
   Compare page IDs, cursors and counts to actual responses independently of
   answers. Include every active issue and check-in exception, unlabeled or
   multiple decisions, local work, setup, access attempts, QA and mismatches.
   Exclude reserved records from pickup. Carry unresolved refs until verified
   closure. Check actual heads, CI, leases, running jobs and served revisions.
   Observe assignment restrictions, set labels first and verify one dated
   update per active issue per check-in. On outage disclose it, track pending
   reads and queue intended writes in primary .context/linear-pending.jsonl.
   Replay oldest first with lifecycle deduplication and readback. Hold dependent
   claims while continuing independent work.
2. Lead with blockers by impact. Alert immediately with evidence and clearing
   action or scoping status before unrelated work. An immediate question serves
   as its alert. Record one decision-open ref and recommendation per action.
   Name the replacement before closing a stale ref. Keep the label until the
   last ref closes. Verify any nongate resolution without an answer.
3. Reconcile each answer separately against the original owner words, exact
   action, target and revision, latest holds, prerequisites and unused grant.
   Quote it in plan and closure. Never retry denial, infer consent or reuse
   consumed answers. Clarify ambiguity. Under AFK record reversible routine
   decisions and reasons. Honor only exact applicable grants and pre-approvals,
   never prohibited actions. Park gated asks only during independent work.
4. Start every eligible successor before waiting. Recheck authority, job
   history, ownership, capacity and leases externally immediately before claim
   and launch. Monitor non-waking jobs in turn. Poll CI at most once per minute
   for up to 30 minutes by default. Apply review timeout separately. Verify the
   wake or record timeout pickup. Only affected dependents wait on a blocker.
5. Use the [v1 contract](tests/fixtures/codex_sweep_v1/contract.md) and its
   schema for private 0600 files. Keep the lane map and one sibling
   `<thread>.sweep.json` in primary .context/codex-workstreams. Rebuild missing
   or legacy evidence manually from authoritative records, preserving the
   original ledger. Keep secrets and transcripts out. Under an exclusive
   advisory flock on the primary .context directory compare generation and
   both raw digests, advance generation, fsync private same-directory
   exclusive temporary files, replace ledger then snapshot with ledger digest,
   fsync directories and reread. Release before external calls. On contention,
   mismatch, oversize or torn state reload and reconcile before proceeding.
6. Initialize primary .context/codex-reservations only after reconciling all
   live threads. Use `python3 tools/check_codex_sweep.py claim --request "$REQUEST"`
   with independently verified current CODEX_THREAD_ID and CODEX_TURN_ID
   from the host. Both are required. Supply the absolute
   primary workstream path `<thread>.request.json`. Only the first durable
   claimant with verified authority and matching current token may dispatch
   once. Verify actual launch externally and record job via `started`, then
   outcome via `finish` with refreshed request. Success proof must attest the
   lane finish line. Use `recover` only after verifying launch or both no-start
   and dispatcher death. Recheck authority before using a rotated token.
   Preserve all replay barriers. Missing records, unknown outcome or
   persistence error hold dispatch.
7. Run `python3 tools/check_codex_sweep.py --thread "$THREAD" --turn "$TURN" --cycle "$CYCLE"`
   with independently verified current IDs. Exit 2 requires reconciliation.
   Exit 1 stays pending. Exit 0 still requires manual verification. A fresh
   check-in starts a new cycle for open questions. Resume interrupted batches
   in their original cycle. Ask one clear question per actionable item with
   recommendation first and consequences, topics up to 12 characters and
   choices up to five words. Batch at most three independent questions and
   ask phase gates singly. Save sending before calling. Verify actual native
   presentation, rendered fallback or matching owner reply against history.
   Submission acceptance alone stays uncertain. Recover missing evidence
   before retrying. If history is unavailable alert by topic and request only
   delivery confirmation or the answer. Retry only confirmed undelivered
   items. Resume dispatch and reconciliation between batches. List scoped,
   superseded and parked items. Distinguish awaiting answers from missed asks.
   Claim no input needed only after verifying an empty decision inventory.

The synthetic Stop adapter stays disabled. Preserve existing guards. Activation
requires separate explicit approval, reliable host identity and stop precedence,
and a verified single continuation across guards.
