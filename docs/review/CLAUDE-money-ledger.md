# Claude review — money-ledger

## Header

- **Slice:** `money-ledger`
- **Scope:** `packages/ledger`, `packages/frontier-ledger`, `packages/frontier-settlement`, `packages/frontier-reconcile`, `packages/frontier-migration`, `packages/lifecycle`, `packages/projection`
- **Model and effort:** `fable` / `xhigh`
- **Head:** `74c3c9a5`
- **Date:** 2026-12-07
- Same-model review (Claude), fresh session; not an independent or human audit.

Review only. Nothing was fixed. The only files written are this report and `review-tests/money-ledger/`. No network, keys, funds, commits or validator were used; the `*.localnet.mjs` tests were read, not run.

## Summary

- All in-scope money code is synthetic and sealed to the frontier `test` profile; `requireDecision` always throws, the native guards and destination ports deny, and no in-scope path can sign, send or execute on any cluster. I found no way to reach mainnet execution from this slice.
- The exact-rational arithmetic in F5 (`exact.ts`, `splitCreatorShare`, holder weights, lot carry) held up: splits sum exactly, nothing is floored, residual fractions stay with the right-holder, and I found no rounding path that erodes an earned claim (decision 5).
- The one high finding is a fail-open in the F5 claims ledger: a finalized, verified debit of the project vault that is bound to no reservation is refused without being recorded and without holding the scope, so the ledger keeps treating the missing units as spendable.
- Three medium findings: the history wrapper silently drops evidence that carries a negative integer; reservations check only aggregate backing, so the first claimant can take backing that covers other beneficiaries' rights; and the projection RPC adapter allows mainnet reads under its own flag without the canonical `BARK_MAINNET_READ=1`.
- Seven low findings are fail-closed liveness traps, a dead F10/F8 composition with a test that cannot detect its own subject, a weak on-chain commitment in the localnet fixture, and money-critical invariants that exist only as TODO placeholders.
- All existing in-scope suites pass on `dist` (0 failures, 16 TODO). The four review tests written here all fail on the current code for the stated reasons.
- `packages/frontier-settlement` (A14c, `7b1bfbd2`) landed after the G8 model review, which states the package does not exist; I found no record of an independent review of it.

| Severity | Count |
| --- | --- |
| critical | 0 |
| high | 1 |
| medium | 3 |
| low | 7 |
| info | 4 |

## Findings

### CLAUDE-money-ledger-001 — Unexplained vault debit with no bound reservation is neither recorded nor held

**Fix status:** fixed in bark-recon #19.

- **Severity:** high
- **Location:** `packages/frontier-ledger/src/session.ts:370` (`settle`), `packages/frontier-ledger/src/session.ts:412` (`recordExpense`)
- **What is wrong:** `settle` looks up the reservation by `claimKey` and runs `check(claim, "no reserved claim")` before the mismatch branch. `check` throws a `RangeError`; nothing is pushed to `faults`, the effect is not committed, and `held` stays `false`. The same ordering exists in `recordExpense`, where a debit under any intent other than the reserved budget is refused as `"unreserved expense"`. A finalized, matched, complete, in-scope observation that units left `p.vault` is therefore discarded whenever it does not name an existing reservation. The mismatch branch just below (lines 373–378 and 413–419) does record and quarantine, but only for debits that name a reservation.
- **Evidence:** With `accrue(earning(8n))`, `collect(collection(8n))`, then `settle({...delivery(3n), claimKey: "never-reserved"})`: the call throws `RangeError: no reserved claim`; afterwards `snapshot().held === false`, `snapshot().faults.length === 0`, `balance("beneficiary-liabilities","available") === 8n`, and `canClaim(claim(8n), …) === true`. The vault physically holds 5. The existing test `packages/frontier-ledger/test/accounting.test.ts:129` ("§5a.3.11 an unexplained source debit holds the scope and preserves rights") only exercises a wrong amount against an existing reservation, so its title claims more than it checks.
- **Impact:** The design requires the opposite: `docs/frontier/claims-ledger.md:311` ("If physical loss or an unexpected debit is proved, record it even if it creates a shortage: make affected backing unavailable … rather than … leave fictitious funds available"), invariant 24 at `:573` ("Actual unexplained debit is recorded and quarantined, never payable backing") and vector 8 at `:648`. All four fund classes share the single `p.vault` (`collect`, line 230), so later reservations and handoffs proceed against units that are gone, and a later payout would physically draw on another class's money. This is exactly the case the hold exists for, since a debit with no reservation is by construction not authorized by this ledger. Caveat: the code is synthetic and `test`-profile only today, so there is no live exposure; the severity reflects that this is the core fail-closed control of the claims ledger.
- **Suggested fix:** For a qualified delivery or expense observation whose `source` is the project vault and whose debit is nonzero, record a fault and hold the scope when no matching reservation (or reserved budget) exists, the same way a bound mismatch is handled, and retain the observation so it can be reconciled later. Only refuse without a hold when the observation does not touch this vault. Add vectors for both paths and narrow or extend the §5a.3.11 test.
- **Related seeds:** R3-G5-002
- **Test:** `review-tests/money-ledger/CLAUDE-money-ledger-001.review.test.mjs`
  - Command: `node --test review-tests/money-ledger/CLAUDE-money-ledger-001.review.test.mjs` → `# tests 2`, `# pass 0`, `# fail 2`
  - Key failing lines: `unexplained vault debit left the scope open (held=false): 8 units still reported spendable, 5 exist` / `false !== true`; and `unexplained operating debit from the vault left the scope open` / `false !== true`

