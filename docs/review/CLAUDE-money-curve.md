# Claude review: money-curve

## Header

| Field | Value |
| --- | --- |
| Slice | `money-curve` |
| Scope | `packages/curve`, `packages/frontier-curve`, `packages/frontier-fees`, `packages/launch`, `packages/quote`, `packages/rewards`, `packages/pnl`, `packages/costs` |
| Model and effort | `fable` / `xhigh` |
| Head | `74c3c9a5` |
| Date | 2026-12-07 |
| Nature | Same-model review (Claude), fresh session; not an independent or human audit |

Review only. Nothing outside this file and `review-tests/money-curve/` was created or changed. No network, keys, funds, commits or pushes.

## Summary

- No critical or high finding. The slice is pure calculation: it holds no keys, opens no network connection and reads no secret. The only I/O is `loadConfigurationA` reading a JSON file and reads of `BARK_FRONTIER_PROFILE`. Mainnet execution is not reachable from this slice.
- The F1 curve arithmetic (`packages/frontier-curve/src/engine.ts`) held up under an independent randomized check written for this review (3,000 configurations × 2 reserve policies × 30 steps, 180,000 quotes, 0 violations of conservation, non-decreasing product, solvent full exit, backing ≥ net quote target at completion). The Configuration A figures (1bn / 800m / 200m / 25k) reproduce the stated opening and terminal prices exactly.
- Owner decision 5 (rounding must never erode earned claims) is not implemented anywhere in the slice. Every fee split floors the creator and beneficiary shares with no fractional carry, and several tests pin that behaviour as correct (001).
- The F1 engine has no completion latch. A sell is quoted from the sold-out state, backing drops below the graduation target and buys reopen. Tests assert this as expected (002).
- The legacy claim ledger lets a bucket's owner be replaced after funds accrue (003). The PnL engine nets fills quoted in different assets into one number, and the server wallet route publishes it without a warning (004).
- The remaining findings are validation gaps, mislabelled remainders, a fence that fails open when the profile variable is unset, and test-quality observations.
- Existing in-scope suites all pass at this head (curve 54 pass + 4 todo, frontier-curve 31, frontier-fees 13, launch 56, quote 75 pass + 14 todo, rewards 32, pnl 70, costs 18).

| Severity | Count |
| --- | --- |
| critical | 0 |
| high | 0 |
| medium | 4 |
| low | 9 |
| info | 2 |

No finding is critical or high, so no failing test was required. Evidence tests were still written for the four medium findings; each fails at this head for the stated reason.

## Findings

### CLAUDE-money-curve-001: Fee rounding erodes earned creator and beneficiary claims; no carry exists (owner decision 5)

**Fix status:** partly fixed in bark-recon #19 (the frontier-curve engine and the frontier-fees waterfall carry fee fractions across trades; `routePayout`, `splitSurplus` and `splitReferral` carry only when a caller passes a carry); legacy `launch.splitFee` still floors every share and gives the remainder to the protocol as `dust`, open (Q03-fenced fee code: a change needs the owner's sign-off).

- **Severity:** medium
- **Location:**
  - `packages/frontier-curve/src/engine.ts:55` (`splitFee`, allocation at lines 59-62)
  - `packages/frontier-fees/src/waterfall.ts:32` (aggregate ceil) and `:38-46` (largest-remainder units)
  - `packages/launch/src/routes.ts:130` and `:136` (`routePayout`)
  - `packages/launch/src/migration.ts:112-115` (`splitSurplus`)
  - `packages/launch/src/fees.ts:34-43` (`splitFee`, fenced)
  - `packages/rewards/src/referral.ts:84-86` (`splitReferral`)
- **What is wrong:** Owner decision 5 selected Q03 option B: publish rounding, preserve accrued creator and beneficiary claims including amounts too small to pay out, and let Bark keep a residual only inside its own approved allocation. No code in the slice does this.
  - F1 `splitFee` and F3 `waterfall` charge `ceil(gross × rate / 10000)` in aggregate, floor every component, then hand the leftover whole units to the largest remainders with ties going to `service` first. The fraction a component loses is not carried to the next trade.
  - F1 `EngineQuote.fees` is integers only; it has no exact-fraction witness. F3 rows do carry `exactUnits`, so a downstream ledger could build a carry, but nothing in the slice computes or tests one.
  - The legacy calculators floor each non-protocol share and give every remainder to the protocol. `routePayout`, `splitSurplus` and `splitReferral` have no Q03 fence (only `launch.splitFee` has one).
