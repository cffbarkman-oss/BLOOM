# Launchpad harness and synthetic seed

**synthetic harness result, not provider qualification**

This is an offline integration scaffold for the existing MIT workspace packages. It exercises their
implemented data contracts, validation, fixture projections, local records and API behavior. It is
not an end-to-end execution environment. Passing a fixture assertion neither qualifies a provider nor
establishes that an actual launch, trade, migration or claim is correct. The code and passing tests
are separate milestones from independent review and production readiness; neither of the latter is
claimed here.

## Running the scenarios

From the repository root, with Node >=22.12 <25 (the runner version is pinned in `.nvmrc`):

```sh
npm install
npm run build
npm test
BARK_FRONTIER_PROFILE=test node scripts/launchpad-harness.mjs --config packages/harness/config/harness.synthetic.json
BARK_FRONTIER_PROFILE=test node scripts/launchpad-harness.mjs --config packages/harness/config/alternate.synthetic.json
```

The default config is `packages/harness/config/harness.synthetic.json`. It resolves the existing
PREFERRED Configuration A planning values from `config/configuration-a.json`. The alternate file
changes the seed and planning values, including the supply from 1,000,000,000 to 2,000,000. Both use
the same scenarios and assert against the supplied configuration, not a hardcoded supply. Planning
quantities and illustrative fee fields are **PREFERRED planning values, not final**, not a selected
currency, actual rate, or provider fee sheet. Each configuration explicitly preserves these
undecided fields:

- `TODO(Q01)`: provider, quote asset and quote decimals remain unknown.
- `TODO(Q03)`: fee sheet remains unknown.
- `TODO(Q04)`: anti-snipe policy remains unknown.

There is no real network client, transaction builder, signing capability or key material in the
harness. Scripts only use the local fixture/mock services; API checks go to an ephemeral loopback
HTTP server with injected synthetic identity and separate in-memory idempotency state per action.

## Scenario data and result semantics

Definitions under `packages/harness/scenarios/*.synthetic.json` specify a synthetic ID/name,
ordered steps, inputs and expected outputs. `@bark/harness` validates the definitions, uses an
explicit action registry, supplies a seeded clock and IDs, and compares every implemented action's
output with the recorded assertion. An unexpected action, malformed fixture or failing assertion
fails the run. Server-generated request correlation IDs are inspected, not included in the
deterministic result.

A frontier step declares the unimplemented expectation and an explicit `TODO(frontier: Fnn): <reason>` reason (one item F1–F17).
When such a step exists, the entire scenario is reported as `not-covered`; its implemented actions
are still executed and asserted in ordinary tests. A separate `node:test` TODO entry records the
frontier expectation, rather than skipping the scenario or treating a deliberate denial as success.

Both supplied configs yield **14 scenarios, 4 passed, 22 implemented assertions checked,
10 not-covered scenarios** (13 frontier steps). The report prints the complete not-covered list.

