# Wave 1 durability and validation hardening sweep

This is a reference-scaffold test inventory, not production persistence approval or
an independent security review. The [wave 2 merge handoff](handoff/wave2-14-integrate-wave1-and-audit.md)
records that the separate harden loop ended after prompt 05. Reviewed the original
00–13 handoffs, their 00–05 harden notes, and wave 2's follow-ups through prompt 22.
The [audit status](audit/FIX-STATUS.md) and history record the original
AUD-003/004/063 fixes (f428ee2, ab87cfb, 0f4b216); AUD-081 and AUD-156 were
addressed in wave 2 prompts 17 and 19 for labels and runner respectively. Those
fixes do not automatically establish contracts for the separate wave 1 stores.

## Inventory at entry (bbcc18f)

| Package / handoff | File store | Codec / persistence format | Input parsers | Already covered by separate harden loop or inherited implementation |
|---|---|---|---|---|
| [project](handoff/01-project-domain-and-persistence.md) | FileRepository | tagged JSONL revision envelope | validateProjectConfig | AUD-003 persist then replay and optimistic retry; AUD-004 strict newline/UTF-8; AUD-063 strict duplicate versions; AUD-081/156 detached copies; malformed row diagnostics and write latch. Harden pass extended replay/clock/path/record validation. |
| [curve](handoff/02-curve-types-config-and-test-harness.md) | none | JSON planning config | parseConfigurationA | Hardened config exact integer tokens, duplicate fields, UTF-8, snapshots; no store contract. |
| [quote](handoff/03-quote-and-disclosure-types.md) | scripted in-memory source only | canonical JSON fingerprint | validateDisclosure / createDisclosure | Hardened structural/wire validation and alias isolation; no file log. |
| [lifecycle](handoff/04-lifecycle-types-and-transition-table.md) | FileEventLog | closed lifecycle JSONL, decimal bigint strings | decodeEvent, policy parser | AUD-003 persist-first/recursive append guard; AUD-004 strict framing/UTF-8; AUD-063 replay uniqueness; AUD-081/156 cloned event/read snapshots; numbered row errors, stopped writes, exact integer token validation, bound file path. |
| [projection](handoff/05-projection-and-discovery.md) | read-only FixtureReplaySource over runner FileEventStore | runner event JSONL; typed fixture envelope | assertFixtureEvent, isObservationTime, holder observations | Harden pass covered malformed envelopes, sparse input, independent reads, retries/gaps/torn partial coverage. Runner's own AUD-003/004/063/156 work inherited, not a new writer. |
| [ledger](handoff/06-ledger-schema-and-claims-status.md) | FileLedgerStore | closed record JSONL, exact decimal units | parseRecord / decodeRecord / parseLedgerConfig | No separate harden; initial contract already persisted first, refused torn/corrupt/duplicate rows, cloned reads, poisoned reads and writes. |
| [community](handoff/08-announcements-and-project-chat.md) | FileCommunityRepository, PreferenceStore.file (project adapter) | project tagged revision codec | validXPost, parseChatPolicy, markup boundary | No separate harden; project store inherits all five classes, local tests covered create-only journal and preference persistence. |
| [support](handoff/09-support-trail.md) | fileCaseRepository via CaseJournal (project adapter) | project tagged revision codec and support entry replay | secret screening, entry/timestamp validation | No separate harden; project persistence inherited, support revalidates domain history and sanitizes open failures. |
| [evidence](handoff/10-intelligence-evidence-layer.md) | none | evidence data only | evidence adapters | No separate harden; not an append-only store. |
| [market](handoff/11-token-marketplace.md) | ListingService with injected project Repository; WatchlistStore memory-only | project tagged revision codec | marketplace read-only inputs | No separate harden; project listing persistence inherits five classes. No disk watchlist store. |
| [paper](handoff/12-paper-account.md) | PaperLedger in-memory only | simulated receipts; no durable codec | parsePaperConfig | No separate harden; initial duplicate checks/snapshot isolation; disk-only contracts not applicable (Q08). |
| [harness](handoff/13-harness-and-seed.md) | no owned store; uses project/ledger/lifecycle/runner adapters | synthetic scenario/config JSON | parseHarnessConfig / parseScenario | No separate harden; reuses the referenced stores, no separate durable journal. |
| [API/server scaffold](handoff/07-api-scaffolding.md) | local in-memory draft idempotency | HTTP/JSON data | request boundary | No separate harden; not a wave 1 package-owned append-only file store or an effect fence. |

