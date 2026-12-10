# G7a-r4 independent review — A31 through A33

Date: 2026-12-07 (Stockholm). Reviewer: GPT-6.2 Sol, different model
from author GPT-6.2 Astra; both are GPT-family models.
Review entry: lane A, reachable HEAD `981c6e8`. Introducing report: `self`.
**Verdict: pass-with-conditions (model review)** for the bounded offline
evidence and reporting contracts. **G7a-r4: pending external reviewer.**
Not a release, venue qualification, authority audit or gate approval.

## Scope and method

| Original commit (reachable from review entry) | Reviewed material |
| --- | --- |
| A31 `81d14fc` | [A31 handoff](../handoff/astra-A31-f6-launchlab-observed-roles.md), [F6 LaunchLab observed table](../frontier/F6-LAUNCHLAB-OBSERVED.md), `scripts/frontier/launchlab-observed.mjs`, A09b recorded examples and A31 supplement, `packages/frontier-solana/src/instruction-data.ts`, public package boundary and partial-planner tests |
| A32 `5770415` | [A32 handoff](../handoff/astra-A32-f6-meteora-evidence-pack.md), [F6 Meteora comparison](../frontier/F6-METEORA-IDL-DIFF.md), earlier A08b probe/provenance and IDL diff scripts and fixtures, archive verification |
| A33 `4cc0bc8` | [A33 handoff](../handoff/astra-A33-recorded-corpus-lane.md), `packages/frontier-curve/src/corpus.ts` and `calibration.synthetic.ts`, `scripts/frontier/recorded-candidates.mjs`, `corpus-lane.recorded.mjs` and corresponding test, F2/F15 reports and inventory tests, [recorded corpus guide](../recorded-corpus.md) |