| Scenario ID | What the implemented assertions prove about fixtures/contracts | What they do not prove |
| --- | --- | --- |
| `curve-launch` | Curve project config validates, missing required disclosures are rejected, supply follows config, mock plan is unsigned metadata only; projecting a scripted migration attaches the pool without changing project or token identity. Confirmation alone leaves finality and risk unknown. | **Not-covered:** actual launch, curve trading, protected principal, graduation, migration or correct settled amounts. |
| `direct-pool-launch` | Direct-pool project validation and non-broadcastable mock plan; supplied event projects a confirmed direct-pool-created stage without implying finality or a risk assessment. | **Not-covered:** funding, pool execution, reserves and ownership guarantees. |
| `interruption-recovery` | Scripted funding confirmation does not imply finality; interruption produces an unknown observation and script exhaustion is unavailable. Only review actions are reported. | **Not-covered:** guarded recovery and reconciliation without repeating an effect. |
| `double-submit` | Real local draft route rejects missing idempotency key, replays identical success, and conflicts on changed input under the same key; only one draft port call. Read scope cannot create drafts, grant consent or claim. | Durable/restart-safe or distributed idempotency; any financial-effect replay guarantee. |
| `unknown-outcome` | Simulated ambiguous draft result returns reconciliation-required twice, with one port invocation. The lifecycle graph does not allow funding to restart from awaiting-reconciliation. | **Not-covered:** persistent provider-effect quarantine, including restart protection; reconciliation of an actual financial effect. |
| `abandoned-launch` | Append/replay preserves supplied actual funding stage, spent units (37), unused-reserve units (11), confirmation versus unknown finality, and review-only permitted actions; exact log replay is deduplicated. | **Not-covered:** actual guarded creator-departure/abandonment transition or proof that amounts and recovery actions are correct for a live launch. |
| `quote-expiry` | Required quote disclosure fields are structurally validated, missing minimum receipt is rejected, fee sheet remains unknown, and seeded time passes the scripted quote expiry. | **Not-covered:** rejecting consent for the specific expiry reason. No valid consent was issued. |
| `recipient-change` | Complete quote disclosure is validated; changing a recipient changes the canonical quote hash without mutating its original review snapshot. | **Not-covered:** invalidation/atomic consumption of formerly valid consent or authorization to pay a recipient. |
| `claim-replay` | A supplied claim receipt is appended once and exact replay is detected as duplicate. | **Not-covered:** authoritative eligibility, entitlement, payment or paying the claim exactly once. |
| `fund-class-separation` | The store preserves four named fund classes in same-class fixture entries and rejects an unknown class; separate branded types exist. | **Not-covered:** authorized cross-fund transfer prevention or settlement policy. Supplied record validation is not payment authorization. |
| `community-announcement` | Creator announcement replay retains the same post, one record, and creator-statement attribution; non-creator posting is denied. | External identity verification, moderation or content safety, delivery, or a production community service. |
| `support-audit` | An open case with unknown financial impact cannot be resolved as settled; rejected resolution leaves one entry and deterministic audit replay matches the stored case. | Real investigation, reconciliation, compensation or resolution of any actual financial loss. |
| `missing-evidence` | Market evidence view treats an empty evidence set as unknown with null value, confidence and coverage counts; paper disclosure is reproducible, in paper mode and not verified. | Independent evidence quality, prediction, real execution performance or an actual risk determination. |
| `provider-qualification` | No implemented assertion; this scenario exists to report the explicit coverage boundary. | **Not-covered:** real provider qualification, transaction building, final fills, and devnet/localnet execution. No chain execution was attempted. |

### Vision rules within implemented coverage

- **Confirmed is not finalized:** the confirmed projection and scripted lifecycle steps retain
  independent unknown finality.
- **Unknown outcome blocks a second effect:** the API's process-local reservation/ambiguity handling
  keeps the same synthetic draft request from invoking its port twice; graph inspection rejects
  the funding retry edge. Neither constitutes real, durable financial-effect prevention.
- **Missing evidence is never zero or safe:** missing evidence and coverage are unknown or
  unavailable, not a fabricated number or risk assessment. Supplied observed amounts are separate.
- **Required disclosures appear before consent:** project validation rejects incomplete disclosure
  fields and quote creation rejects incomplete review data. Actual consent validation is still
  frontier, so no conclusion about the full consent workflow is warranted.
- **Fund classes never cross:** distinct nominal classes and supplied record validation are tested;
  prevention of unauthorized cross-fund effects remains frontier.
- **Project identity survives graduation:** synthetic migration projection preserves one project's
  stable ID and token identity while recording a confirmed pool attachment. This proves fixture
  projection, not provider migration.

## Mock provider and seed data

`ScriptedMockProvider` composes the existing `@bark/lifecycle` provider double and
`@bark/quote` fake quote source. Plans are unsigned, metadata-only and non-broadcastable
(`execution: "TODO(frontier: F6)"`). Receipts are explicitly synthetic, consumed per launch in
script order, and missing/exhausted observations are unavailable. Quote lookup is a scripted
fixture lookup, not pricing or consent validation. A mock quote may contain an invented asset and
fixture decimals to exercise the shape; neither is a Q01 selection.

