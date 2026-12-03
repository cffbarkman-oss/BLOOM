# 09 — Support case trail

**Result: DONE — code written and tests passing (state 2 of 4).**
No independent review or production readiness is claimed.

Date: 2026-12-03. Reference baseline supplied by the prompt: `23e37ada`,
1,071 passing tests. Actual starting HEAD: `7a08a18` (prompt 08 committed
by the runner), 42 workspaces. Existing branch
`build/recon-goal-loop-2026-12` unchanged. No staging, commit, branch
creation/switch or push attempted; these are runner responsibilities.

## Steps completed in order

1. **Scaffold and persistence:** created MIT `@bark/support` from
   `@bark/launch`'s package/TS config pattern. Added root build, clean,
   test, typecheck references, npm workspace lockfile and generated
   index. Composed `@bark/project`'s existing memory/file repositories
   as a per-case journal, one event per optimistic version; no store
   rewrite. Shared contract checks append order, defensive snapshots,
   expected-version conflicts, file prefix preservation, replay and
   torn-log failure. All named packages present.
2. **Case types:** one category-based case model for trading, launch,
   claims, moderation and account, actor/role/UTC time and unique
   per-case entry IDs. ID-only receipts, quotes, consents, reconciliations,
   claims and moderation/evidence links. Explicit unknown/unavailable/
   observed citations and reconciliation snapshots; separate correction,
   compensation, proposed/approved/executed payment records and notification
   intent. No authority implied by a case or references. Q02 identity/
   recovery port is deliberately undecided.
3. **Case replay:** opening/ordered append-only status changes, strict
   structure, linked citations and separate append-only records. No update
   or delete. Replay validates the full domain log, preserves original
   entries on reopen, supplies defensive projections. Unknown financial
   impact blocks resolution. A money case needs an explicit linked
   reconciliation, and all reconciliation links gate resolution even
   for other cases. Missing/unknown/unavailable/unresolved/mismatched
   supplied verdicts block; observed matched permits the local status
   transition. Later unresolved facts require reopening before append.
   No reconciliation calculation or evidence verification. Q05 flag
   only; notification intent data only.
4. **Secret intake:** conservative lexical shape detection of word runs,
   base58 key-length shapes, PEM headers, common credential prefixes and
   labelled credential assignments. Recursively checks all input fields
   before persistence/validation and on replay. Rejects credential-labelled
   fields and non-plain data; no raw input, substrings or causes in errors.
   Log helper always omits original text, including detector misses.
   Test corpus covers intentional false positives, synthetic missed
   sensitive-text label and recursive boundary checks. Public references/
   ordinary prose can collide; absent match is not safety. No actual
   credential validation, key generation, wordlist or decoding.
5. **SLA:** configurable `SupportPolicy` target data (PREFERRED 24 hours
   per category, not guarantees). Tooling/staffing/escalation remain
   unknown. Injected UTC clock computes first explicit support response
   breach; no restart, pause or automated notification. Invalid/missing
   target values rejected; fake-clock tests at and beyond the deadline,
   late/on-time response and stale clock.
6. **Payment stubs:** `approvePayment` and `executePayment` unconditionally
   throw `NotImplementedError("TODO(frontier)")`. Three distinct
   role-separation TODO tests, plus passing tests for the unconditional
   stubs and snapshot-only recording. No code determines whether an
   approval is legitimate, performs payout or handles payment rails.
7. **Tests and docs:** added all-category, multi-reconciliation,
   unknown/unavailable citations, reference-only schema, correction/
   compensation distinction, compliance flag, notification intent,
   account recovery receipt/claim retention, malformed-log and file
   replay/bigint regressions. `docs/support.md` explains the local
   contract, conservative policies, false-positive/negative limitations,
   roles and no-authority semantics. Updated generated counts and
   re-ran all final verification.

## Verification

Baseline build, tests, system tests, offline e2e and typecheck passed
before coding. After each numbered step ran `npm run build && npm test`
and did not advance until both succeeded. Registered counts include
TODOs, which are not passing assertions.

| Gate | Build | Registered | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS | 1,346 | 1,317 | 0 | 29 |
| Step 1 | PASS | 1,348 | 1,319 | 0 | 29 |
| Step 2 | PASS | 1,348 | 1,319 | 0 | 29 |
| Step 3 | PASS | 1,350 | 1,321 | 0 | 29 |
| Step 4 (after correcting test typing) | PASS | 1,359 | 1,330 | 0 | 29 |
| Step 5 | PASS | 1,363 | 1,334 | 0 | 29 |
| Step 6 | PASS | 1,368 | 1,336 | 0 | 32 |
| Step 7 | PASS | 1,375 | 1,343 | 0 | 32 |
| Final | PASS | 1,375 | 1,343 | 0 | 32 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 42 package projects | PASS, 43 package projects |
| `npm test` | 1,346 registered / 1,317 pass / 29 TODO | 1,375 registered / 1,343 pass / 32 TODO |
| `npm run test:system` | 21/21 pass | 21/21 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 42 referenced projects | PASS, 43 referenced projects |