### CLAUDE-money-ledger-002 — History wrapper drops evidence that carries a negative integer

**Fix status:** fixed in bark-recon #19.

- **Severity:** medium
- **Location:** `packages/frontier-ledger/src/replay.ts:33`, `packages/frontier-ledger/src/replay.ts:65`
- **What is wrong:** `encode` writes every bigint as `{"integer":"<n>"}`, including negatives, but `decode` accepts only `/^(0|[1-9][0-9]*)$/`. In `append`, `decode(payload)` runs outside the `try`, before `apply` and before `record`. A command containing any negative bigint therefore throws `RangeError: invalid encoded integer` out of `append`: the session never sees it and no frame is written. `Delivery.otherDeltas` is `readonly bigint[]` (`session.ts:69`) and deltas are signed by nature.
- **Evidence:** After accrue 8, collect 8, reserve 3 through `openHistory`: `append({kind:"settle", args:[{...delivery(3n), otherDeltas:[-1n]}]})` throws, checkpoint bytes are unchanged, and `snapshot().held === false`. The same observation given to the session directly throws `unexplained delivery` and sets `held === true`; `otherDeltas:[1n]` through the wrapper returns `"refused"` and holds.
- **Impact:** The history wrapper is the only replayable, checkpointed path into the session. A delivery observation reporting an unexplained debit on another account (a negative delta) leaves no durable trace and no hold, while the mirror-image positive delta quarantines. The same applies to any negative field in any command. Fail-open on contradictory evidence, in the path meant to be the audit record.
- **Suggested fix:** Either make the codec round-trip signed integers, or perform the decode inside the guarded section so that an un-decodable command is recorded as a frame and, for observation commands, treated as contradictory evidence that holds the scope. Add a negative-value case to the history tests.
- **Related seeds:** R3-G5-004
- **Test:** `review-tests/money-ledger/CLAUDE-money-ledger-002.review.test.mjs` (not required at this severity; provided)
  - Command: `node --test review-tests/money-ledger/CLAUDE-money-ledger-002.review.test.mjs` → `# tests 3`, `# pass 2`, `# fail 1` (the two passing tests are controls)
  - Key failing line: `append() did not return an outcome for the observation: threw invalid encoded integer`

### CLAUDE-money-ledger-003 — Reservation checks aggregate backing only; first claimant can take others' backing

**Fix status:** fixed in bark-recon #19.

