# Wave 4 — 145: Independent A38 UI client and accessibility review

Date: 2026-12-07 (Stockholm). Starting HEAD `5e1bc581`, clean at
entry, lane A `frontier/round4-sol-2026-12`. Reviewer GPT-6.2 Sol,
author GPT-6.2 Astra; introducing change `self` (pending runner commit).

Disposition: pass-with-limitations — independent static A38 review and original synthetic web suites completed; three open surface findings, missing historical listing contract and external human qualification remain.

Gate: G9-r4 — pending external reviewer. G9 also pending external
reviewer. Review verdict fail for full acceptance; bounded
pass-with-conditions (model review) for contract provenance and
read-only preview. No gate passed.

## Steps and files

1. Reviewed A38 (`9869a268`) and previous UI fixes. The interactive
   entry goes through typed client and loopback dev server for 21
   release views. Transport and typed data enforce scenario, request
   identity, synthetic/test scope, digest, mode and blocked action.
   Archived fixture entry remains separate; reference and illustrative
   state banners are not verified read observations. R2-10 lacks
   dated requester-bound listing/appeal data.
2. Licence check: exact dev-only IBM Equal Access 4.0.35 declared
   Apache-2.0, allow-listed. Independent browser run passes all ten
   tests including the contract matrix: 469 nominal scans, zero
   confirmed violations at audited points. IBM categories are not
   axe-style serious/critical severities. Five host choices and
   sixteen illustrative conditions plus compliance-pending are
   distinct; seven real keyboard inspection snapshots, then blocked
   descriptive paragraph traversal for archive. Full changed-state,
   responsive and manual/AT coverage remains incomplete (002).
3. Rechecked R3-G9-002: fail, remains reopened; A38 asynchronous
   return and replacement controls lack complete focus, filter and
   status continuity (001). R3-G9-005 also fails for the new active
   typed-client path (003), prior archive closure retained in R3.
4. No screen submits a transaction; no signer, submit transport or
   effect path in the interactive contract/intent views; local GET
   only, non-test preview held. Verified original Node and browser
   guards and source, no real execution or qualification.

Files: [review report](../audit/R4-REVIEW-G9-r4.md),
`docs/audit/R4-FINDINGS.json`, `docs/audit/R4-RESOLUTIONS-SOL.json`,
three non-executed Markdown defensive acceptance notes in
`docs/audit/r4-repros/`, this handoff, generated registers and the
register-only assertion expansion below. No edits to apps, contract
host, API client, reviewed code, gate wiring or secrets allowlist.
No new runtime dependency, registered test or gate to register
after rebase.

## Blocked items and removal evidence

blocked: R2-10 historical listing and appeal contract — A38's known missing requester-bound dated history requires the owning Sol host/API read-model change, scope-specific synthetic fixture and independent contract assertions; outside this review's read-only and lane scope. Current listing status and disabled appeal do not establish history.

blocked: contract focus/status continuity — R3-G9-002 and R4-G9-r4-001 require owning UI fixes and independent same-visit async return focus, query/sort/filter/scroll, read replacement and recovery/correction status evidence, retaining intentional scope clearing. Apps outside lane A.

blocked: complete automated accessibility and keyboard matrix — R4-G9-r4-002 requires approved applicable WCAG rule/state coverage for actual contract responses, changed interactive states, supported viewports, pending control paths and disposition of potential/manual observations; human assistive-technology and comprehension review. Passing existing scans do not establish this.

blocked: typed state-specific read feedback — R3-G9-005 and R4-G9-r4-003 require owning UI implementation and ordinary synthetic read-contract evidence for distinct error, rate-limit, not-found, denial and pending states, safe refresh timing and withheld unvalidated data. No new failure reproduction executed.

blocked: pending external reviewer — N7 requires another model family and named qualified humans for fund-moving, authority and recovery; Sol+Astra count as one reviewer at most. Named human WCAG/AT, risk and disclosure comprehension, actual art and Charlie sign-offs remain absent. Fee sheet, payments owner and independent approver, counsel matrix, procurement, custody, public release and mainnet execution remain held.

IDs closed: none. New IDs left open: R4-G9-r4-001, 002, 003
(Astra). R3-G9-002 remains reopened, R3-G9-005 active-path regression
recorded in R4 resolution without mutating historical R3 register.
All earlier findings and verdict rows unchanged.

## Existing assertion change (register-only, under docs)

`docs/oracles/staged/test/round4-diff.test.ts`: old exact resolution
ID equality consisted of five oracle IDs, four G7a, seven G7b and
four G8 rows. New exact equality preserves that prefix and appends
R3-G9-002 and R3-G9-005; G8 metadata loop now covers exactly its
original four rows, and the G9 suffix must be synthetic, fail,
self and anchored to the new report. Old non-oracle finding ID
equality required seven previous IDs; new exact equality preserves
all seven and appends three G9 IDs in order. The old exact kind
requirement (design-gap for R4-G7b-r4-001, coverage-gap for all other
prior IDs) is retained, with exact output-contract for new G9
001/003 and coverage-gap for 002. Existing uniqueness, status, owner,
commit and Markdown assertions unchanged. Direct necessary consequence
of appending required findings/rows; at least as fail-closed as
before. No reviewed test altered or new test registered.

## Verification

Baseline from S144, counts unchanged by review.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4581 / 4440 / 141 / 0 | 4581 / 4440 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Web Node (included in workspace) | 20 / 20 / 0 / 0 | 20 / 20 / 0 / 0 |
| Web Chromium (opt-in) | 10 / 10 / 0 / 0 (A38) | 10 / 10 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Focused clean install and build, `node --test apps/web/dist/test/*.test.js`
exit 0 (20/20); `BARK_FRONTIER_PROFILE=test LD_LIBRARY_PATH=/tmp/a18-libs/usr/lib/x86_64-linux-gnu FONTCONFIG_FILE=/tmp/a18-fonts.conf npm run test:browser -w @bark/web`
exit 0 (10/10, cached A18 Chromium and font config), licence check
exit 0. No runtime effects other than local synthetic reads. No
new reproduction compiled, executed or discovered by test/build.

Full runner command (no fetch per read-only Git override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Full exact command: exit 0.** Clean install, build and typecheck
passed. Workspace: 4,581 registered, 4,440 passed, 141 TODO, zero
failures, cancellations or skips. System: 82/82; offline E2E: 19/19.
All 73 aggregate gates passed, including repeated workspace and system
suites. Handoff index, frontier status/assumptions, audit status and
R3 audit status generators ran with `--write`; only the handoff
index changed. Other generated inventories remained current under
the aggregate checks. Runner owns commit and independent post-commit
verification.