Added 26 passing support tests and three frontier TODOs (29 registered).
No existing test removed, skipped or modified, and zero failures,
cancellations or skips in final suite. Final `npm install` succeeded
(0 vulnerabilities reported by npm); all five final verification commands,
`node scripts/index.mjs --check` and `git diff --check` exited zero.

## Licence and reuse choices

Bounded pre-code reuse check took less than ten minutes, inspecting
workspace manifests, sources, existing handoffs and the root MIT licence
(Copyright 2026 Bark). Local MIT implementations preferred:

- MIT `@bark/launch` package/compiler scaffold, no launch economics code.
- MIT `@bark/project` generic append-only repository directly composed
  (optimistic revision, strict local JSONL replay, bigint codec, private
  new file mode and defensive snapshots). MIT `@bark/community` journal
  wrapper supplied a related pattern; our journal uses per-case versions
  rather than global create-only IDs. Existing stores untouched.
- MIT project, quote, ledger, lifecycle and community contracts used for
  existing IDs, asset-tagged bigint amount shapes and reconciliation
  verdict labels; no execution, consent, claims, ledger or reconciliation
  logic imported. Lifecycle reconciliation has no record ID: opaque
  local reference alias and host binding TODO retained.
- Local MIT `@bark/server` launchpad body guard is a private credential
  property-name blocker (not free-text detection); community's sanitizer
  is for markup/URLs, not secrets. Reused the idea of non-echoing errors,
  wrote a small shape-only guard using built-in JavaScript/Node, did not
  import key libraries or decode credential shapes. Built-in UTC Date,
  clock injection and plain policy data suffice for SLA. No external
  source or library needed.
- Existing TypeScript (Apache-2.0) tooling unchanged; all tests use
  standard Node builtins. Only new runtime workspace edge is the existing
  MIT project package; quote/ledger/lifecycle/community type-only workspace
  references in dev dependencies. **No new external runtime dependency**,
  provider SDK, GPL, noncommercial, proprietary, leaked or restricted
  source. Root MIT notice retained.

## Open TODOs / conservative choices

| Question | Remaining work |
| --- | --- |
| Q02 | Identity and recovery provider/interface, authenticated principal/role binding. No auth changes, account ownership changes, wallet operations or removal of earned claim/receipt references. |
| Q05 | Legal/compliance review triggers and decisions undecided. Only an append-only `compliance-review-required` flag, not legal classification, clearance or adjudication. |
| Q06 | Tooling, staffing, escalation, approved target values, working-hours calendar and historical policy versioning. Policy selections remain unknown; the uniform 24-hour elapsed-time values are PREFERRED placeholders. Host-supplied roles are recorded, not verified permissions. |
| Q08 | Production DB/hosting, transaction concurrency, access/retention/privacy controls, audit integrity and evidence/link binding. In particular lifecycle has no stable reconciliation record ID; host must bind the opaque ID. File repository is local single-writer only. |
| Frontier (Q05/Q06 context; no specific payment question assigned) | Authoritative payment funding/approval/execution and role separation: proposer cannot approve, approver cannot execute, three actors distinct. Both operations throw and the three enforcement tests are TODO. No approval proof inferred from an imported record. |
| Unassigned detector/record policy | Shape-only intake is not a comprehensive password/secret classifier. Support must forbid credentials at collection; all untrusted message text omitted from logs. False positives conservatively reject rather than bypass. Resolution gate uses complete linked host-supplied evidence snapshots, never authoritative reconciliation logic. |

No UI, wallets, auth internals, notification-service integration, payment
rails, transactions, signing, on-chain calls, money-critical calculation,
or live network/external provider effect was introduced. Test fixtures
are marked `synthetic: true` in `.synthetic.` files; disposable fixture
journals use synthetic filenames. Secret-shaped test values are inert
markers only. No real private key, seed phrase, password or secret was
introduced. No mainnet activity.

## Files changed

- Root workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New `packages/support/{package.json,tsconfig.json}`.
- New `packages/support/src/{index,repository,types,validate,case,secrets,sla,payments}.ts`.
- New `packages/support/test/{repository,case,secret-boundary,secrets,sla,payments,audit}.test.ts`.
- New `packages/support/test/fixtures/{journal,case,secrets,payment}.synthetic.ts`.
- New `docs/support.md` and this handoff.
- Generated index/count docs: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (including actual pass/TODO counts).
- No existing domain package source or tests modified.

## STOP notes and runner handoff

No STOP condition. Step 4's first build failed once on a test fixture's
overly wide TypeScript union spread; narrowed it with `as const satisfies
CaseEntry` before re-running the entire build/test gate successfully.
No command failed three times. Undecided policies are explicit interface
and data TODOs rather than guesses; no missing dependency or forbidden
implementation needed. All required verification passed on the existing
branch. The unattended runner can commit the working tree. This handoff
claims state 2 only (tests passing).