- **Severity:** medium
- **Location:** `packages/frontier-ledger/src/session.ts:278`
- **What is wrong:** `plan` admits a reservation when `balance("beneficiary-liabilities","available") >= r.amount` and the claimant's own lots cover the amount. Nothing compares backing with the sum of all outstanding rights and undistributed pools, and collected backing is not attributed to an earning or a beneficiary (`collect`, lines 232–235, posts class-level totals only). When less has been collected than earned, whoever claims first is funded in full.
- **Evidence:** Directions Alice 50% / Bob 50%, `accrue(earning(8n))`, `collect(collection(4n))`: Alice's `canClaim(claim(4n))` is `true` and the reservation succeeds; Bob then cannot reserve even 1 unit. With creator 40% / holder-pool 50% / charity-held 10%, earn 10, collect 4: Alice reserves all 4, leaving nothing behind the holder pool or the charity share.
- **Impact:** Contradicts `docs/frontier/claims-ledger.md:309` ("block affected reservations until full allocation backing proof (or explicitly approved, beneficiary-specific partial funding with no first-claim race)") and invariant 22 at `:571`. Rights are not deleted, so this is not a loss as long as the remaining fees are eventually collected; if they are not, the shortfall lands entirely on the slower beneficiaries and on holders and charity, whose pools cannot be claimed until a period closes. The behaviour is a policy choice the owner has not made (Q03).
- **Suggested fix:** Until a partial-funding policy is approved, refuse reservations unless available plus reserved backing covers the ceiling of all outstanding rights plus pending pools in the scope; or attribute each collection to earnings through a conserved manifest and let a lot be claimed only against its own funded part.
- **Related seeds:** R3-G5-002
- **Test:** `review-tests/money-ledger/CLAUDE-money-ledger-003.review.test.mjs` (not required at this severity; provided)
  - Command: `node --test review-tests/money-ledger/CLAUDE-money-ledger-003.review.test.mjs` → `# tests 2`, `# pass 0`, `# fail 2`
  - Key failing line: `Alice may reserve all 4 collected units although they back 8 units of rights shared equally with Bob` / `true !== false`

### CLAUDE-money-ledger-004 — Projection RPC adapter allows mainnet reads without `BARK_MAINNET_READ=1`

- **Severity:** medium
- **Location:** `packages/projection/src/sources/rpc.ts:32` (flag read), `packages/projection/src/sources/rpc.ts:38` (only gate), `packages/projection/src/sources/rpc.ts:40` (mainnet and `solana-unverified` accepted)
- **What is wrong:** `endpoint()` consults only the adapter's own `BARK_RPC_ALLOW_MAINNET`. With that flag set it accepts `https://api.mainnet-beta.solana.com` and any other non-relay HTTPS host (labelled `solana-unverified`, which may equally be mainnet). The canonical runner permission `BARK_MAINNET_READ` is never read anywhere in `packages/projection` or `packages/rpc`.
- **Evidence:** `new RpcEventSource({address, env:{BARK_RPC_URL:"https://api.mainnet-beta.solana.com", BARK_RPC_ALLOW_MAINNET:"1"}})` constructs with `chain === "solana-mainnet"`; an arbitrary HTTPS host constructs as `solana-unverified`. `docs/env.md` describes `BARK_MAINNET_READ` as the runner-only read authorization whose absence "denies mainnet reads", and separately documents the projection flags as scoped to the adapter, so the adapter is a documented second door rather than an accident.
- **Impact:** Reads only: the adapter is restricted to an allowlist of read methods with redirects refused, so there is no execution path. But the rule "mainnet reads only under `BARK_MAINNET_READ=1`" does not hold for this adapter, which is the same defect class as R3-RECON-005 (fixed for `scripts/program-drift.mjs` only). Secondary and uncertain: any loopback URL is labelled `solana-localnet` with no genesis check; the type comment says the label is a hint, not an attestation, so I record it only as a note.
- **Suggested fix:** Require `BARK_MAINNET_READ=1` in addition to the adapter flag for every host that is neither loopback nor the official devnet root, treating `solana-unverified` as mainnet for permission purposes. Update `docs/env.md` and the host-policy test accordingly.
- **Related seeds:** R3-RECON-005
- **Test:** `review-tests/money-ledger/CLAUDE-money-ledger-004.review.test.mjs` (not required at this severity; provided; construction does no I/O and a throwing fetch double is injected)
  - Command: `node --test review-tests/money-ledger/CLAUDE-money-ledger-004.review.test.mjs` → `# tests 3`, `# pass 1`, `# fail 2` (the passing test is a control)
  - Key failing line: `Missing expected exception: a mainnet RpcEventSource was constructed with BARK_MAINNET_READ unset`

### CLAUDE-money-ledger-005 — F10 localnet destination port can never bind in an F8 journal, and its offline test cannot detect that

