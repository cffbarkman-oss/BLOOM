# Wave 3 — 72: AstraSol synthetic v1 contract

Date: 2026-12-05 (Stockholm). Starting HEAD `3c4a604` on
`build/wave3-2026-12`, clean at entry. Runner owns the single commit
(`Prompt: wave3-72`) and push. No Git writes attempted.

## Steps completed

1. Added eight v1 request/response JSON Schema pairs and their shared offline
   vocabulary (17 assets), derived from the local contract definitions.
   Requests bind the exact research subject and capability. Strict parsers
   check versions, mandatory metadata, coverage relations, output states,
   explicit nulls and neutral wording. They return detached snapshots.
   Actual upstream fields and policies remain unqualified under Q09.
2. Created a synthetic contract fake using a Node HTTP request listener with
   in-process streams and JSON, without listening or dialing. The fixed test
   route serves all eight capabilities in all five modes (ok, partial,
   degraded, stale and error); invalid requests are refused. No service
   access or configurable production endpoint is implemented.
3. Added eight distinct `AstraSolModelCard` records for `synthetic-v1` with
   purpose, explicitly unknown data window, evaluation summary link, failure
   modes and prohibited uses. Exact capability/version lookup cannot fall
   back to another model or Bark's historical evaluation. The new aggregate
   gate validates registry completeness, required fields and local links.
4. Kept the original `AstraSolClient` interface and added a validating
   synthetic contract consumer with an injected transport only. Mapping
   preserves provenance, claim confidence, coverage, status, limitations
   and model identity. Separate model disclosures accompany each mapped
   fact, interpretation or risk; predictions are unavailable and omitted
   by the existing bundle policy. Stale, degraded and error claims are
   unavailable even if the envelope arrived. Bundles bind subject and
   registry card; plain text and JSON disclose coverage and model limits.
   Coverage remains per observation, with no combined score or thresholds.
5. Contract tests reject missing provenance and coverage on both the raw
   contract read and existing evidence port, as well as wrong subject,
   capability or version, invalid metadata, unknown model and disallowed
   wording. Tests validate schema assets against the defined vocabulary and
   exercise every capability/status pair. No existing test was changed.

## Audit and frontier dispositions

No audit ID assigned for closure. Neither `@bark/evidence` nor its registry
has a direct audit location. Audit status and protected regions are unchanged. See the [previous evidence
hardening](wave3-51-harden-evidence-market.md), [initial port](10-intelligence-evidence-layer.md)
and [prior intelligence handoff](wave2-27-intelligence-developer-history-holders.md).
No protected file or region changed. The [audit inventory](../audit/findings.json)
and [status](../audit/WAVE2-STATUS.md) remain unchanged.

- [F15 / Q09](../frontier/README.md#f15-small-boundary-items): actual provider
  agreement, model source admission, data field and freshness/confidence
  policy and calibration remain open. The contract requires synthetic
  responses and a known fake model; the mapper withholds predictions.
  [Client and mapping markers](../../packages/evidence/src/astrasol.ts),
  [TODO test](../../packages/evidence/test/astrasol-mapping.synthetic.test.ts),
  [frontier registry](../frontier-todos.md).
- [F14 / Q05](../frontier/compliance.md): public/provider-backed personal
  attribution and privacy remain outside this contract. The model cards
  prohibit person identification and attribution; no real data processing
  or publication feature was introduced.

## Files changed

- `packages/evidence/src/{astrasol,astrasol-contract,astrasol-modelcard,evidence,bundle,render,index}.ts`,
  package assets manifest, `packages/evidence/schemas/v1/*.schema.json`.
- `packages/evidence/test/astrasol-{contract-http,contract-schema,mapping,modelcard}.synthetic.test.ts`
  and `test/fixtures/astrasol-contract.synthetic.ts` within that package.
- `scripts/astrasol-modelcards.mjs`, `scripts/check-all.mjs`,
  `docs/verification.json`, generated verification index; `docs/evidence.md`,
  `docs/eval/astrasol-v1.synthetic.md`; generated counts, package/claim,
  frontier and handoff indexes, and this handoff.

## STOP notes

None. All requested contract work is synthetic; no real endpoints or
credentials are required. The unqualified Q09 provider and prediction
boundaries remain unavailable.

## Verification

Baseline from [prompt 71](wave3-71-paper-orders-records.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,537 / 3,409 / 128 / 0 | 3,566 / 3,437 / 129 / 0 |
| System (included in workspace) | 74 / 74 / 0 / 0 | 74 / 74 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 50/50 |

Focused evidence package: 122 registered / 119 pass / 3 TODO / 0 fail.
New tests: 29 registered / 28 pass / 1 TODO / 0 fail. Runtime test coverage
includes loop-generated cases, so direct source declaration count differs
from the runtime total. All five statuses for all eight capabilities were
exercised. Focused Node coverage (compiled source, line / branch):
`astrasol-contract.js` 97.04% / 91.95%, `astrasol-modelcard.js` 100% / 97.62%,
`astrasol.js` 100% / 100%. The coverage figures describe this synthetic
suite, not independent review, model quality or completeness of upstream data.

Exact runner verification (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Install, build and typecheck passed.
Workspace and system counts match the table; all 19 E2E steps passed.
All 50 aggregate gates passed, including the new registry gate, protected
regions, and the 273-marker frontier registry. The first focused schema
check exposed a control-character shape gap; the schema was tightened.
A handoff prose false positive was corrected before the full secret scan;
the scanner itself was unchanged.

Code written, tests passing, independent review and production readiness
are distinct states.