A strict journal refuses a corrupt/torn or duplicate persisted row rather than
repairing it or returning partial history. Its duplicate append contract can be a
no-op or an optimistic conflict; neither can append another row. After uncertain
writes no new record may be acknowledged by the same handle. Some existing
interfaces retain detached **last acknowledged** facts on reads; ledger instead
denies reads as well. The runner's partial-coverage event store has a different,
already tested contract. No cross-process locking, fsync, atomic financial effect
or production datastore is implied.

## Shared contract and outcome

The dev-only [contract](../packages/integration/test/store-contract.ts) exercises
the same independent journals through seven concrete adapters. It checks
mutation of nested input/returned rows, repeated reload, retries of acknowledged
identities, rejection of persisted duplicate rows, corrupt-row diagnostics,
torn tails without byte changes, and append failure both after a committed
prefix and on an empty journal. The original filesystem contents are restored
only by the test fixture, not by the implementation; a failed handle cannot
acknowledge a retry or fresh append even after that restoration. A validated
new handle can accept the previously unacknowledged identity. Existing
package-specific tests are retained.

| Package | New coverage / fix | File-only cases |
|---|---|---|
| project | Shared contract; strict raw revision version and unique envelope fields while retaining generic finite-number payload semantics. | All six classes. |
| lifecycle | Shared contract; hostile event, policy and codec inputs; no transition or reconciliation changes. | All six classes. |
| ledger | Shared contract; bind relative path at open; prevent lossy integer metadata in raw JSON, fatal config UTF-8, canonical nonnegative config integers. | All six classes; reads also denied after ambiguous writes. |
| community | Shared journal and preference-store contracts; validate persisted preference records (including superseded revisions); closed external-post reference input. | All six classes for both file adapters. |
| support | Shared public case-store contract; timestamp and scanner type tests. | All six classes; intentionally sanitized open error rather than raw row/error cause. |
| market | Shared file-backed listing contract and actual service review failure/reopen test; validate dense watchlist data and detached result before changing the map. | All six classes for the injected file repository; memory-only watchlist does not claim disk durability. |
| projection | Additional read-only inherited FileEventStore replay/corruption/alias and partial-coverage regression; observation timestamp hostile inputs. | N/A for owned writes; underlying runner contract and diagnostics remain unchanged. |
| paper | Memory-only rejected opening/duplicate/alias contract; reject sparse rank config. | N/A; no durable paper receipt store to reopen (Q08). No fill or valuation code changed. |
| harness | Config and scenario parser own their snapshots, reject malformed nested/dense data; existing deterministic seed/replay tests and reused store contracts retained. | N/A; no owned append-only writer. The seed artifact is not an append journal. |

The hostile-input suite covers every explicit `unknown` JSON value entry point
in the wave 1 packages, including internal-module exports in lifecycle and ledger,
the already hardened curve/quote parsers, and support's internal scanner and
timestamp checks. It uses bounded oversized strings, own reserved-key data,
wrong field types, unsafe integers, and signed decimal strings. Free-text fields
without a declared size limit are not assigned arbitrary new product limits.
Legitimate signed facts round trip; noncanonical or wrong-domain amounts are
refused rather than coerced. Generic JSON serializers are tested as serializers
rather than claimed to be schema validators. Evidence and market have typed
data/observation interfaces, not explicit unknown-value JSON parsers.

The migration gate checks the four reference SQL files (project and ledger):
sequential `NNN_slug.sql` names with a unique stable apply-once identity per
package, no destructive statements in the existing append-only schema convention,
and exact NUMERIC/TEXT base-unit column declarations (no floating-point types).
Protective trigger and REVOKE syntax is not mistaken for an attempted mutation.
Fourteen synthetic selftest controls exercise the check. This does not apply SQL,
prove PostgreSQL syntax/transactions/grants, or assert that executing a file twice
is safe.

## Findings / residual scope