- **Severity:** low
- **Location:** `packages/frontier-settlement/src/destination.localnet.ts:33`, `packages/frontier-migration/src/coordinator.synthetic.ts:129`, `packages/frontier-settlement/test/destination.synthetic.test.ts:9`
- **What is wrong:** The only contract `localFeeDestination` accepts has `predecessor: r.controller, successor: r.controller`. `MigrationJournal`'s constructor rejects any binding whose `rights.predecessor === rights.successor` with `Error("scope")`. So the port returns `"synthetic-bound"` only for a contract no F8 journal can hold, and `"denied"` for every contract F8 accepts. Separately, the one offline test builds a base receipt that is already invalid (`recipientCredit: 4n, paid: 5n`), so its patches `{}`, `{journal: ""}` and `{cluster: "devnet"}` are denied for that unrelated reason, and there is no positive control. Deleting the journal or cluster checks would not fail the test.
- **Evidence:** With `BARK_LOCALNET=1` and a balanced receipt, `port.assess(expected)` returns `synthetic-bound`; `MigrationJournal.ledger()({...label, route, mint, rights: expected})` throws `scope`; the F8 fixture's valid rights give `denied`. The positive path is asserted only in `settlement.localnet.mjs:184`, which needs a validator and calls `assess` directly, never through a journal.
- **Impact:** Fail-closed, no money effect. `packages/frontier-settlement/README.md:9` says the function "returns an F8 destination port", which is true of the type but not of any working composition. The offline suite gives no assurance about the acceptance logic.
- **Suggested fix:** Decide whether the single-controller fixture is meant to compose with F8. If so, give it distinct predecessor and successor evidence; if not, say so in the README. Make the offline base receipt valid, add a positive control, and vary one field per negative case.
- **Related seeds:** R3-G8-003
- **Test:** none (not required at this severity)

### CLAUDE-money-ledger-006 — Standalone session `sourceJournalHead` does not commit to rights

- **Severity:** low
- **Location:** `packages/frontier-ledger/src/session.ts:425`, used at `packages/frontier-settlement/test/settlement.localnet.mjs:111`
- **What is wrong:** A direct session's `sourceJournalHead` is `sha256(fingerprint([policy, journal]))`, where `journal` is the custody movement list only. Lots, reservations, receipts, faults and the hold flag are not covered. The localnet settlement fixture seals exactly this value on-chain as the "F5 commitment".
- **Evidence:** Two sessions with the same policy and `collect(collection(10n))`, one with `earning(10n)` and one with `earning(1000n)`, return identical `sourceJournalHead`. History snapshots are different: `replay.ts:75` overrides the field with the frame-chain head, which does cover everything.
- **Impact:** A commitment taken from a direct session does not pin who is owed what. In the fixture the on-chain root also binds destination, creator and units, which limits the consequence there. The G5 model review already warns not to treat the standalone digest as a history anchor; the new point is that the A14c fixture does.
- **Suggested fix:** Have the standalone digest cover the full accounting state, or remove it from direct sessions and require a history head wherever a commitment is sealed.
- **Related seeds:** R3-G5-004, F13-ASTRA-007
- **Test:** none (not required at this severity)

### CLAUDE-money-ledger-007 — First external receipt pins an unvalidated plan and fill, leaving the launch in permanent `plan-conflict`

- **Severity:** low
- **Location:** `packages/frontier-migration/src/coordinator.synthetic.ts:201`, `packages/frontier-migration/src/coordinator.synthetic.ts:169`
- **What is wrong:** On the first external receipt for a node, the worker stores `this.#plan` and `this.#fill` from the ports before `eligible`, `exactPlan` or any other check has run (lines 199–205). `denial()` later requires the current plan and fill to be deep-equal to the pinned copies. If the F4 fill was still pending or absent when the external receipt arrived, the pinned fill can never equal the resolved one.
- **Evidence:** Fixture with `fill.finalizedMatched = false`, external receipt for `install`: `step()` → `observe-external`. Set `finalizedMatched = true`: `step()` → `plan-conflict`, also after restart; with the receipt cleared → `exposure-held`. Same result when the fill port returns `undefined` first. Control with a ready fill closes normally.
- **Impact:** Fail-closed, but permanent: the journal can never graduate that launch, and an external actor's timing decides it. Synthetic model only.
- **Suggested fix:** Record the external observation without pinning, or pin only a plan and fill that have passed `eligible` and `exactPlan`.
- **Related seeds:** R3-G7b-004
- **Test:** none (not required at this severity)

### CLAUDE-money-ledger-008 — F4 journal allows at most one retry per step; a second retry is permanently fenced

- **Severity:** low
- **Location:** `packages/frontier-reconcile/src/journal.synthetic.ts:136`
- **What is wrong:** `#available` requires, for every earlier attempt at the same project and step, that `p.retryOf === other.id`. A second retry names the first retry as `retryOf`, so the original attempt fails this test and the plan is unavailable regardless of how cleanly both earlier attempts ended.
- **Evidence:** Plans A, B (`retryOf: A`), C (`retryOf: B`) with identical operation. A reserved then `preventDispatch` → `proven-no-dispatch`; B likewise; `reserve(C)` rejects with `shared effect fence`. Related and by design per the existing tests: a `partial` outcome also fences every later attempt in the project, including the continuation.
- **Impact:** Fail-closed liveness limit. Two proven non-dispatches (for example two expired blockhashes) leave the step unreachable. Uncertain whether one retry is intended; nothing in the tests or comments says so.
- **Suggested fix:** Accept a retry when every earlier same-step attempt is negatively resolved and the chain of `retryOf` links leads back to them, or document the single-retry limit.
- **Related seeds:** R3-G4-002
- **Test:** none (not required at this severity)

