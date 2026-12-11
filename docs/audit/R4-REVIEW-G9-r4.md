# S145 — Independent A38 UI contract and accessibility review (G9-r4)

Date: 2026-12-07 (Stockholm). Reviewer: **GPT-6.2 Sol**, independent
of implementation author GPT-6.2 Astra. Review input `5e1bc581` (clean
on entry). Review records introduced by `self` (pending runner commit).

**Verdict: fail** for complete G9-r4 accessibility/disclosure acceptance.
The local synthetic typed-read path and read-only money boundary have
a bounded **pass-with-conditions (model review)** verdict. The existing
automated scans passed but do not establish the complete accessibility
matrix. G9-r4 / G9 remain **pending external reviewer**; no gate passed.

## Scope and method

| Input commit | Reviewed scope |
| --- | --- |
| `9869a268` A38 | `apps/web/src/{app,client,contract-reads,contract-screen,intent-screen,register,screen-titles,preview,read-status,components}.*`, `build.mjs`, `index.html`, `style.css`, `package.json`, archive entry/ports separation, `test/{accessibility.synthetic.mjs,contract.synthetic.test.ts}`, existing archive tests, lockfile entry and licence/dependency inventory; [A38 handoff](../handoff/astra-A38-ui-api-client-a11y-tooling.md). |
| `59a7f8d8` A30; `a21a2e8f` A26 | Prior status, focus/return, provenance and field-error fixes and S100 verdict in [R3 G9 review](R3-REVIEW-G9.md). Read-only comparison of covered behavior and new contract path. |
| `41412612` A18; `9ae21784` A19b; `bb1774d4` A20b | Existing fixture foundation and archived R1/R2 journey assertions retained by A38. |
| Reachable input checkout | `packages/api-client/src/` generated operations and client validation; `scripts/dev-server{,-scenarios,-r1,-r2}.mjs` loopback GET composition; OpenAPI paths, UI-SPEC §§1–2, 6, UI design §5a.4, R3 finding register, handoff index, frontier status and OPEN. Read runner owner direction (N7, Q02/Q13 and held approvals); no other lane consulted. |

Read code by symbol, trace entry points to the typed client and host,
compare with design and past review, then rerun original Node and
Chromium suites against the existing local synthetic fixtures. The
browser engine and its assertions were not modified, no new finding
reproduction was run, and no new requests or effects were implemented.
The new Markdown acceptance notes are non-executed, outside the test
discovery/build paths. The model review is distinct from a human AT
assessment or financial qualification.

## 1. Synthetic provenance and contract coverage

### 1.1 Entry, read and provenance chain

- `build.mjs` builds separate interactive `ui` and
  `archive.synthetic` entry points. `client.tsx` mounts App without
  archive ports; `App` uses ContractScreen whenever no archive is
  injected. `fixtureServer` explicitly selects the archived bundle
  and its fixed fixture adapter; the executable preview instead
  awaits `contractServer`. A bounded built-bundle inspection found
  no prior named archive project/case records in the interactive bundle.
  The fixed archives remain deliberate test inputs, not alternate
  interactive contract reads. Reference and the illustrative state
  choices are local pedagogical content, not claimed server observations.
- `preview.ts::contractServer` composes the existing
  `scripts/dev-server.mjs::createDevServer` on literal loopback.
  The dev server supplies deterministic in-memory scenario inputs
  to actual R1/R2 handlers, envelopes both successes and typed errors
  as synthetic, and limits dispatch to declared read-view GET routes.
  The preview proxy retains the wire body, scenario and synthetic
  marker and adds test profile, exact path/query and body digest.
  This is local contract integrity, not a signature or proof of native
  observation. No external source is involved.
- `contract-reads.ts::readScreen/operation` uses the generated
  BarkApiClient operations, requires same-origin read views and
  GET, requests no-store with omitted credentials, abort signal,
  redirect error and no referrer. It checks required envelope
  markers, selected scenario, profile, request identity, byte digest,
  and the typed client's response status/shape/headers; the body
  must be synthetic, correct mode and action blocked. Applicable
  project/draft, discovery commitment, terminal request and
  paper receipt/account checks narrow the selected read. The
  successful panel prints synthetic fixture, test profile, mode
  and freshness; R2 marker visibility is conditioned on the
  validated panel attribute. Loading/unavailable/denial does not
  masquerade as an observed response.
- All ten R1 / eleven R2 operations are explicitly mapped; the
  current Node test compares the entire set of paths with OpenAPI,
  tests the body action and synthetic assertions, rejects altered
  DTOs/metadata and validates method refusal. Ordinary embed has
  no partner grant; the separate contract probe's fictional partner
  Origin is identified as such. Existing Node test refuses the
  non-test preview before opening its listener. No profile or
  production authorization was added here.