- **Evidence:** With the Configuration A provisional sheet (service 60, creator 3, restricted support 5, pool 12 bps):
  - gross 1,000 → allocation `[6, 0, 1, 1]`. The creator's exact share is 0.3 and it receives 0 on every such trade. Over 1,000 trades the creator earns 300 units and is allocated 0.
  - gross 100 → allocation `[1, 0, 0, 0]`. Service receives 1 whole unit for a 0.60 entitlement; creator, support and pool together earn 0.20 and receive nothing.
  - `routePayout(999n, [protocol 1 bps, creator 3333, referral 3333, holders 3333])` → 332 / 332 / 332 and protocol 3 (exact protocol share 0.0999).
  - Tests pin this as correct: `packages/frontier-curve/test/review.synthetic.test.ts:194-195` (`serviceBps 5, creatorBps 5` → `[1n, 0n, 0n, 0n]`), `packages/frontier-fees/test/vectors.synthetic.ts:4` (`common-1`), `packages/launch/test/launch.test.ts:96-102` ("rounding dust is assigned to the protocol, never lost").
  - The design documents already say the opposite: `docs/frontier/fees-and-consent.md:30` ("do not absorb dust into operating funds by default"), `:859` ("no algorithmic dust donation to Bark"), and `docs/frontier/claims-ledger.md:108` ("Legacy route/referral dust-to-protocol contradicts exact creator carry; do not invoke these calculators").
- **Impact:** Per trade the loss is below one base unit per component for F1/F3, so the money is small at 6 or 9 decimals. It is systematic, though: a creator on a 3 bps share earns nothing from any trade below 3,334 base units, and the tie order moves beneficiary fractions to Bark's service line. This is the behaviour decision 5 rules out. The modules are test-profile only today, so no user funds are affected yet; the risk is that the pinned vectors become the accepted semantics.
- **Suggested fix:** Decide where the carry lives and encode it. Either the fee allocators return per-component exact fractions and a carry-in/carry-out so cumulative allocation tracks cumulative entitlement, or the allocators stay per-trade and a ledger test proves that `settled + outstanding whole units + fractional carry = accrued` for every beneficiary. Change the tie order so residual units cannot move from beneficiaries to `service`. Put the Q03 fence on `routePayout`, `splitSurplus` and `splitReferral`, or remove them. Replace the pinned vectors once the owner's rule is recorded.
- **Related seeds:** AUD-050, R3-G3-004.
- **Test:** `review-tests/money-curve/CLAUDE-money-curve-001.review.test.mjs` (evidence, not required at this severity). `node --test review-tests/money-curve/CLAUDE-money-curve-001.review.test.mjs` → 4 of 4 fail:
  - `F3 waterfall: 1,000 trades of gross 1,000 …` — `expected: 300n, actual: 0n`
  - `service allocated 1 for an exact share of 6000/10000 while beneficiaries with 2000/10000 earned were allocated 0`
  - `F1 engine: …` — `expected: 300n, actual: 0n`
  - `legacy routePayout …` — `expected: 3329667n, actual: 3320000n`

### CLAUDE-money-curve-002: F1 engine has no completion latch; sells from the sold-out state withdraw the graduation backing and reopen the sale

**Fix status:** fixed in bark-recon #19.

- **Severity:** medium
- **Location:** `packages/frontier-curve/src/engine.ts:167-181` (sell branch; the only refusal is `oversell` at line 177). Compare the buy branch at `:149` (`sale closed`).
- **What is wrong:** `quote()` refuses a buy when `remaining === 0n` but has no matching rule for sells. The state type has no completed or graduated flag. From the terminal state (all sale inventory sold, backing at or above the net quote target) a sell is quoted normally, and the returned state accepts buys again.
- **Evidence:**
  - Configuration A shape at 6 decimals, both reserve policies: after the final fill, selling half the sale inventory is quoted; backing falls from 25,000,000,000 to 5,000,000,000 (target 25,000,000,000) and `tokensSold` returns to 400,000,000,000,000.
  - The in-package venue model closes both sides at the threshold: `packages/frontier-curve/src/model.synthetic.ts:71` (`if (s.raised >= s.threshold || …) return { …, status: "closed" }`).
  - Tests assert the engine behaviour as expected: `packages/frontier-curve/test/engine.synthetic.test.ts:72-76` (sell from `terminal` succeeds) and `packages/frontier-curve/test/review.synthetic.test.ts:244-246` (sell the entire sale from the completed state).
  - The parity witness has the same gap: `packages/frontier-curve/src/parity.synthetic.ts:61-63` treats a sell as refused only when it exceeds holdings or backing.
- **Impact:** If an integration relies on the engine alone between the final fill and migration, a holder can sell back through the curve, the pool is seeded with less than the 25k net quote target, and the sale is no longer complete. Owner decision 1 asks for graduation to be tested against the Configuration A figures; no test covers "no trade after completion".
- **Uncertain:** The design document (`docs/frontier/curve-engine-and-final-fill.md`) does not say which layer owns the latch. It may be intended for the venue program or the migration coordinator, both outside this slice. Within the slice nothing states or tests that, and the tests above positively assert the opposite.
- **Suggested fix:** Give the engine state an explicit completed status set by the final fill, and refuse both sides from it. If the latch is meant to live elsewhere, document that in the engine, keep the full-exit solvency check as a clearly labelled hypothetical, and add a caller-level test that no trade is accepted after completion.
- **Related seeds:** R3-G2-002.
- **Test:** `review-tests/money-curve/CLAUDE-money-curve-002.review.test.mjs` (evidence). `node --test review-tests/money-curve/CLAUDE-money-curve-002.review.test.mjs` → 4 of 4 fail:
  - `Missing expected exception (RangeError): sell quoted from the completed (graduation) state`
  - `backing fell from 25000000000 to 5000000000 (target 25000000000) and tokensSold reopened to 400000000000000`
  - ConservativeIntegerPolicy: `backing fell from 25000000003 to 5000000001 …`