### CLAUDE-money-ledger-009 — F3 reservation can be committed while the F4 phase stays `intent`, with no way to release it

- **Severity:** low
- **Location:** `packages/frontier-reconcile/src/journal.synthetic.ts:194`, `packages/frontier-reconcile/src/journal.synthetic.ts:217`
- **What is wrong:** `reserve` awaits `commitReservation` and then re-checks the fence and authority (lines 194–195). If either check throws, the F3 reservation exists but no `reserved` entry is appended. `preventDispatch` requires phase `reserved` or `prevented`, so it refuses with `exposure cannot be excluded`.
- **Evidence:** A store that revokes authority during `commitReservation`: `reserve` rejects with `authority changed`; the F3 store holds the key; `preventDispatch` throws; status stays `unresolved`. `packages/frontier-reconcile/test/reference-model.synthetic.test.ts:29` asserts this end state (`keys.size` nonzero, `posts.size === 0`) as expected.
- **Impact:** Nothing was signed or exposed, so releasing is safe, yet the reserved budget stays held until authority returns and `reserve` is replayed. If authority never returns (creator departed), it is held indefinitely. Fail-closed.
- **Suggested fix:** Allow `preventDispatch` from phase `intent` when no exposure entry exists, posting the zero-effect terminal to F3.
- **Related seeds:** R3-G4-002
- **Test:** none (not required at this severity)

### CLAUDE-money-ledger-010 — One holder without a registered instruction blocks the holder-pool close for everyone

- **Severity:** low
- **Location:** `packages/frontier-ledger/src/session.ts:256`
- **What is wrong:** `close` requires exactly one registered instruction for every holder with positive weight and throws otherwise. Instructions are fixed when the session opens. A single unregistered holder makes the whole period unclosable, so no holder receives a lot.
- **Evidence:** 100% holder-pool policy, earn and collect 13, history with Alice (9) and an unregistered owner (1): `close` throws `RangeError: unknown holder instruction`; the pool lot stays `holder-pool 13/1`; Alice cannot claim. Control without the unregistered holder distributes 13 to Alice.
- **Impact:** The pool is preserved, so no right is eroded, but anyone who holds the token for part of a period without registering can stall distribution for all holders. Design-level and uncertain: the design does not say what should happen to an unregistered holder's share.
- **Suggested fix:** Keep the unregistered holder's exact share as a held lot bound to that owner and distribute the rest, or record the owner decision if blocking is intended.
- **Related seeds:** R3-G5-002
- **Test:** none (not required at this severity)

### CLAUDE-money-ledger-011 — Money-critical invariants exist only as TODO placeholders that cannot fail

- **Severity:** low
- **Location:** `packages/ledger/test/stubs.test.ts:57`, `packages/lifecycle/test/table.test.ts:213`, `packages/ledger/test/harness.synthetic.test.ts:153`, `packages/ledger/test/contract-kit.synthetic.test.ts:77`, `packages/lifecycle/test/contract-kit.synthetic.test.ts:68`, `packages/lifecycle/test/harness.synthetic.test.ts:187`, `packages/projection/test/pipeline.synthetic.test.ts:253`
- **What is wrong:** Sixteen tests are registered with `todo`. Seven name the core ledger rules (debits equal credits, no negative fund class, splits only from the creator share, sale never reduces an earned entitlement, claim replay pays once, LP principal untouched, fees not revenue) and have no body. Four lifecycle rules (no second effect while unreconciled, graduation conditions, departure never releases principal, direct path needs a funded pool) have empty bodies. The ledger harness TODO has a body that always throws; under `node:test` a failing `todo` test does not fail the run. The contract kits' deferred cases (12 in `packages/ledger/test-kit/index.ts`, 20 in `packages/lifecycle/test-kit/index.ts`) can never return `pass`: they report `frontier-pending` against the stubs and `vector-needed` against any implementation that returns normally.
- **Evidence:** Suite output: ledger 62 tests with 9 todo, lifecycle 77 with 6 todo, projection 132 with 1 todo, 0 failures.
- **Impact:** A green run says nothing about these rules. The model reviews already record this (G5 and G4 reports), so it is known; it is listed here because the test names read as coverage. Finding 001 is an example of a rule in this family that the direct F5 tests also miss.
- **Suggested fix:** Wire the placeholders to the F5 and F4 synthetic implementations where a direct test already exists, and remove or rename the ones that cannot be executed so that TODO counts are not mistaken for coverage.
- **Related seeds:** R3-G5-001, R3-G4-001
- **Test:** none (not required at this severity)