| Contract slice | UI routes handled by the generated GET methods | Result |
| --- | --- | --- |
| R1-01–05 | register, studio, project, review, activity | Contract observations; local intent form/review is illustrative and grants nothing. |
| R1-06–10 | lifecycle, claims, account, community, support | Contract read observations only, rights and recovery unqualified. |
| R2-01–04 | market, terminal, intelligence, watchlist | Contract observations; route preview is a non-binding simulation GET. |
| R2-05–07 | social, profile, moderation | Contract observations including publication denial in restricted scenario. |
| R2-08–09 | paper, practice | Read-only synthetic paper ledger/account/receipt selection. |
| R2-10–11 | listing, embed | Current listing/appeal availability and partner denial; no requester-bound dated listing history or ordinary partner grant. |

A38 explicitly records that R2-10's dated requester-bound history
cannot be supplied by the current release-view host. The label
"Read-only listing history" is not evidence of that history; the
archived test is not a substitute for the missing contract projection.
The appropriate owner must provide a scope-bound synthetic request
and history contract before this part is reviewable. The Q07 owner
direction does not silently authorize the current UI submission.

### 1.2 Contract observation and read failure

`BoundScreen` separates aborts, blocked 401/403/501, and other errors;
a generic error result with retry replaces the panel. `RoutePreview`
also collapses read failures. The UI-SPEC §2 requires distinguishable
rate-limited, unavailable, invalid/not-found and not-built states,
with valid permitted refresh timing if supplied. The prior R3-G9-005
model closure concerned the archive path, where rate-limit feedback
was covered. The active contract path offers no corresponding typed
429 state or next-refresh timing. The shared illustrative limited
selection in ReadStatus is not an exercised response. This is a
static output-contract deficiency, not an executed failure or any
claim of unauthorized writes. See R4-G9-r4-003 and R3-G9-005 verdict.
The server may keep withholding records; that must not change.

## 2. Accessibility engine and coverage

**Licence:** IBM Equal Access `accessibility-checker-engine` exactly
4.0.35 in web devDependencies and lockfile (dev-only, Apache-2.0);
installed manifest agrees, no npm dependencies declared. It appears
in `docs/licences.md` and `docs/frontier/DEPENDENCIES.md`;
`scripts/licence-check.mjs::ALLOWED_LICENCES` explicitly allows
Apache-2.0. Local licence check passed (84 packages, six vendored
artifacts). Engine is loaded only into the test page; the preview
client does not import it.

`accessibility.synthetic.mjs::audit` loads the pinned local engine,
executes IBM_Accessibility, asserts `numExecuted > 0` and rejects
*every* confirmed violation, plus page errors and named transaction
buttons. The browser request observer permits only same-origin
GET assets and view reads. No confirmed violations were reported
at the audited states on the successful independent run. IBM
reports confirmed, potential, manual and recommendation categories,
not axe-style serious/critical impact levels. Zero confirmed violations
is the bounded stronger-than-any-confirmed-severity assertion; it
is not a measured serious/critical breakdown or an assertion that
potential/manual issues are zero.