Reviewed original changes and current callers by symbol. Independently
joined retained fixture/digest evidence, checked aggregate report counts
and existing refusal tests, read the governing [F2 §5a](../frontier/curve-engine-and-final-fill.md#5a-test-specification)
and [F6](../frontier/meteora-raydium-transactions.md) specifications.
No edits to reviewed source, no new transaction or wallet activity, no
new RPC reads, forbidden source, mainnet access, funding, signing or
sending. Only offline test-profile analysis and locally available pinned
archives and existing recorded projections. Temporary S101 inputs were
processed in place; no raw observations, payloads or identifiers
copied into this report or added to the repository. This review does
not confer retention or redistribution permission. Missing facts remain
unknown, not zero or safe.

## 1. A31 LaunchLab observed roles

Replayed the offline tabulator and independently joined the two digest
references to the stored ordered positions and compared the report's
table. All 18 table rows (36 position observations) matched. There is
one distinct finalized buy and one distinct finalized sell. Both use
the same payer and pool under the licensed prefix. Five positions in
each trade have observed token-program ownership; 13 do not.

| Position group | Sample | Observed evidence | Role inference |
| --- | --- | --- | --- |
| Licensed prefix (0–14) | 1 buy / 1 sell per position | Message flags, equality groups, historical token-balance program evidence where present | Prefix declaration only; no new role qualification |
| Trailing position 15 | 1 / 1 | Non-signer, read-only at message level; owner unknown | Unknown |
| Trailing positions 16–17 | 1 / 1 each | Non-signer, writable at message level; observed token-program owner | Unknown |

The position-6 counterexample separates message index from address
identity: index remains constant while the address equality group
changes. Positions 11 and 12 alias within each transaction. Trailing
identities are constant across the two examples, but pool/user
variation and derivation evidence are absent. Transaction-wide flags
can be raised by other instructions, and balance program ownership
is not the wallet-owner field or proof of action-specific privileges.
No `observed-inferred` roles are actually present. The stipulated
three distinct buys and three distinct sells are short by two in each
direction, even before variation and derivation checks.

The LaunchLab descriptor remains `unqualified-partial` with its
15-position known prefix and unresolved remainder; incomplete account
list and G7 binding still deny execution. CPMM remains unqualified
by G7 binding. The package root exports no live execution capability;
existing partial-planner, compiler and API-boundary refusal tests
pass. No planner code was extended by A31.

**Bounded verdict: pass-with-conditions (model review).** R3-G7a-002
remains open; require permitted complete deployment-specific layout
and privileges, historical ownership and variation/derivation evidence,
and independent attributable effects. No native planner or role
admission.

## 2. A32 Meteora evidence pack

A08b and A32 explicitly record the full owner-authorized
BR-2026-12-01-016 as unavailable. No matching full brief was found in
the supplied local materials. The source comparison therefore did
**not** complete that research-brief review: **not reviewable: missing
BR-2026-12-01-016**. The recorded comparison uses the two pinned MIT SDK
archives as data, retained structural projections of canonical devnet
IDL accounts and the S101 held records. Both MIT archive hashes,
manifest and notices, raw IDL pins and four retained IDL excerpts
passed the existing archive verifier. Inspected the reviewed code,
imports, dependency/provenance pins and A32 diff; no prohibited
Meteora program-repository material was found. The forbidden-source
gate also passed. This is scoped artifact evidence, not a claim about
unseen historical author activity or a legal determination; no
restricted program source was accessed in this review.

Compared all 80 rows of the published S101 instruction table against
the held manifest-bound observations with an independent offline tally
of prefixes, ordered-position counts, outer/inner coordinates, distinct
transaction counts and classifications. Both manifest byte hashes
match the prior pins and all 318 corresponding wrapper/fixture pairs
passed the existing validator.

| Program | Transactions | Named rows + undeclared | Outer / inner | Matches both declarations | Matches neither | Named rows unobserved |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAMM v2 | 315 | 41 + 1 | 108 / 593 | 350 | 351 | 35 |
| DBC | 3 | 37 + 1 | 0 / 10 | 3 | 7 | 35 |
| Total | 318 | 78 + 2 | 108 / 603 | 353 | 358 | 70 |

The report's `matches-sdk` rows in this sample match both prefix/count
declarations, not necessarily role constraints or argument semantics.
Zero deployed-only matches. A08b's executable byte scan had zero
bound instructions; A32 does not change that status. Observed counts
do not establish dispatch, layouts, action-specific privileges, vault
custody, argument decoding or instruction effects at the transaction's
deployment slot. No live reconstruction was performed.

**Bounded verdict: pass-with-conditions (model review)** for the
aggregate evidence pack; BR-016/licence review and full native ABI
binding are not reviewable on the supplied evidence. R3-G7a-001 stays
open. Require the brief, reviewed permitted source/licence conclusions,
deployment binding, drift monitoring and independent same-execution
effect evidence with named human ABI sign-off.

## 3. A33 recorded corpus lane

Read `readRecordedInventory`, `recordedReports`, `assessRecorded`,
`runSynthetic`, `validate` and `calibrate`, plus the report entry
points. The manifest-aware reader distinguishes unavailable/partial
inventory (count null) from a verified empty directory. An explicitly
requested corpus requires all four validated manifests. The default
A09b fallback is deliberately separate from discovered inventory.
`assessRecorded` requires recorded devnet provenance and the supported
missing-bound-state/intent schema, returns an unqualified result with
zero native progress; F2 nests separate synthetic and recorded objects.
F15 creates the four synthetic cohorts independently and emits recorded
intake separately. No current source decoder supplies a paired quote
and outcome. Unavailable predictions and unbound pairs stay null.
A negative test already verifies both synthetic consumers refuse the
actual recorded example rows. Non-test devnet and localnet report
probes refuse before reporting.

As a benign threshold check, ran both unchanged report entry points
with the default corpus and with the already-existing S101 hold. Only
aggregate values were extracted in memory. Both held views have
identical recorded row projections; all 423 rows are unreconstructable;
all provider/engine comparisons and quote/outcome/pair values are null.
The independently checked four manifest digests match. The existing
validator checked every held fixture (shape and integrity, not parity).

| Input / path | Inventory | Report rows | Classes | Quote/outcome pairs | Bark-controlled final fills / migrations / negatives | §5a shortfall |
| --- | --- | ---: | --- | ---: | --- | --- |
| Default DBC–DAMM | Incomplete, count unknown | 0 | None available | 0 | 0 / 0 / 0 | 100 / 20 / 30 |
| Default LaunchLab–CPMM | Incomplete, count unknown | 2 | 1 buy, 1 sell (A09b) | 0 | 0 / 0 / 0 | 100 / 20 / 30 |
| Held DBC–DAMM | Manifest-checked | 318 | 1 create, 317 unknown | 0 | 0 / 0 / 0 | 100 / 20 / 30 |
| Held LaunchLab–CPMM | Manifest-checked | 105 | 105 unknown | 0 | 0 / 0 / 0 | 100 / 20 / 30 |

Both held path totals exceed 100 observations but neither meets even one
native execution threshold. There are 1,768 and 501 matched
transaction-level balance delta projections respectively, not per-fill
economic effects or independently predicted amounts. The independent
synthetic reports pass in their own lane (120 / 40 / 400 model cases
per path; four synthetic F15 cohorts); those counts are not qualification.
No metadata was altered or misleading admission asserted; I did not
develop an evasion/bypass trial. This establishes the invariant for
the reviewed supported input paths, not a guarantee about arbitrary
future formats or callers.

Section 5a requires each selected pinned family to have at least 100
distinct successful executed final fills, 20 migrations, 30 negatives,
both directions, 10 successful final fills per supported mode, all
applicable boundary/fee/time/permission/interruption partitions and
three independent resets of representative boundary executions.
Admission must bind coherent prestate, intent, config/time policy,
deployment, independent integer predictions and per-asset executed
account **and** transaction evidence. Synthetic/simulation and
recorded third-party discovery are preparatory only. The N8 test-only
independent F2 oracles and S141 reports are useful synthetic evidence
but cannot reconstruct absent bound pool/fee/prestate and intent.
The S141 synthetic discrepancies (R4-ORACLE-001/002 and R3-G7a-003)
remain open; this review does not change that arithmetic verdict.

**Bounded verdict: pass-with-conditions (model review).** Verified the
partial R3-G7a-004 inventory fix and separation; F15 native provenance
gap R3-G11-009 remains open. Neither F2 nor F15 has a qualified
recorded cohort. The new portable coverage finding below concerns
the missing deterministic integration assertion for the populated
manifest/report path, not observed miscounting.

## 4. Empty admitted corpus and untested claims

The premise that S101 captured nothing is not the same as its checked-in
result. [S101 handoff](../handoff/wave4-101-devnet-corpus-capture-run.md)
records 3 DBC, 315 DAMM v2, 0 LaunchLab and 105 CPMM records temporarily
held outside Git after admission was blocked by the unchanged scanner
and third-party permission review. This review verified that existing
hold in place; no durable corpus or new approval is inferred.
The repository's general recorded corpus directory has zero tracked
files and the default recorded-fixture checker reports zero. The
small A08b/A09b/A31 package evidence fixtures are not an admitted
S101 execution corpus. Measured zero admitted cases is not zero
historic executions.

Untested/not reviewable from qualified evidence: complete native ABI
and trailing account-role/authority assignments; action-specific
deployment and vault/effect binding, provider exact integer parity
including deductions, final-fill/migration/negative boundaries and
repeats; native F15 timestamped quote/outcome pairing, mode and time
coverage and held-out calibration. Permission-reviewed durable
manifest artifacts, full qualified execution evidence, eligible fee
and config decisions and independent review are necessary. No new
funded devnet execution evidence is available.

## Findings and verdict

| ID | Severity | Verdict / required evidence |
| --- | --- | --- |
| [R4-G7a-r4-001](r4-repros/R4-G7a-r4-001.recorded.repro.md) | low | Open, coverage gap: A33's automated test exercises the two-example fallback and the inventory test exercises missing/partial/empty inventory. The populated manifest integration comparison passed manually using the temporary hold, but is not a portable test assertion. Require independently reviewed test-only report coverage with preserved provenance, complete non-qualifying observation projection and cross-view agreement. |
| R3-G7a-001 | medium | Partial corroboration only; BR-016 and actual deployment/ABI/effects open. |
| R3-G7a-002 | medium | Partial corroboration only; role floor and derivation, layout/privilege/effects open. |
| R3-G7a-003 | medium | Existing S141 verdict unchanged; independent synthetic arithmetic and native coverage gaps open. |
| R3-G7a-004 | medium | Inventory and lane separation verified within supported paths; full native qualification open. |
| R3-G11-009 | medium | A33 scope only: F15 separate intake and zero pairs verified; native calibration evidence open. |

New finding is Astra-owned and open; the linked non-executed Markdown is
a defensive acceptance specification outside build/test discovery.
No new execution-level vulnerability reproduction, bypass or attack
procedure was created. No unsafe behavior was demonstrated by the
observed report comparisons. The R3 verdicts are recorded in the
Sol resolution register without claiming closure or editing R3 findings.

## Commands and results

- Read-only Git history, original commit stats/diffs and current source
  inspection; initial worktree clean. No Git writes or other lane refs.
- `BARK_FRONTIER_PROFILE=test node scripts/frontier/launchlab-observed.mjs`:
  exit 0; separate Python JSON/table tally matches 36 observations.
- Cached SDK archive verifier
  `node scripts/verify-meteora-idls.mjs /tmp/bark-meteora-sdk.vdCOy1`
  with the existing local archive directory: exit 0.
  `node scripts/forbidden-source-check.mjs --check`: exit 0.
  `node --test scripts/frontier/meteora-diff*.test.mjs`: 2/2.
- `node scripts/check-recorded-fixtures.mjs`: exit 0, zero general
  in-tree corpus files. With the four existing held manifest paths:
  exit 0, 423 fixtures; with the two Meteora manifests: 318 fixtures.
  Independent Python hashing and tally of all 80 A32 report rows:
  exact agreement. No raw records exported.
- `BARK_FRONTIER_PROFILE=test node scripts/frontier/f2-parity.synthetic.mjs`
  and `BARK_FRONTIER_PROFILE=test node scripts/frontier/f15-calibration.synthetic.mjs`:
  exit 0 for default input and for explicit existing S101
  `--corpus-root` pointing to the existing restricted directory
  `/tmp/bark-s101/held/fixtures/recorded/devnet`; in-memory aggregate
  comparison above.
  The two report commands each refused explicit devnet and localnet
  profiles with OwnerDecisionPending and no report (offline).
- `npm run build` and focused
  `BARK_FRONTIER_PROFILE=test node --test packages/frontier-solana/dist/test/*.test.js packages/frontier-curve/dist/test/*.test.js scripts/frontier/meteora-diff*.test.mjs scripts/frontier/recorded-inventory.synthetic.test.mjs scripts/frontier/corpus-lane.recorded.test.mjs`:
  exit 0, 52/52, no fail/TODO/skip. Existing tests cover refusal and
  default examples; no new case asserting qualification.
- Existing synthetic evidence register checks remain in the workspace
  suite. Full runner command and counts: [S142 handoff](../handoff/wave4-142-review-a31-a33.md).

## Outstanding sign-offs

G7a-r4 and critical related G7/F2/F6/F15 evidence remain
**pending external reviewer**. Charlie's N5 and N7 answers require
independent reproduction, a named human G7 reviewer and at least
one reviewer from another model family; Sol and Astra together
cannot supply that second independent family. Qualified humans also
review fund-moving, authority and recovery boundaries. The human
names and independent ABI/authority/effect review have not been
supplied. Counsel's approval of the relevant third-party data and
licence/eligibility matrix and the missing research brief remain
necessary. Q01 selects R and venue-exact qualification; that is
not venue qualification or authorization. Economics, payments,
custody, mainnet execution, procurement and public release remain
held pending their separate approvals, including approved fee sheet
and named payments owner and approver where applicable. No gate
marked passed; no R3 or R4 finding closed.