### CLAUDE-money-ledger-012 — Record codecs and stores accept negative amounts

- **Severity:** info
- **Location:** `packages/ledger/src/codec.ts:49`, `packages/ledger/src/codec.ts:50`, `packages/lifecycle/src/codec.ts:115`
- **What is wrong:** `@bark/ledger` accepts any bigint, including negatives, for record amounts, and the lifecycle codec accepts negative `units`. The SQL reference schemas do the same.
- **Evidence:** `InMemoryLedgerStore.append` of an entitlement with `amount: -5n` returns `appended`. The repository contract kit deliberately appends a large negative amount.
- **Impact:** None today: these stores are documented as structural, never a payment authority, and every policy function throws `FrontierPendingError`. It becomes relevant the moment anything sums these records.
- **Suggested fix:** Record explicitly which record kinds may be negative, and reject the rest at the codec.
- **Related seeds:** none
- **Test:** none

### CLAUDE-money-ledger-013 — Ledger record identity is unique per kind across all projects

- **Severity:** info
- **Location:** `packages/ledger/src/store.ts:22`, `packages/ledger/src/store.ts:26`
- **What is wrong:** `idKey` and `idempotencyKey` are `[kind, id]` and `[kind, idempotencyKey]`, with no project component. The lifecycle log scopes idempotency per launch.
- **Evidence:** Appending an entitlement, then the same record with a different `projectId`, throws `RecordConflictError: Duplicate ledger record id`.
- **Impact:** Fail-closed. One project's identifiers can block another's in a shared store. The two SQL references disagree on scope (`migrations/001_records.sql` global, `sql/0001_ledger_records.sql` per `store_id`).
- **Suggested fix:** Choose one scope and apply it to the in-memory store, the file store and both schemas.
- **Related seeds:** none
- **Test:** none

### CLAUDE-money-ledger-014 — Lifecycle event log file is created without a restrictive mode

- **Severity:** info
- **Location:** `packages/lifecycle/src/log.ts:131`
- **What is wrong:** `appendFileSync(path, line, "utf8")` creates the file with the process default mode, while the ledger file store passes `mode: 0o600` (`packages/ledger/src/store.ts:105`).
- **Evidence:** Source reading only; not exercised.
- **Impact:** The log holds launch identifiers, amounts and evidence references, not secrets. Inconsistent with the sibling store.
- **Suggested fix:** Create the file with `0o600`.
- **Related seeds:** none
- **Test:** none

### CLAUDE-money-ledger-015 — The frontier profile gate defaults to `test` in any unprofiled process

**Fix status:** fixed in bark-recon #20 (an unset `BARK_FRONTIER_PROFILE` is refused; only the offline node:test worker stands in for an explicit `test`).

- **Severity:** info
- **Location:** `packages/frontier-gates/src/profile.ts:6` (callee, outside the slice); relied on at `packages/frontier-ledger/src/session.ts:131`, `packages/frontier-migration/src/coordinator.synthetic.ts:8`, `packages/frontier-settlement/src/destination.localnet.ts:7`
- **What is wrong:** `parseProfile(undefined)` returns `"test"`. Every in-slice `profile !== "test"` check therefore passes in any process that does not set `BARK_FRONTIER_PROFILE`, not only in a test worker. `docs/env.md` describes a stricter rule for `@bark/compliance` (unprofiled ordinary processes deny).
- **Evidence:** With the variable unset, `profile === "test"` and `openSimulation` is importable and callable. `docs/frontier/decisions.json` still lists Q01, Q03, Q05, Q06 and Q08 as `unanswered`; `requireAssumption` requires exactly that, so recording the owner's 2026-12-06 answers there will make every synthetic entry point throw.
- **Impact:** No external effect is reachable: the code has no I/O and all outputs are labelled synthetic. The point is that the `test` check is a label, not a barrier, and should not be counted as one when F5 gains real ports.
- **Suggested fix:** Require an explicit `test` value (or a test-worker signal) before admitting synthetic mechanics, and plan how the assumption register changes when decisions are recorded.
- **Related seeds:** R3-G10-005
- **Test:** none

