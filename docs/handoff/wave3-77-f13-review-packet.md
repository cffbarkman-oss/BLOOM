# Wave 3 — 77: F13 independent review packet

Date: 2026-12-05

Branch `build/wave3-2026-12`, starting `2727583` (prompt 76); clean at entry.
Read the [handoff index](INDEX.md), relevant wave-2 and wave-3 handoffs,
audit status and review, registry and frontier design/kit contracts.
Coordinated parallel authorship within this session used disjoint files.
No Git writes; runner owns the single commit (`Prompt: wave3-77`) and push.

## Steps completed

1. [Attack-surface inventory](../review/attack-surface.md): generated
   from the compiled API registry (169 routes), checked CLI command
   catalog, workspace manifests, source AST, scripts and CI. Route
   scope/auth, environment names (24), executable entry points, direct
   filesystem sinks and path origins, SQL schema/migration files,
   literal network authorities and dynamic transport boundaries, parser
   symbols/primitives and wire contracts. Source locations are local
   evidence, not an assertion of deployed reachability. Symbolic paths,
   configurable destinations, injected ports and dynamically resolved
   host behavior are explicitly unknown; the static discovery index
   is not an exhaustive semantic call graph or runtime I/O trace.
   The offline gate compares generated content and requires env
   purpose/unset documentation. Synthetic selftests pin new-route and
   new-env drift, common access forms and unresolved dynamic runtime
   env keys, filesystem alias/rename extraction, and URL authority
   handling without values or URL queries.
2. Six [data-flow documents](../review/data-flows/), for
   [ingest](../review/data-flows/ingest.md),
   [API](../review/data-flows/api.md),
   [social](../review/data-flows/social.md),
   [support](../review/data-flows/support.md),
   [market](../review/data-flows/market.md) and
   [paper](../review/data-flows/paper.md). Each has a Mermaid diagram,
   trust boundaries, inputs, stores, outputs, evidence links and
   explicit qualification limits.
3. [Threat model](../review/threat-model.md): 11 trust boundaries,
   all six STRIDE categories for each, concrete source/regression
   references, existing controls and residual risks.
4. [Frontier seams](../review/frontier-seams.md): all 80 registered
   source/script paths mapped to interface, denial, withheld data or
   qualification seam; 284 registry markers including tests/scenarios
   remain canonical. Prompt-57 F1/F3/F4/F5 contract kit evidence and
   pending/vector-needed obligations are distinguished from acceptance.
5. [Known gaps](../review/known-gaps.md): all 53 unresolved audit IDs
   (canonical [OPEN](../audit/OPEN.md) with individual disposition,
   recorded commit or unknown, evidence and residual), F16, F17,
   harden findings, verification verdicts from prompts 48–56 and
   later open policy/qualification decisions. Historical STOPs are
   retained as such, not silently upgraded to passing evidence.

## Files changed

- `docs/review/{attack-surface,threat-model,frontier-seams,known-gaps}.md`
  and six `docs/review/data-flows/*.md` documents.
- `scripts/review-surface.mjs` and `scripts/review-surface.synthetic.test.mjs`.
- `scripts/check-all.mjs`, `docs/verification.json`, regenerated
  `docs/verification.md`, `docs/env.md` (existing host/CI/test variables),
  and `docs/privacy-data-map.md` (new source-only generator classified
  as nonstore; no user records or environment values are read).
- This handoff and regenerated `docs/handoff/INDEX.md`.

## Audit disposition, frontier TODOs and STOP notes

No audit remediation was assigned, implemented, or newly closed in
this documentation/gate prompt. Every prior disposition, reason
and commit reference remains unchanged from `2727583` in
[OPEN](../audit/OPEN.md), [findings](../audit/findings.json),
[FIX-STATUS](../audit/FIX-STATUS.md) and [WAVE2-STATUS](../audit/WAVE2-STATUS.md).
The known-gaps document accounts for the complete unresolved set.
AUD-016/F17 (`571d010` KEEP) and the F16 residuals remain with frontier
review; no request for protected or money-path implementation is
needed to document them. No new frontier markers or TODO tests are
required by the inventory. Existing open TODO links:
[registry](../frontier-todos.md), [seams](../review/frontier-seams.md),
[known gaps](../review/known-gaps.md) and [contract kits](../frontier-contract-kits.md).
No tests weakened, deleted, skipped, or given new expectations.

No STOP condition for the packet: claims are linked to local code/test
evidence or explicitly marked unverified, unknown, pending or open.
In particular, no assertion of independent F13 approval, production
security, live provider qualification, distributed durability or
financial authority is made. Code written, tests passing, independent
review and production readiness remain distinct. Protected files,
regions, audit status, applications, provider behaviors, transaction
and money paths are untouched.

## Verification

Baseline from [prompt 76](wave3-76-ingest-replay-tooling.md).
No workspace runtime registrations changed. Three separate offline
script tests were added to the documentation selftest gate.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,686 / 3,551 / 135 / 0 | 3,686 / 3,551 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Review surface script selftests | 0 / 0 / 0 / 0 | 3 / 3 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 52/52 | 53/53 |

Exact runner verify command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Initial full verification passed workspace/system and E2E, then the
secret scanner flagged an ordinary support-flow prose line. Clarified
the sentence; scanner and allowlist unchanged. Standalone secret scan
passed. The standalone privacy inventory gate also identified the new
generator evidence site; registered it as a source-only nonstore.

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build and typecheck passed; workspace and system counts above
were confirmed by the runtime summaries. All 19 offline E2E steps and
all 53 aggregate gates passed, including the new review-surface gate
and three script selftests. Secret scan, protected-regions, frontier
boundary, audit regressions, privacy data map and OpenAPI all passed.
The frontier registry contains 284 markers; the privacy inventory
contains 41 groups and 434 reviewed storage-evidence files.

The runner independently re-verifies and owns the single commit/push.