### CLAUDE-money-curve-003: `ClaimLedger` lets a bucket's owner be replaced after funds accrue, and accrues into buckets with no owner

**Fix status:** partly fixed in bark-recon #19 (an owner cannot be replaced after funds accrue, and a bucket funded while it had no owner cannot be given one afterwards); `accrue` still accepts funds into a bucket with no owner, and those funds can then never be claimed, against owner pick O5 (9 Dec 2026: no earned fee may be stranded), open.

- **Severity:** medium
- **Location:** `packages/launch/src/claims.ts:46-51` (`setPolicy`), `:54-59` (`accrue`)
- **What is wrong:** The comment on `setPolicy` says the policy "Must be set before anything accrues into it". Neither half is enforced. `setPolicy` overwrites an existing policy unconditionally, including for a bucket with a balance. `accrue` does not check that a policy exists. The class's stated invariant is that a claim "can only be paid to the address the policy names"; that holds only while the policy cannot change.
- **Evidence:** Set the creator policy, accrue 1,000, call `setPolicy("creator", { claimer: "attacker", permissionless: false, canonicalDestination: "attackerATA" })`. Then `claim("creator", "attacker", "attackerATA")` returns `{ ok: true, amount: 1000n }` and the creator's own claim returns `not-authorized`. Separately, `new ClaimLedger().accrue("creator", 1000n)` succeeds with no policy declared.
- **Impact:** This is an in-memory model with no authentication of its own, and its only consumer outside the package is a type re-export (`packages/ledger/src/index.ts:2`). The risk is that the model is the reference for the claim invariant: a program or service built to it would let whoever can declare a policy redirect accrued creator fees. Related path: `toClaimPolicies` can already produce the overwriting input (see 006).
- **Suggested fix:** Make the policy write-once per bucket (or changeable only when the balance is zero and by an explicit, separately authorised operation), and refuse accrual into a bucket that has no policy. Add tests for both.
- **Related seeds:** none.
- **Test:** `review-tests/money-curve/CLAUDE-money-curve-003.review.test.mjs` (evidence). `node --test review-tests/money-curve/CLAUDE-money-curve-003.review.test.mjs` → 2 of 2 fail:
  - `an accrued creator balance cannot be redirected …` — `expected: false, actual: true` (the attacker's claim succeeded)
  - `Missing expected exception: accrued 1000 into a bucket that has no policy`

### CLAUDE-money-curve-004: PnL nets fills quoted in different assets as one unit; the server wallet route and leaderboard publish the result unflagged

**Fix status:** fixed in bark-recon #28.

- **Severity:** medium
- **Location:** `packages/pnl/src/pnl.ts:128-129` (`computePosition` selects by wallet and mint only), `:166-196` (FIFO loop); `packages/pnl/src/leaderboard.ts:45-48`; caller `packages/server/src/server.ts:900-913`
- **What is wrong:** `Fill.quoteMint` is carried through extraction, and `computePosition` rejects only the literal `"unknown"` (`pnl.ts:143`). It never compares `quoteMint` (or `quoteDecimals`) across the fills it nets. Cost basis from one quote asset is subtracted from proceeds in another. `walletLeaderboard` then sums `realizedPnl` and `quoteSize` across mints and denominations.
- **Evidence:**
  - Buy 100 base for 1,000,000,000 lamports (SOL), sell the same 100 base for 150,000,000 micro-USDC. `computePosition` returns `realizedPnl: -850000000n`, `oversold: false`, `orderUnknown: false`.
  - `walletLeaderboard` ranks the wallet with `realizedPnl -850000000`, `volume 1150000000`, `incomplete: false`.
  - `/wallets/:address` (`server.ts:896-930`) sums `position.realizedPnl` and its `missing` list has no entry for mixed denominations (and none for `oversold`).
  - The CLI already refuses this input: `packages/cli/src/commands/fill-input.ts:82` ("mixed quote denominations cannot be aggregated by this report"). `packages/pnl/src/fills.ts:91-92` records the gap as deferred ("Denomination-aware report grouping remains a separate F16 boundary").
  - `packages/pnl/src/reporting-cost.ts` groups by denomination correctly, so the fix pattern exists in the package.
- **Impact:** A wallet that trades one token against two quote assets gets a realized PnL that is not in any unit, shown as exact. The same number orders the leaderboard. This is a display and reporting error, not a custody one.
- **Suggested fix:** In `computePosition`, either refuse fills whose quote identity differs or return one position per quote asset with an explicit flag. Have the server route and leaderboard report per denomination, or mark the result incomplete when more than one is present. Also surface `oversold` in the route's `missing` list.
- **Related seeds:** AUD-021, AUD-053, AUD-054 (their named defects are fixed; this is the remaining denomination gap).
- **Test:** `review-tests/money-curve/CLAUDE-money-curve-004.review.test.mjs` (evidence). `node --test review-tests/money-curve/CLAUDE-money-curve-004.review.test.mjs` → 2 of 3 fail (the first is a passing precondition):
  - `realizedPnl -850000000 = 150,000,000 micro-USDC - 1,000,000,000 lamports, returned with no refusal and no flag`
  - `ranked with realizedPnl -850000000 and volume 1150000000 (lamports + micro-USDC), incomplete=false`

### CLAUDE-money-curve-005: Legacy launch validators accept NaN, fractional, wrong-typed and unknown-enum values

- **Severity:** low
- **Location:** `packages/launch/src/config.ts:87`, `:90`, `:105-121`; `packages/launch/src/reserved.ts:52`, `:66`; `packages/launch/src/routes.ts:64`, `:90`
- **What is wrong:** Range checks use only `<` and `>`, which are false for `NaN`, and nothing checks integrality or type. Enumerated fields are not checked at all.
- **Evidence:** All of these return an empty error list:
  - `validateLaunchConfig` with `onCurveBps: NaN`, `creatorFeeBps: NaN`, `creatorFeeBps: 12.5`, `feeSchedule.mode: "quadratic"`, `migration: "evil"`, or `totalSupply: "5"`.
  - `validateReserved` with `reservedBps: NaN`, or round shares `[2500.5, 7499.5]`.
  - `validateRoutes` with bps `5000.5` and `4999.5`.
  
  Later use throws an unrelated `RangeError` from `BigInt()` (`splitFee`, `reservedAmount`, `releasedAmountAt`, `routePayout`) or silently proceeds (`feeAtPeriod` with mode `"quadratic"` returns 224 for cliff 500, floor 100, 10 periods, period 5: the exponential branch).
- **Impact:** A configuration reported as valid fails at the point of payment or follows an unintended fee curve. Fail-late rather than loss of funds.
- **Suggested fix:** Require safe integers for every bps and count field, bigint for supply and lamport fields, and membership for `mode`, `migration`, `venue` and similar enums. `packages/rewards` already does this (`Number.isInteger` checks) and is the pattern to copy.
- **Related seeds:** AUD-060 (same class, fixed there for rewards only), AUD-105, R3-G11-007.
- **Test:** none (low).

### CLAUDE-money-curve-006: Fee routes do not validate `bucket`; `toClaimPolicies` silently overwrites and can merge two recipients into one policy

- **Severity:** low
- **Location:** `packages/launch/src/routes.ts:53-101` (no `bucket` check), `:145-149` (`policies.set(route.bucket, …)`), `:146` (PDA claimer is `seeds.join("/")`)
- **What is wrong:** `validateRoutes` checks route `id` uniqueness but never looks at `bucket`. Two routes may share a bucket, or a route's bucket may not match its id. `toClaimPolicies` then keeps only the last policy for that bucket. For PDA destinations the claimer and destination are the seed strings joined with `/`, which is ambiguous (`["a/b"]` and `["a","b"]` collide) and is not an address.
- **Evidence:** Routes `creator → wallet C, bucket "creator"` and `referral → wallet R, bucket "creator"` validate cleanly; `toClaimPolicies` returns one policy. Whichever route comes last owns the bucket, and the other recipient's accruals are claimable only by it.
- **Impact:** A mis-built or hostile route table redirects one recipient's accrued fees to another with no validation error. Model code only; combines with 003.
- **Suggested fix:** Require each bucket to appear once and to correspond to its route id, and represent PDA destinations as a structured value rather than a joined string.
- **Related seeds:** none.
- **Test:** none (low).

### CLAUDE-money-curve-007: `cashbackLamportsPrecise` does not validate the rate at use; a negative rate yields a negative rebate

- **Severity:** low
- **Location:** `packages/rewards/src/cashback-precise.ts:63-67`
- **What is wrong:** The integer-bps sibling validates the tier at use (`packages/rewards/src/cashback.ts:84`). The precise variant validates only in `validatePreciseProgram` (`:46`), which callers are not forced to run.
- **Evidence:** `cashbackLamportsPrecise(1_000_000n, { cashbackCentiBps: -25000 })` returns `-25000n`. A fractional rate throws a bare `RangeError` from `BigInt()`. A rate above the whole is capped to the fee rather than refused.
- **Impact:** A negative rebate fed into a net-fee calculation increases the charge. Requires a bad tier object, so low.
- **Suggested fix:** Apply the same at-use integer and range check as `cashbackLamports`.
- **Related seeds:** AUD-060 (marked fixed; this path was missed), AUD-112.
- **Test:** none (low).

### CLAUDE-money-curve-008: `ReferralSplit.dust` is the platform's entire remainder, not rounding dust

**Fix status:** partly fixed in bark-recon #19 (the field comment now says the platform keeps it, and each level's fraction below one lamport is returned in `carry`); the platform share and the rounding residue are still one field named `dust`, pinned by the rewards tests, open.

- **Severity:** low
- **Location:** `packages/rewards/src/referral.ts:71` (field comment), `:86` (`dust: feeLamports - total`)
- **What is wrong:** The field is documented as "Rounding remainder that stays with the platform". It is the whole fee minus referral payouts, so it includes the platform's intended share. This is the labelling defect AUD-050 describes for `launch.splitFee`, in a second place.
- **Evidence:** `splitReferral(1_000_000n, { levelShareBps: [2000, 700, 300], maxTotalBps: 3000 })` → `total 300000`, `dust 700000n`. Tests pin it: `packages/rewards/test/rewards.test.ts:56` (`dust === 7_000n` on a 10,000 fee) and `packages/rewards/test/axiom-programs.test.ts:21` (`dust === 650_000_000n`).
- **Impact:** Any disclosure or reconciliation that reads `dust` as rounding reports 65-70% of the fee as dust, and true rounding residue cannot be told apart from platform revenue. That blocks the "publish rounding" half of decision 5.
- **Suggested fix:** Return the platform share and the true rounding residue as separate fields, and update the tests.
- **Related seeds:** AUD-050.
- **Test:** none (low).

### CLAUDE-money-curve-009: Axiom cashback fixtures feed volume-basis rates into a fee-basis API

- **Severity:** low
- **Location:** `packages/rewards/test/axiom-programs.test.ts:24-32` (rate table), `:42-45` (use); `packages/rewards/test/cashback-precise.test.ts:6-13`
- **What is wrong:** The table states each tier's `cashbackBps + netFeeBps === 100`, so the unit is basis points of trade volume with a 100 bps gross fee (Wood = 5 of 100, i.e. 5% of the fee). The same numbers are then passed to `cashbackLamports(fee, …)` and to the centi-bps variant (500..2500), which treat the rate as a share of the fee: Wood becomes 0.05% of the fee, 100 times smaller.
- **Evidence:** `axiom-programs.test.ts:42-45` asserts `rebate === cashbackBps × fee / 10_000` for a fee of 10,000,000 lamports, i.e. Wood pays 5,000 lamports where the table's own arithmetic implies 500,000. The test at `:34-38` asserts the volume-basis identity on the same constants.
- **Uncertain:** The published Axiom schedule was not checked (no network access). The inconsistency is internal to the file and does not depend on it.
- **Impact:** Tests only. The fixtures do not demonstrate what their header claims ("Axiom's published numbers, run through Bark's own validators"), and would understate rebates 100-fold if promoted to a default programme.
- **Suggested fix:** State the basis of every rate in the fixture and convert before calling a fee-basis function, or add a volume-basis function. Remove the stale "milli-bps" comment at `:51`.
- **Related seeds:** R3-G11-008, AUD-112.
- **Test:** none (low).

### CLAUDE-money-curve-010: Migration planning accepts negative thresholds and reserves, and the split-fee-key check covers one side only

- **Severity:** low
- **Location:** `packages/launch/src/migration.ts:70` (fee-key check), `:105` (only `reserve < threshold` is refused), `:137` (sign check covers base amounts only), `:143-144`
- **What is wrong:**
  - `planMigration` and `splitSurplus` never check that `thresholdLamports` or `quoteReserveLamports` are non-negative. A negative threshold becomes `poolQuoteLamports`.
  - The `fee-key-split-without-platform-share` rule says a split key "needs a non-zero share for both owners" but tests only `surplusCreatorBps === 0`. `surplusProtocolBps: 0` with a split key passes.
  - Surplus bps are not checked for integrality (see 005).
  - `poolBase` is optional and defaults to `0n` (the open seed R3-G11-005).
- **Evidence:** With `BARK_FRONTIER_PROFILE` unset, `splitSurplus({ quoteReserveLamports: -5n, thresholdLamports: -10n, … }, { surplusCreatorBps: 3333, surplusProtocolBps: 6667 })` returns `{ surplus: 5n, creator: 1n, protocol: 4n, dust: 1n }`.
- **Impact:** A plan built from a wrong account read is accepted instead of refused. Planning model only.
- **Suggested fix:** Refuse negative lamport inputs, check both sides of the split-key rule, require `poolBase`.
- **Related seeds:** R3-G11-005, AUD-099.
- **Test:** none (low).

### CLAUDE-money-curve-011: Cost model enters an unknown sender price as $0 in the monthly total

**Fix status:** fixed in bark-recon #25.

- **Severity:** low
- **Location:** `packages/costs/src/costs.ts:108-114`; dead branch at `:132`
- **What is wrong:** When `senderTpsPeak` exceeds the largest published tier, the sender line is added with `usdPerMonth: 0` and basis `"estimate"`, and that zero flows into the total. The price is unknown ("enterprise pricing is negotiated"), not zero. Separately, `basis: wallet.withinFreeTier ? "published" : "published"` has identical arms, so wallet cost outside the free tier is always labelled published.
- **Evidence:** `monthlyCost` with `senderTpsPeak: 100` returns a sender line `{ usdPerMonth: 0, basis: "estimate" }` and a total that omits sender cost with no marker on the total.
- **Impact:** Planning figures understate cost at exactly the scale where it matters. No funds involved.
- **Suggested fix:** Represent the line as unknown and mark the total as a lower bound; fix or remove the ternary.
- **Related seeds:** none.
- **Test:** none (low).

### CLAUDE-money-curve-012: The frontier profile fence fails open when the variable is unset, and most legacy money calculators have no fence

**Fix status:** partly fixed in bark-recon #20 (an unset profile is refused instead of read as `test`); `routePayout`, `splitSurplus`, `splitReferral`, both cashback functions and `feeAtPeriod` still have no Q03 fence, open.

- **Severity:** low
- **Location:** `packages/frontier-curve/src/index.ts:7`; `packages/frontier-fees/src/guard.ts:4`; callee `packages/frontier-gates/src/profile.ts:6` (outside the slice); contrast `packages/launch/src/fees.ts:30`
- **What is wrong:** `parseProfile(undefined)` returns `"test"`. A process started without `BARK_FRONTIER_PROFILE` therefore loads the provisional F1 engine and F3 fee waterfall as if in the test profile. `launch.splitFee` does the opposite and requires the literal value `test`. The other legacy calculators (`routePayout`, `splitSurplus`, `splitReferral`, both cashback functions, `feeAtPeriod`) have no fence at all, although their rounding and basis are the same open Q03 question.
- **Evidence:** With the variable unset: `frontier-curve/dist/src/engine.js` and `frontier-fees/dist/src/waterfall.js` import successfully; `launch.splitFee` throws `Owner decision Q03 pending`; `routePayout`, `splitSurplus` and `splitReferral` run. With `BARK_FRONTIER_PROFILE=devnet` the engine import is refused (`OwnerDecisionPending`), which is correct.
- **Impact:** The fence protects only deployments that remember to set the variable. Nothing in the slice executes transactions, so this cannot move funds by itself; it weakens the guarantee that provisional money maths cannot run outside tests.
- **Also noted (outside the slice):** `docs/frontier/decisions.json` still lists all 26 questions as `unanswered` although owner decisions dated 2026-12-06 exist. `requireAssumption` passes only while a row is unanswered, so recording the decisions will (correctly) stop these modules loading until they are revisited.
- **Suggested fix:** Require an explicit profile and treat an unset variable as a refusal, as `launch.splitFee` does. Apply one fence rule to every Q03-dependent calculator.
- **Related seeds:** AUD-050, R3-G10-004 (shared fence qualification).
- **Test:** none (low).

### CLAUDE-money-curve-013: Quote disclosure validator accepts negative base units and zero denominators

**Fix status:** fixed in bark-recon #27.

- **Severity:** low
- **Location:** `packages/quote/src/disclosure.ts:71-73` (bigint check is type-only), `:104`, `:107`
- **What is wrong:** `validateDisclosure` checks that `units`, `numerator` and `denominator` are bigints and nothing more. Negative amounts and `denominator: 0n` (or negative) pass. The JSON schema pattern for units (`^(0|-?[1-9][0-9]*)$`) also admits negatives.
- **Evidence:** `validateDisclosure` returns `[]` for a disclosure with negative `units` and for an `exactUnits` of `{ numerator: 1n, denominator: 0n }`.
- **Uncertain:** The validator may be intended as structural only, with sign and range enforced by F3 (`packages/frontier-fees/src/guard.ts` `amount()` does enforce `0 ≤ n ≤ 2^64−1`). Nothing in `packages/quote` says which fields may legitimately be negative.
- **Impact:** A disclosure with an undefined fraction or a negative fee passes the gate that a consumer is most likely to trust. Also noted: `canonicalJson` encodes a bigint as its decimal string, so `{a: 5n}` and `{a: "5"}` hash identically; this is harmless only while every hashed object has passed the validator.
- **Suggested fix:** Require positive denominators, and non-negative units wherever a signed amount is not explicitly part of the type.
- **Related seeds:** R3-G11-004.
- **Test:** none (low).

### CLAUDE-money-curve-014: Fee-schedule preview uses floating point and an unknown mode falls through to the exponential curve

- **Severity:** info
- **Location:** `packages/launch/src/fee-schedule.ts:52`, `:57-58` (`Math.round`, `Math.pow`); mode handling at `:44-57`; claim at `:11`
- **What is wrong:** The header says the schedule is defined so it can be "reproduced on chain", but the exponential branch uses `Math.pow` on doubles and `Math.round`, which an integer program will not reproduce bit-for-bit at every period. A `mode` that is not `fixed` or `linear` is treated as `exponential` with no check.
- **Evidence:** `feeAtPeriod({ mode: "quadratic", cliffBps: 500, floorBps: 100, periods: 10 }, 5)` returns 224.
- **Impact:** Preview only, not on a payment path. A one-bps disagreement between preview and program would be a disclosure error.
- **Suggested fix:** Define the schedule in integer arithmetic (or a published table) and refuse unknown modes.
- **Related seeds:** R3-G11-007, AUD-105.
- **Test:** none.

### CLAUDE-money-curve-015: Test and gate quality observations

**Fix status:** partly fixed in bark-recon #19 (the tests that asserted sells from the completed state now expect the completion latch); the property suite still passes only when every seed throws `infeasible allocation`, the parity corpus is still one parameter family, the `todo` placeholders remain, and the `dust` pins (008) and the `launch.test.ts:96` rounding-dust pin (001) are unchanged, open.

- **Severity:** info
- **Location:** `scripts/frontier-curve-contract.synthetic.mjs:30-32`; `packages/frontier-curve/test/fixtures/corpus.synthetic.ts`; `packages/curve/test/*.ts` and `packages/quote/test/*.ts` (`todo` entries); tests cited in 001, 002 and 008
- **What is wrong:**
  - The contract script's `properties` suite passes only when `runCurveProperties` **throws** `infeasible allocation` for every seed. The v1 property harness therefore never evaluates a single property against the F1 engine. Property coverage comes from the package's own fast-check tests, written alongside the engine.
  - The final-fill parity corpus is one parameter family (sale = 2n, net pool = n, target = 3n) at 40 scales × 3 crossing modes, plus one exact-out witness. It has no nonzero-fee final fill at the Configuration A ratio (4:1).
  - 18 `todo` placeholders with empty bodies (4 in `packages/curve/test`, 14 in `packages/quote/test`) stand in for the independent acceptance cases and recorded-transaction parity. The curve contract kit reports 15 `vector-needed` rows and the quote kit 17 non-pass rows of 53. The gate scripts assert exactly those counts (`scripts/frontier-curve-contract.synthetic.mjs:20`, `scripts/frontier-fees-kit.synthetic.mjs:20-22`), so they pass while the rows remain unfilled.
  - Several tests pin behaviour that this review reports as defective: fee tie vectors (001), terminal-state sells (002), `dust` values (008), "rounding dust is assigned to the protocol" (001).
- **Impact:** Green suites overstate assurance. None of these is a gate that silently passes on broken code, but none would catch 001 or 002 either.
- **Suggested fix:** Supply the feasible parameter set so the v1 properties actually run, widen the corpus to the Configuration A ratio with fees, and track the placeholders as open work rather than passing tests.
- **Related seeds:** R3-G2-002, R3-G7a-003, R3-G3-004.
- **Test:** none.

## Seed status table

| Seed | Status | Evidence |
| --- | --- | --- |
| R3-G2-001 | appears fixed | `EngineQuote` now returns `reserveStage`, `rawFloor`, `incrementalPrincipalExcess` and `unusedInput` (`packages/frontier-curve/src/engine.ts:160-163`, `:184-185`); pinned in `review.synthetic.test.ts`. |
| R3-G2-002 | still open | v1 property harness run is asserted to throw (`scripts/frontier-curve-contract.synthetic.mjs:30-32`); no independent floor-optimality oracle. See 015. |
| R3-G2-003 | appears fixed | Boundary and differential vectors pinned (`review.synthetic.test.ts:188-195` and following). Some pinned vectors encode the behaviour in 001. |
| R3-G3-001 | still open | Review binding exercised only through `InMemorySerializableStore`; refusal matrix partial. |
| R3-G3-002 | still open | No durable store in the package; `store.ts:110` notes the adapter must qualify its own durable anchor. |
| R3-G3-003 | still open | `packages/frontier-fees/sql/0001_f3_consent.sql` transaction template is a comment block; no executed parity test. |
| R3-G3-004 | still open | Vectors cover the common sheet only; no independent witness for cumulative allocation or carry (001). |
| R3-G3-005 | appears fixed | `packages/frontier-fees/src/outcome.ts:23`, `:29-30` include withholding in the expense projection. |
| R3-G7a-003 | still open | Corpus is one parameter family with zero-fee parity parameters (`parity.synthetic.ts:20`); see 015. |
| R3-G7a-004 | still open | `packages/frontier-curve/src/corpus.ts:50` returns `discovery: { status: "not-scanned", count: null }`, verdict `unqualified`. |
| R3-G10-004 | cannot be determined | Evidence and revocation fence live mostly outside this slice. The in-slice fence fails open when the profile is unset (012). |
| R3-G11-004 | cannot be determined | Normalisation and display code is outside the slice. In-slice validator gap reported as 013. |
| R3-G11-005 | still open | `poolBase?` optional, defaulted to `0n` (`packages/launch/src/migration.ts:87`, `:137`, `:144`). |
| R3-G11-007 | still open | No mode admission in `feeAtPeriod`; unknown mode runs the exponential branch (014). |
| R3-G11-008 | still open | "milli-bps" comment remains at `packages/rewards/test/axiom-programs.test.ts:51`; see also 009. |
| R3-G11-009 | still open | `calibration.synthetic.ts` is synthetic single-route cohorts (`:14`); no native cohort binding or provenance fields. |
| AUD-012 | appears fixed | Proceeds credited once per fill over matched units (`packages/pnl/src/pnl.ts:189`); spot checks of multi-lot sells were exact. |
| AUD-021 | still open (partial) | Quote identity is preserved (`fills.ts:93-112`) but never used when netting (004). |
| AUD-050 | still open (fenced) | Arithmetic unchanged: `splitFee(1_000_000_000n, {100, 50, 25})` → `dust 982500000n` in the test profile. Refused in every other profile (`fees.ts:30`); characterised by `fee-basis.synthetic.test.ts`. Same class found unfenced in 008. |
| AUD-053 | appears fixed (named defect) | Ordering uses slot, transaction index and occurrence, with `orderUnknown` flag (`pnl.ts:145-160`). Denomination gap remains (004). |
| AUD-054 | appears fixed (named defect) | Missing amounts are excluded and counted as `unknownCost` (`fills.ts:65-73`); `computePosition` rejects non-bigint amounts (`pnl.ts:139-140`). |
| AUD-060 | appears fixed, one gap | Integer checks in `cashback.ts:46`, `:57`, `:84`, `referral.ts:48`, `:52`, `milestones.ts:51`, `:67`. `cashbackLamportsPrecise` has no at-use check (007). Launch validators have the same class of gap (005). |
| AUD-099 | appears fixed | `MigrationPlan` separates `poolBaseAmount` from `leftover` (`migration.ts:144-146`). |
| AUD-105 | appears fixed (named defect) | `Number.isSafeInteger(periods)` enforced (`config.ts:133`, `fee-schedule.ts:20`). Schedule economics still await Q03. |
| AUD-112 | appears fixed | `CENTI_BPS_PER_WHOLE = 1_000_000` (`cashback-precise.ts:12`) matches the name. |
| AUD-173 | appears fixed | `packages/cli/src/commands/fill-input.ts:19`, `:35-36`, `:82` refuse unsafe numbers, unknown sides and mixed denominations (outside the slice; spot check only). |

## Coverage

**Source files read in full (every file under `src/` in scope):**

- `packages/curve/src`: `config.ts`, `engine.ts`, `harness.ts`, `index.ts`, `types.ts`; `test-kit/index.ts`
- `packages/frontier-curve/src`: `calibration.synthetic.ts`, `corpus.ts`, `engine.ts`, `index.ts`, `model.synthetic.ts`, `parity.synthetic.ts`, `policy.ts`, `rational.ts`
- `packages/frontier-fees/src`: `consent.ts`, `guard.ts`, `index.ts`, `outcome.ts`, `quote.ts`, `store.ts`, `terms.ts`, `waterfall.ts`; `sql/0001_f3_consent.sql`
- `packages/launch/src`: `claims.ts`, `config.ts`, `fee-schedule.ts`, `fees.ts`, `index.ts`, `migration.ts`, `reserved.ts`, `risk.ts`, `routes.ts`
- `packages/quote/src`: `disclosure.ts`, `harness.ts`, `hash.ts`, `index.ts`, `interfaces.ts`, `stubs.ts`, `types.ts`; the three schemas; `test-kit/index.ts`
- `packages/rewards/src`: `cashback-precise.ts`, `cashback.ts`, `index.ts`, `milestones.ts`, `referral.ts`
- `packages/pnl/src`: `card.ts`, `fills.ts`, `index.ts`, `leaderboard.ts`, `pnl.ts`, `reporting-cost.ts`, `xirr.ts`
- `packages/costs/src`: `costs.ts`, `index.ts`

**Tests read in full:** all of `packages/frontier-curve/test` except `fixtures/sdk.synthetic.json`; all of `packages/frontier-fees/test`; `packages/launch/test/launch.test.ts`, `fee-basis.synthetic.test.ts`, `claims.test.ts`; all three `packages/rewards/test` files; the hostile-input tests in `curve` and `quote`.

**Tests read by test-name inventory and targeted search only (not line by line):** the remaining `packages/curve/test`, `packages/quote/test`, `packages/pnl/test`, `packages/costs/test` files, `packages/launch/test/migration.test.ts`, `reserved.test.ts`, `risk.test.ts`, `routes.test.ts`, and the `vectors.synthetic.ts` files in both test kits.

**Outside scope, read as callers or callees:** `packages/server/src/server.ts` (wallet route), `packages/cli/src/commands/fill-input.ts`, `leaderboard.ts`, `pnlcard.ts`, `packages/frontier-gates/src/profile.ts`, `decisions.ts`, `flags.ts`, `packages/frontier/src/decision.ts`, `packages/stream/src/events.ts` (de-duplication), `scripts/frontier-curve-contract.synthetic.mjs`, `scripts/frontier-fees-kit.synthetic.mjs`, `config/configuration-a.json`, `docs/frontier/fees-and-consent.md`, `curve-engine-and-final-fill.md` and `claims-ledger.md` (targeted sections), `docs/frontier/decisions.json`.

**Not reached or not verifiable:**

- Recorded-transaction parity against a real venue: no recorded corpus is admitted, so the engine was checked against its own design equations and an independent randomized model only.
- The published Axiom fee schedule (009) and any other external figure: no network access.
- Concurrency and durability of the F3 store beyond the in-memory implementation: there is no durable adapter in the slice to test.
- The on-chain program and the migration coordinator, which may own the completion latch (002) and the claim authority (003): outside this slice.
- Line citations were re-checked against the files at this head. Behavioural claims were reproduced by running the built `dist` output; the scratch scripts used for that are not part of the deliverable.