## Seed status table

| ID | Status | Evidence |
| --- | --- | --- |
| R3-G4-001 | still open | The twenty deferred lifecycle kit cases cannot return `pass` (`packages/lifecycle/test-kit/index.ts:48-66`); TODO at `packages/lifecycle/test/contract-kit.synthetic.test.ts:68`. |
| R3-G4-002 | still open | `reference-model.synthetic.test.ts` covers two-worker boolean schedules only; no independent monetary-state reference. Findings 008 and 009 are states it accepts. |
| R3-G4-003 | undetermined | Files are in `packages/frontier-e2e`, outside this slice. |
| R3-G4-004 | undetermined | Same; in-slice `Journal` remains in-process (`owners` WeakMap, `journal.synthetic.ts:44`). |
| R3-G5-001 | still open | Twelve `deferred(...)` cases in `packages/ledger/test-kit/index.ts` (helper at `:66`, cases from `:175`) cannot return `pass`; TODOs at `stubs.test.ts:57-63` and `contract-kit.synthetic.test.ts:77`. |
| R3-G5-002 | still open | Findings 001, 003 and 010 are concrete conservation and edge gaps the existing vectors do not cover. |
| R3-G5-003 | still open | Only `canClaim`, `reserve`, `handoff` and `reserveExpenses` call `requireHook` (`session.ts:304, 311, 354, 401`); observation paths accept fixture evidence with no role check. |
| R3-G5-004 | still open | History is an in-memory frame array (`replay.ts:52`); no snapshot-plus-tail interface. Findings 002 and 006 add to it. |
| R3-G5-005 | still open | `delivery.synthetic.ts` remains fixture-only. A14c localnet settlement now exists but is unreviewed and needs a validator. |
| R3-G7b-004 | still open | `MigrationJournal` state is in memory (`coordinator.synthetic.ts:106`, ledger closure `:109-124`). Finding 007 adds a permanent-hold case. |
| R3-G7b-005 | still open, partial fix present | Post-effect witness is recorded (`coordinator.synthetic.ts:148-152`) and enforced (`:171`); the witness itself is still a fixture port. |
| R3-G8-003 | still open; premise stale | `R3-REVIEW-G8.md:12` says no `packages/frontier-settlement` exists. A14c (`7b1bfbd2`) added it afterwards; no independent review recorded. Findings 005 and 006. |
| R3-G10-004 | still open | Hook coverage as under R3-G5-003; the matrix is an optional caller-supplied parameter (`session.ts:130`). |
| R3-G10-005 | still open | No F14 hook on `MigrationJournal.deliver` (`coordinator.synthetic.ts:134-139`) or on stage appends. See also finding 015. |
| R3-G11-005 | undetermined | `packages/launch` is outside this slice. |
| R3-RECON-005 | undetermined for the seed's own files; same class open in scope | `scripts/program-drift.mjs` not reviewed here. `RpcEventSource` has the same pattern (finding 004). |
| F13-ASTRA-001 | appears fixed | Every public session operation reads the shared clock first (`session.ts:432-437`); history test "direct session refuses a regressive sample" passes. |
| F13-ASTRA-002 | undetermined | The fix is in `packages/frontier-e2e`, outside this slice. |
| F13-ASTRA-007 | appears fixed, with a caveat | Labels at `session.ts:125-127`, lane check at `replay.ts:85`, history tests pass. Caveat: finding 006. |
| F13-RECON-001 | appears fixed | `discovery.ts:110` refuses non-synthetic provenance and `:126` carries it; `provenance.synthetic.test.ts` passes. |
| F13-RECON-002 | appears fixed | Four `F13-RECON-002` tests in `discovery-project-id.synthetic.test.ts` pass. |
| AUD-002 | appears fixed in the projection pipeline | Records are saved before any checkpoint (`pipeline.ts:530`); tests at `pipeline.synthetic.test.ts:98` and `:108` pass. The seed's own files are in `packages/stream`. |
| AUD-016 | undetermined | Seed files are outside the slice; the in-slice replay-order test (`source.test.ts:160`) passes. |
| AUD-017 | undetermined | Seed files are outside the slice. |
| AUD-049 | still partial | F4 keeps the exposure fenced after an ambiguous outcome (`jupiter.synthetic.test.ts:9` passes). The venue code is outside the slice. |
| AUD-050 | undetermined | Seed files are in `packages/launch`. The in-slice F5 split is exact with no residual (`session.ts:109-123`). |