| ID / class | Status | Location and test or conservative reproduction |
|---|---|---|
| AUD-003 | Closed for tested local strict-store contracts; original audit fix unchanged | FileRepository/FileEventLog/FileLedgerStore and wrappers; deterministic directory-at-journal-path write failure in the shared contract. No acknowledged duplicate advance, failed identity can be submitted to validated reopen. |
| AUD-004 | Closed for tested local strict-store contracts; original audit fix unchanged | Shared contract refuses unterminated tail without modifying bytes. Projection read-only adapter continues to report partial coverage. |
| AUD-063 | Closed for tested local strict-store contracts; original audit fix unchanged | Shared reload and duplicate persisted-row tests; project raw revision-envelope regression also refuses an imprecise version or repeated envelope field. |
| AUD-081 / AUD-156 | Closed for tested local strict-store contracts; previous labels/runner fixes unchanged | Shared nested input/read mutation checks and existing append-result isolation tests. Harness config/scenario parser snapshots now detached; watchlist validation occurs before map mutation. |
| HG-01 | Open (read-source interface / Q08 and Q09) | `packages/projection/src/source.ts:103–107`: the runner can diagnose malformed physical rows while its projection adapter sees only a snapshot. The read-only synthetic replay regression pins that the underlying diagnostic is retained and the projected coverage is only partial, not complete. Propagating qualified physical-row/extent metadata into a production source requires a decided source/coverage contract; no fabricated interval or confidence. |
| HG-02 | Local listing schema covered in [prompt 29](handoff/wave2-29-marketplace-read-paths.md); source/port qualification remains open (Q08, Q07, Q09) | The generic `@bark/project.Repository` still validates revision envelopes, not domain truth. `packages/market/src/listing.ts` now checks all retained listing decisions and audit continuity before returning or appending listing history; malformed legacy payloads are refused. The shared contract and local schema checks do not qualify origin evidence, approve admission rules, or select production bindings. |
| HG-03 | Open (raw file loader follow-up, beyond the already-decoded value parser contract) | `packages/community/src/policy.ts:52–53`, `packages/harness/src/config.ts:50–51`: raw config loaders still use ordinary JSON decoding before integer checks, so whole-value validation cannot distinguish a fractional spelling rounded to an integer before the value parser runs. The new hostile-value tests refuse unsafe integer values; a future raw-text loader sweep should retain original literal precision as the ledger/curve/lifecycle loaders do. No config policy or numeric limits inferred. |

**Wave 3 follow-up:** [prompt 50](handoff/wave3-50-harden-community-support.md)
addresses the community half of HG-03 with raw integer-token and duplicate
field checks. The harness half of this historical finding remains open;
the wave-2 inventory and original disposition above are unchanged.

**Wave 3 follow-up:** [prompt 51](handoff/wave3-51-harden-evidence-market.md)
adds seeded evidence/market read-model properties and local listing, search,
and private watchlist persistence models. It includes the search snapshot
store and account-scoped watchlist added after the entry inventory, checks
the existing HG-02 local schema contract, and does not qualify production
storage or source/admission policy. Evidence owns no journal.

All of these journals remain single-writer prototypes: cross-instance coordination,
fsync, detecting deletion of complete rows, recovery, SQL/JS domain parity, and
atomic effect coupling are not guaranteed. These are documented pre-existing
Q08 constraints, not a successful production durability claim. For support the
generic public open error is deliberate: corrupt data must not be echoed or
attached as a cause (an authorized private row-diagnostic channel is not selected).
Already-decoded JSON cannot recover upstream precision or repeated-key history,
and arbitrary data strings have no declared system resource/retention quota.
The [frontier TODO registry](frontier-todos.md) is unchanged.

**Wave 3 follow-up:** [prompt 52](handoff/wave3-52-harden-paper-harness.md)
extends the paper memory-only simulation/reporting contracts and synthetic
harness parser, deterministic scenario, read-model and seed artifact
checks. The remaining HG-03 harness loader gap is addressed with exact
integer-source validation (including embedded planning config), scoped unique
JSON object fields and strict UTF-8 decoding. The historical entry and
community follow-up above are retained. The same-intent seed concurrency checks establish complete final
synthetic snapshots, allowing explicit writer refusals. They do not
qualify an archival journal, production write coordination or financial
execution behavior.