| Existing scan/traversal | Audited coverage (derived from passing test's loops) |
| --- | --- |
| 21 release routes × 5 contract scenario choices | 105 scans of archive/fresh, empty, partial, stale and source-unavailable selections after contract-result marker. Not an assertion of each route-specific expected returned state or field. |
| 21 routes × 16 other illustrative conditions | 336 scans of shared labelled ReadStatus banners; not observed transport transitions. |
| Compliance-pending | 21 route scans; social and R1 community blocked result asserted. |
| Actual keyboard interaction | Seven scans: buy and sell inspection with exact integral text and correction link, claim, creation draft inspection, recovery disclosure, non-binding route preview, scoped paper receipt. |
| Archive matrix blocked surface | Except embed, tabs to descriptive focusable paragraph with blocked data marker and presses Enter and Space. Useful negative witness, not traversal of every actual pending control or reason in every state. |

Nominal total: 469 scans (21 routes × 21 example selections + 21
compliance-pending + seven interactions); the test's exit proves
its loop assertions, not retained individual rule-result artifacts.
The nine original archive browser tests also passed, but neither
their fixture paths nor screenshots qualify the current contract
path at other sizes.

The contract audit closes the Preview details modal before scanning,
uses one default viewport and reduced-motion setting, and does not
exercise all changed states (open modal, invalid input, read retry,
loading-to-result, correction, stale/partial traversal and transitions).
It checks presence of a contract marker, not semantic expected
state for every scenario. The illustrative states cannot be counted
as actual server-condition coverage. Potential/manual results have
no recorded assessment. UI design §5a.4 requires the full composed
state matrix, applicable approved WCAG 2.2 A/AA checks, including
modal, validation, cancellation, stale/expiry and recovery, and
human evidence. R4-G9-r4-002 is a coverage gap, **not** a claim a new
scan observed an accessibility violation. No new tests are installed.

## 3. R3-G9-002 — focus and status continuity

**Verdict: fail; remains reopened.** The A30 repair added route title,
layout effect fallback and return-map machinery, and IntentScreen
has explicit correction and validation focus, native controls and
expanded recovery affordance. The active asynchronous contract path
does not meet UI-SPEC §2's stable origin/filter/scroll/focus promise:

- `Observations::link` and the paper receipt link have no stable
  invoker ID. `App::onClickCapture` stores only an ID-bearing
  trigger. Marketplace/watchlist return has no precise target.
  Selecting a project changes the outer ReadBoundary key.
  `BoundScreen` owns market query/sort state, so the initial
  selection remount can discard these. The prior marketplace
  Back concern remains, even with heading fallback.
- R1 Register does supply stable project link IDs, but App's
  route layout effect runs only on page change; the returning
  view initially renders a loading panel while BoundScreen's
  response key does not match. The required invoker may not be
  mounted until the read settles. No later restoration effect
  waits for that logical target or restores its scroll.
- A commitment change replaces the whole Register result, including
  the focused selection and expanded filters. The retry handler
  clears the whole response and removes the focused retry control.
  Neither supplies an explicit stable logical replacement target.
  Route preview's success text replaces a loading status without
  its live semantics; recovery expansion is labelled but does
  not prove the result announcement or return continuity.
- Existing contract tests wait for headings and tab targets and
  exercise explicit correction, but do not assert Back return
  identity, query/sort/scroll, focus after asynchronous replacement,
  or actual assistive-technology announcements. Archive assertions
  cannot establish the new path's contract.

R4-G9-r4-001 records the A38-specific continuation issue. Acceptance
must preserve same-visit return state only within the allowed
scope, never interfere with intentional clearing upon mode/context,
denial or visibility changes. No accessibility repro was executed;
the source evidence suffices to fail the closure verdict.

## 4. Transaction submission boundary

Bounded **pass-with-conditions (model review)** for the synthetic
preview. IntentScreen edits in-memory requests, local draft, hash
navigation and recovery inspection only. Search and route form
handlers prevent default and read via GET; the listing appeal
button is disabled, paper receipt selection is a read. No qualified
quote, approval, signer/wallet port, transaction construction,
submission or financial endpoint is reachable from the screen
implementation. The preview's HTTP handler rejects non-GET,
upstream restricts read-view routes, CSP restricts connect to
self and prohibits form actions, and the browser suite observes
only the permitted GET surface. The local policy is fail closed;
no transaction submitted by the review or any qualification
conclusion. Existing static and runtime read-only checks do not
authorize public hosting, production deployment or actual money
paths.

## Commands and results

- `npm ci && npm run build`: exit 0 (Node 22.23.5).
- `node --test apps/web/dist/test/*.test.js`: 20 registered,
  20 passed, 0 TODO/fail/skip/cancel.
- `BARK_FRONTIER_PROFILE=test LD_LIBRARY_PATH=/tmp/a18-libs/usr/lib/x86_64-linux-gnu FONTCONFIG_FILE=/tmp/a18-fonts.conf npm run test:browser -w @bark/web`:
  exit 0, all 10 passed, no TODO/fail/skip/cancel. Cached
  A18 Chromium headless shell 1194, DejaVu font config, local IBM
  engine. New contract matrix test passed (~55.6 seconds); nine
  original regressions passed. All reads local/synthetic.
- `node scripts/licence-check.mjs --check`: exit 0.
- Full prescribed clean check (without git fetch per runner override):
  exit 0, build/typecheck passed, workspace 4,581 registered /
  4,440 passed / 141 TODO / 0 fail, system 82/82, E2E 19/19,
  all 73 aggregate gates passed. See [S145 handoff](../handoff/wave4-145-review-a38-ui-client.md).
  No new test or baseline; reviewed app sources unchanged.

## Findings and verdict

| ID | Severity | Disposition | Evidence / non-executed acceptance |
| --- | --- | --- | --- |
| R4-G9-r4-001 | medium | open, Astra | [Focus/status continuity](r4-repros/R4-G9-r4-001.synthetic.repro.md) |
| R4-G9-r4-002 | medium | open, Astra | [Accessibility matrix](r4-repros/R4-G9-r4-002.synthetic.repro.md) |
| R4-G9-r4-003 | medium | open, Astra | [Read-state diagnostics](r4-repros/R4-G9-r4-003.synthetic.repro.md) |
| R3-G9-002 | medium | fail, still reopened | A38 continuation; recorded separately in R4 resolutions. |
| R3-G9-005 | medium | fail for A38 active path | Prior bounded archive closure unchanged in immutable R3 register; later reviewer should reconsider. |

No IDs closed. All new findings are synthetic, non-money-moving
surface findings. The UI-only nature of the defect is not a
release exemption. The complete G9-r4 verdict is **fail**; missing
dated listing history, full accessibility and human comprehension
evidence are not reviewable. An external reviewer from another
model family and named humans remain needed under N7; Sol+Astra
count as one reviewer at most. Human accessibility and risk
comprehension, actual approved artwork and responsive WCAG 2.2 AA,
fund-moving/authority/recovery boundary review and Charlie's final
authorization are independent prerequisites. Owner design direction
does not approve public release, counsel matrix, fees, procurement,
custody, payments or mainnet execution. G9-r4 and G9 stay
pending external reviewer, not passed.