## Coverage

**Source read fully**

- `packages/frontier-ledger/src`: `session.ts`, `replay.ts`, `exact.ts`, `bounds.ts`, `clock.ts`, `holders.ts`, `delivery.synthetic.ts`, `payment-review.synthetic.ts`, `index.ts`
- `packages/ledger/src`: `codec.ts`, `store.ts`, `status.ts`, `stubs.ts`, `config.ts`, `integer-json.ts`, `types.ts`, `harness.ts`; `migrations/001_records.sql`, `002_append_only.sql`, `sql/0001_ledger_records.sql`; `test-kit/index.ts`, `repository.ts`, `vectors.synthetic.ts`
- `packages/frontier-reconcile/src`: `model.synthetic.ts`, `guards.synthetic.ts`, `journal.synthetic.ts`, `scalar.synthetic.ts`, `index.ts`
- `packages/frontier-migration/src`: `coordinator.synthetic.ts`, `destination.ts`, `index.ts`
- `packages/frontier-settlement/src`: `destination.localnet.ts`, `index.ts`
- `packages/lifecycle/src`: `states.ts`, `events.ts`, `table.ts`, `guards.ts`, `transition.ts`, `policy.ts`, `reconciliation.ts`, `provider.ts`, `codec.ts`, `log.ts`, `harness.ts`; `test-kit/index.ts`; `sql/0001_lifecycle_log.sql`
- `packages/projection/src`: `source.ts`, `projection.ts`, `accounts.ts`, `discovery.ts`, `coverage.ts`, `observations.ts`, `holders.ts`, `policy.ts`, `privacy-view.ts`, `indexer-adapter.ts`, `pipeline.ts`, `pipeline-store.ts`, `pipeline-observer.ts`, `sources/rpc.ts`; `sql/0001_projection_checkpoints.sql`
- Callees: `packages/frontier-gates/src/*`, `packages/frontier-compliance/src/hooks.ts`, `packages/rpc/src/fetcher.ts` (read path), `docs/frontier/claims-ledger.md` (§4.3, §5, §5a.3 as cited), `docs/env.md`

**Tests read fully**

- `packages/frontier-ledger/test`: all seven files
- `packages/frontier-reconcile/test`: `fixture.synthetic.ts`, `store-schedules`, `reconciliation-vectors`, `guard-matrix`, `jupiter`
- `packages/frontier-migration/test`: `fixture.synthetic.ts`, `coordinator.synthetic.test.ts`
- `packages/frontier-settlement/test`: `destination.synthetic.test.ts`, `settlement.localnet.mjs`

**Tests read in part or by test name only**

- `packages/frontier-reconcile/test/reference-model.synthetic.test.ts` (first test only), `kits.synthetic.test.ts` (not read)
- `packages/ledger/test/*`, `packages/lifecycle/test/*`, `packages/projection/test/*`: test names for the larger files, plus the TODO sites and the RPC host-policy tests in full

**Not reached**

- `packages/lifecycle/test-kit/repository.ts`, `test-kit/vectors.synthetic.ts`, `schemas/*.json`
- `packages/projection/test-kit/*`, `packages/projection/test/fixtures/*`
- `packages/frontier-migration/test/coordinator-worker.localnet.mjs`, `handoff.localnet.mjs` and `test/fixtures/*` (searched, not read)
- Scripts spawned by in-scope tests: `scripts/frontier-ledger-properties.mjs`, `frontier-ledger-kit.synthetic.mjs`, `frontier-reconcile-kit.synthetic.mjs`, `frontier-reconcile-mutations.synthetic.mjs`, `frontier-migration-kit.synthetic.mjs`
- `programs/bark-settlement` and `programs/bark-liquidity-controller` (outside the slice; the A14c on-chain program has no review in this report)

**Dynamic checks**

- Existing suites on `dist`, all passing: ledger 62 (9 todo), frontier-ledger 46, frontier-settlement 1, frontier-reconcile 25, frontier-migration 25, lifecycle 77 (6 todo), projection 132 (1 todo).
- Findings 001–010, 012, 013 and 015 were reproduced against `dist`; 011 and 014 are from reading. Localnet tests were not run.
- Checked and found to behave as designed, so not reported: `reserveBatch` rollback, late earning after close (quarantines), over-budget expense (quarantines), cross-version fractional lots not combining, zero-weight holder period leaving the pool pending, RPC error text retaining the host only.