Generate a deterministic export in a dedicated local directory:

```sh
PRIMARY_DIR=$(mktemp -d)
ALTERNATE_DIR=$(mktemp -d)
BARK_FRONTIER_PROFILE=test BARK_ENV=simulation BARK_DATA_DIR="$PRIMARY_DIR" node scripts/seed.mjs --config packages/harness/config/harness.synthetic.json
BARK_FRONTIER_PROFILE=test BARK_ENV=simulation BARK_DATA_DIR="$ALTERNATE_DIR" node scripts/seed.mjs --config packages/harness/config/alternate.synthetic.json
```

S102 requires the explicit test profile for ordinary-process generation and
verification of these synthetic publication fixtures. It confers no live grant.
The script defaults to the primary config if `--config` is omitted and requires an explicit
`BARK_DATA_DIR` (see `.env.example`). It exports `dataset.synthetic.json` only into that
directory, not into a production database or a network service. `BARK_ENV=production` is refused
before inspecting the target. The target's real, non-symlink parent must exist; parent traversal,
symlinks, non-regular or linked store files are refused. A directory must be empty or contain
exactly a recognized previously generated dataset; an arbitrary file bearing a synthetic flag is
not enough. A nonempty unrecognized store is not overwritten. Identical output is left unchanged;
a changed synthetic export uses exclusive temporary creation and same-directory rename. This is
a local single-writer export procedure, not a general multi-process storage guarantee.

The seed prints record counts and a SHA-256 of the exported bytes. The same configuration and
seed can be run twice to get identical bytes/hash; the alternate configuration changes the
dataset. The root dataset and each independently stored fixture record have `"synthetic": true`
and a name beginning with `SYNTHETIC`. IDs and times derive from the seed. Nested domain values
keep their contract shapes. The export contains:

- 13 projects — one for each `LIFECYCLE_STATES` value, including both launch paths and failure,
  abandonment and reconciliation statuses. Status labels are supplied fixture facts, not observed
  transitions. Actual stages and finality remain unknown unless supplied as distinct evidence.
- Four holder records and two trades, two each of the holder records and one each of the trades
  associated with the curve-trading and graduated fixtures. Holder coverage is truncated, quote
  amounts/prices and actual trade finality are unknown.
- Two creator announcements from the local posting service.
- One open support case, with an opening and a note in its audit history and unknown financial
  impact.
- Three token evidence bundles, one each with observed, unknown and unavailable evidence, preserving
  per-entry coverage and missing-state semantics.
- Schema v2 also includes a developer-address evidence bundle with a fictional observation and
  unknown total coverage, and a supplied ledger receipt record with unknown evidence. The
  developer address is not a project creator association; record presence is not a payment,
  entitlement or claimable balance. Schema v1 exports remain readable and can be regenerated into
  v2 only if the original bytes exactly match the recognized v1 fixture. The
  [read-only CLI tools](commands.md#seed) do not rewrite either version.

Amounts use integer base units (`bigint` in TypeScript; lossless decimal strings in the JSON
export, never floating-point JSON numbers for base units). Zero display decimals here describe
only the invented project token. Planning supply values and fixture units do not choose quote
asset/decimals (Q01), compute fees (Q03), describe anti-snipe decisions (Q04), or establish
actual financial balances. No seeded record grants authority to sign, send, settle, migrate,
recover, execute, claim, or transfer funds.

The [wave 3 harden pass](handoff/wave3-52-harden-paper-harness.md)
adds raw JSON config/scenario checks: malformed UTF-8 and repeated
object fields are refused, and configuration numbers must be exactly
integer-valued before decoding. Scenario JSON retains its existing finite
number contract. The pass also checks competing same-intent local exports
and a retained partial temporary artifact. Concurrent requests may refuse; the tests require
at least one complete export, canonical final bytes and no leftover
temporary file created by those requests. An existing incomplete
artifact is not silently repaired or removed. This does not enlarge the
single-writer reference contract or establish general multi-writer
ordering, durability or production recovery.
