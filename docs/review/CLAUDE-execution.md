# Claude review: execution slice

- **Slice:** `execution`
- **Scope:** `packages/execution`, `packages/orders`, `packages/orderentry`, `packages/txbuilder`, `packages/simulate`, `packages/paper`, `packages/harness`
- **Model / effort:** `sonnet` / `high`
- **Head:** `74c3c9a5`
- **Date:** 2026-12-07
- **Same-model review (Claude), fresh session; not an independent or human audit**

## Summary

Counts: **critical 0, high 3, medium 6, low 7, info 2.**

1. A signed order can be closed as `expired` on block height alone, and a later finalized status cannot correct it (001).
2. The txbuilder send script will sign and send to any RPC, including one that identifies as mainnet (002).
3. The keeper can fire one token's stop-loss on another token's price (003).
4. Several guards pass when evidence is missing: gates, order entry and keeper clock.

The existing tests in scope pass on the built output (325 tests: 308 pass, 17 todo, 0 fail). None of the findings is caught by them.

I found no production sender wired to the execution, order or entry libraries. Their impacts describe what happens when a host composes them as documented. Finding 002 is an executable script and needs no further wiring.

## Findings

### CLAUDE-execution-001

**Fix status:** fixed in bark-recon #21.

**Severity:** high

**Location:** `packages/execution/src/order-state.ts:254-272`, `packages/execution/src/order-state.ts:275-278`, `packages/execution/src/order-store.ts:50`

**What is wrong:** `expireStale` moves `signed` orders to the terminal state `expired` using only `currentBlockHeight > lastValidBlockHeight`. A `signed` order already has a signature that may have left the process. `inFlight()` excludes `signed`, so a poller never looks it up. Once expired, `applyChainStatus` returns the record unchanged.

**Evidence:** `if (record.state !== "quoted" && record.state !== "signed") continue;`. `markSubmitted` is documented as "The signed transaction was handed to an RPC or a sender", so it is recorded after the hand-off. A crash or lost write in between leaves `signed` on disk. A wallet that signs and broadcasts itself (external-wallet pilot, decision 16) has the same gap. The legacy-record repair at `order-store.ts:50` only covers histories containing `submitted` or `pending`.

**Impact:** A transaction that executed is permanently shown as expired, which the module header defines as "nothing was attempted on chain". The user is likely to retry and trade twice. Decision 7 says expiry alone is not enough: prove it cannot still land and did not already execute.

**Suggested fix:** Expire only `quoted` orders on height. Send `signed` orders past their height to `unknown-pending-reconciliation` and include them in `inFlight()`. Apply the same repair to stored `expired` records whose history contains `signed`.

**Related seeds:** AUD-006, AUD-009, R3-G11-001

**Test:** `review-tests/execution/CLAUDE-execution-001.review.test.mjs`

```
node --test review-tests/execution/CLAUDE-execution-001.review.test.mjs
  a finalized transaction is reported as expired   (expected 'landed', actual 'expired')
```

### CLAUDE-execution-002

**Fix status:** fixed in bark-recon #21.

**Severity:** high

**Location:** `scripts/validator-send.mjs:17`, `scripts/validator-send.mjs:67-73` (the only send path for `packages/txbuilder`; also reached through `scripts/verify-chain.mjs:56`)

**What is wrong:** The script takes any `--url` and any `--payer` secret-key file. It builds, signs and sends a launch with `skipPreflight: true` and never checks the cluster's identity. The repository already has a mainnet-denying gate, `requireCluster` (`packages/frontier-gates/src/cluster.ts:13`), which this path does not use.

**Evidence:** `const URL = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://127.0.0.1:8899";` goes straight to `sendTransaction`. There is no `getGenesisHash`, host allowlist or profile check.

**Impact:** One flag and a funded key file send a real mainnet transaction that creates a mint, spends rent and fees, and irreversibly revokes the mint authority. This breaks the rule that mainnet execution is impossible. It needs a deliberate or mistaken operator invocation; the default URL is loopback.

**Suggested fix:** Before reading the key or signing, require the localnet genesis pin through `requireCluster` and reject non-loopback URLs. A loopback check alone is not enough, because a local proxy can forward to mainnet. Add a gate that fails on any `sendTransaction` call site without the cluster check.

**Related seeds:** none (R3-RECON-003 and R3-RECON-005 are the same class on capture and drift tools)

**Test:** `review-tests/execution/CLAUDE-execution-002.review.test.mjs`. It uses a loopback fake RPC reporting the mainnet genesis hash and a random throwaway payer in a temp directory.

```
node --test review-tests/execution/CLAUDE-execution-002.review.test.mjs
  a signed transaction was sent to a mainnet-identified RPC; calls: getLatestBlockhash,sendTransaction,getSignatureStatuses
```

### CLAUDE-execution-003

**Fix status:** fixed in bark-recon #48.

**Severity:** high

**Location:** `packages/orders/src/keeper.ts:37-81`, `packages/orders/src/orders.ts:47-55`

**What is wrong:** `tick` takes a list of orders and one `Market`. `Market` carries no mint, and neither `tick` nor `evaluate` compares `order.mint` with anything. `marketFromStore(store, mint, now)` builds a per-mint snapshot and then drops the mint.

**Evidence:** A stop-loss on mint B ("sell below 5") fires when given mint A's snapshot at price 0.001. The type system does not prevent this, and "Evaluates every order once" invites passing all open orders.

**Impact:** Price, trailing and event orders can fire, and trailing high-water marks can be corrupted, using another token's data. A wired keeper would sell the wrong position.

**Suggested fix:** Make `mint` (and quote denomination) required on `Market`. Orders whose mint differs must wait without changing state. Carry the mint through `MarketSnapshot`.

**Related seeds:** R3-G11-002 (covers denomination and ordering evidence, not mint identity), AUD-047

**Test:** `review-tests/execution/CLAUDE-execution-003.review.test.mjs`

```
node --test review-tests/execution/CLAUDE-execution-003.review.test.mjs
  fired on another mint's price: price 0.001 crossed 5
```

### CLAUDE-execution-004

**Fix status:** fixed in bark-recon #39.

**Severity:** medium

**Location:** `packages/execution/src/gates.ts:58-108`

**What is wrong:** AUD-160 added validation for the clock and block heights only. The bigint fields are unchecked, and any comparison with `undefined` is false, so a missing value passes its gate. The balance gate also compares against a caller-supplied `requiredLamports` that is never checked against `sizeLamports + feeLamports`.

**Evidence:** A context holding only the five time and height fields returns `[]`. With `balanceLamports: 0n, requiredLamports: 0n, sizeLamports: 100n, feeLamports: 5n` it also returns `[]`. The comment says "The balance gate compares against size plus fee".

**Impact:** Missing fee, balance, size, limit or minimum-output evidence reads as approval. An untyped or partial caller gets no refusal.

**Suggested fix:** Require every field to be a non-negative bigint and reject otherwise. Derive the requirement as size plus fee (plus rent), or reject a smaller `requiredLamports`.

**Related seeds:** AUD-160

**Test:** not required (medium). Reproduced by direct call.

### CLAUDE-execution-005

**Fix status:** fixed in bark-recon #21.

**Severity:** medium

**Location:** `packages/execution/src/order-state.ts:102-118`, `packages/execution/src/order-store.ts:37-46`, `packages/execution/src/order-store.ts:91-95`

**What is wrong:** `register` and the transition methods accept values that the file store's loader rejects. One such row marks the whole store incomplete on the next start.

**Evidence:** Each of `register({now: 1.5})`, `register({requestId: ""})` and `register({lastValidBlockHeight: -1n})` saves successfully. A fresh `FileOrderStore` on the same file then reports `complete === false`. `new OrderReconciler` throws, and `get`/`all` throw for every order, including valid ones.

**Impact:** One bad input (for example `now = Date.now() / 1000`) makes all order history unreadable and blocks reconciliation of in-flight orders until the file is edited by hand.

**Suggested fix:** Validate at ingress with the same predicate the loader uses, before saving.

**Related seeds:** AUD-158, R3-G11-001

**Test:** not required (medium). Reproduced by direct call.

### CLAUDE-execution-006

**Fix status:** fixed in bark-recon #39.

**Severity:** medium

**Location:** `packages/orderentry/src/entry.ts:118-130`

**What is wrong:** `cancel()` has no state guard, so a `submitted` entry becomes `cancelled`, and `requestQuote()` is then allowed. `markSigned()` changes nothing, so `markSubmitted()` succeeds without it.

**Evidence:** `submitted` → `cancel()` → `cancelled` → `requestQuote()` → `quoting`.

**Impact:** A transaction in flight is reported as cancelled and a replacement can be signed straight away, giving a possible double trade. This runs against decision 7 ("Outcome unknown. Don't retry.").

**Suggested fix:** Refuse `cancel()` once submitted (and decide what it means during signing). Make `markSigned` a real transition that `markSubmitted` requires.

**Related seeds:** AUD-006

**Test:** not required (medium). Reproduced by direct call.

### CLAUDE-execution-007

**Fix status:** fixed in bark-recon #39, w32-04-c6-orderentry-require-preview and w37-01-c6-orderentry-preview-min-bound.
Partial quotes and missing heights fail closed. Both preview paths now reject zero minima and amounts above u64.
`receiveQuote` requires `0 < minOut <= expectedOut`.
Signing requires the current quote's frozen preview. It uses `quote.expectedOut` as its baseline.
Standalone `preview` now rejects `minOut > quote.expectedOut` for every valid baseline.
The separate baseline only measures slippage (see `packages/orderentry/test/preview-min-bound.synthetic.test.ts`).

**Severity:** medium

**Location:** `packages/orderentry/src/entry.ts:51-72`, `packages/orderentry/src/entry.ts:97-150`

**What is wrong:** The module's one rule, "an expired quote cannot be signed", fails open on missing values. `receiveQuote` checks only `lastValidBlockHeight <= 0n`, which is false for `undefined`. `beginSigning` checks only `current > lastValid`. No other quote field is validated. `preview` computes `slippageBps` from a separate `expectedOutAtQuote` argument while printing `quote.expectedOut`, and accepts `minOut = 0` or `minOut > expectedOut`.

**Evidence:** A quote of `{requestId: "r"}` is accepted and signed at height 10^12. `beginSigning(undefined)` also reaches `signing`.

**Impact:** An untrusted or partial provider response can be signed with no expiry. The confirmation sentence can show a slippage figure that does not belong to the shown output.

**Suggested fix:** Require bigint types for every quote field and for the current height. Require `0 < minOut <= expectedOut`. Compute slippage from `quote.expectedOut`.

**Related seeds:** AUD-101, R3-G11-004

**Test:** not required (medium). Reproduced by direct call.

### CLAUDE-execution-008

**Fix status:** partly fixed in bark-recon #39 (proposals are keyed by chat and user, the order is copied on entry, and confirmation re-reads the binding); the wallet binding is still keyed by chat alone (`walletFor(chatId)` in `packages/auth/src/telegram-binding.ts` and `packages/auth/src/binding-store-file.ts`, the only two implementations), so wired as `docs/recon/telegram-order-confirmation.md` describes, any group member's proposal resolves to the wallet the chat bound, open; the summary still does not name the unit of the amount, open.

**Severity:** medium

**Location:** `packages/execution/src/confirmation.ts:42-65`, `packages/execution/src/telegram-flow.ts:45`, `packages/execution/src/telegram-flow.ts:69-71`

**What is wrong:** The wallet binding is read when the order is proposed and not again at confirmation. Also:
- Proposals are keyed by `chatId` only, with no user identity, so in a group chat any member could propose and confirm against the bound wallet.
- The store keeps the caller's object by reference, so mutating it after `propose` changes what `confirm` returns.
- The summary "buy 1 of <mint>" does not say whether 1 is SOL spent or tokens received.

**Evidence:** Propose with wallet W1, then remove the binding. `confirm` still returns `ok: true` with W1.

**Impact:** Unbinding does not revoke a pending order for up to the 120 s TTL. The consent text does not show the asset or total debit that the vision requires before consent.

**Suggested fix:** Re-check the binding at confirmation and cancel on unbind or rebind. Bind proposals to the user ID as well as the chat. Copy the order on entry. State the unit of the amount.

**Related seeds:** none

**Test:** not required (medium). The binding case was reproduced; the other three points are from reading the code.

### CLAUDE-execution-009

**Fix status:** partly fixed in bark-recon #21 (the trailing distance is read from the order on every tick); trailing state is never dropped for closed orders, so a reused id inherits the old high-water mark, and trailing buys are still accepted, open.

**Severity:** medium

**Location:** `packages/orders/src/keeper.ts:57-68`

**What is wrong:** After the first tick, `distanceBps` comes from the persisted trailing state, not from the order. The fire reason prints the order's value. State is keyed only by order ID and never pruned.

**Evidence:** Start with a 5000 bps trail at price 100, tighten the order to 500 bps, then tick at 90 (a 10% fall). It does not fire.

**Impact:** A user who tightens a protective stop stays on the old, looser stop with no indication. A reused ID inherits an old high-water mark. Trailing is also allowed on buys with sell semantics.

**Suggested fix:** Take the distance from the order on every tick and persist only the high-water mark. Drop state for closed orders. Refuse trailing buys or define them.

**Related seeds:** AUD-046

**Test:** not required (medium). Reproduced by direct call.

### CLAUDE-execution-010

**Fix status:** fixed in bark-recon #52.

**Severity:** low

**Location:** `packages/execution/src/order-state.ts:215-232`

**What is wrong:** `applyChainStatus` does not require that the order was signed or submitted. A `null` lookup on a `quoted` order moves it to `unknown-pending-reconciliation`. A confirmed status on a `quoted` order marks it `landed` with `signature: null`.

**Evidence:** `register` → `applyChainStatus(null)` → unknown; `expireStale` then ignores it.

**Impact:** An order that was never signed is stuck as in flight forever, and `markSigned` is refused.

**Suggested fix:** Refuse chain status for orders without a signature.

**Related seeds:** AUD-006

### CLAUDE-execution-011

**Severity:** low

**Location:** `packages/orders/src/orders.ts:119`, `packages/orders/src/orders.ts:143`, `packages/orders/src/keeper.ts:37-52`

**What is wrong:** `tick` and `evaluate` do not validate the clock, the event time or the order. With `market.now` missing, expiry never applies and an expired immediate order fires. An event with no `at` passes `event.at <= createdAt` and fires.

**Evidence:** Both cases return `fire`.

**Impact:** Missing evidence causes action. The typed callers in the repository supply these values.

**Suggested fix:** Return `wait` unless `now` and the event time are safe integers. Validate orders at the keeper boundary.

**Related seeds:** AUD-052, R3-G11-002

### CLAUDE-execution-012

**Fix status:** fixed in bark-recon #52.

**Severity:** low

**Location:** `packages/execution/src/settlement.ts:67-82`

**What is wrong:** Wrong-direction deltas are clamped to zero. `inputDelta: +7, outputDelta: -9` yields `status: "empty"` with "no balance change observed in either mint". With `minOut: 0`, a full debit and nothing received is `filled`.

**Evidence:** Reproduced by direct call for the first case; the second follows from the code.

**Impact:** The reconciliation report can hide an unexpected loss of the output asset.

**Suggested fix:** Add an explicit anomaly status for wrong-sign deltas, and reject `minOut <= 0`.

**Related seeds:** AUD-040

### CLAUDE-execution-013

**Fix status:** partly fixed in bark-recon #52 (slippage is capped at 10000 bps, the high-slippage warning shows in every mode, and fees must be whole lamports); fees are bounded only by the representable lamport range, open.

**Severity:** low

**Location:** `packages/execution/src/policy.ts:46-54`

**What is wrong:** Priority fee and bribe have no upper bound and are floating-point SOL. Slippage is accepted up to 100000 bps (1000%), while `validateOrder` caps it at 10000. The slippage warning only appears with MEV off.

**Evidence:** `parsePolicy({slippageBps: 100000, priorityFeeSol: 1e9})` returns no warnings.

**Impact:** A typing mistake that removes all price protection or pays an enormous fee passes silently.

**Suggested fix:** Cap slippage at 10000, warn on high slippage in every mode, bound fees, and use integer lamports.

**Related seeds:** none

### CLAUDE-execution-014

**Fix status:** partly fixed in bark-recon #71 (`293d43ff`: unknown authority types are refused, `assembleTransaction` reads the header and verifies each signature, and `assertPlanOrder` compares against a regenerated plan); `scripts/validator-send.mjs:82` still makes the payer the pool owner, so `docs/write-path.md:34` still describes the creator's own token account, open.

**Severity:** low

**Location:** `packages/txbuilder/src/instructions.ts:139`, `packages/txbuilder/src/signer.ts:66-87`, `packages/txbuilder/src/launch-plan.ts:89-102`

**What is wrong:** The guards are weaker than described.
- An unknown `authorityType` encodes as byte 0, which is `MintTokens`; with a null new authority that revokes minting irreversibly.
- `assembleTransaction` claims to refuse signer mismatches but only checks the count against a caller-supplied `required`. It neither reads the header nor verifies signatures.
- `assertPlanOrder` checks labels only. A plan with an extra mint to another account, or initialize before create, passes.
- `scripts/validator-send.mjs:39` makes the payer the "pool owner", so `docs/write-path.md:34` ("where the curve will price it") describes the creator's own token account.

**Evidence:** `setAuthority(..., "bogus", null)` encodes `[6, 0, 0]`. The other points are from reading the code.

**Impact:** Type-bypassing or tampered input is not caught by the checks that appear to catch it.

**Suggested fix:** Reject unknown authority types. Verify each signature against its message key. Compare the plan's instructions with a regenerated plan. Correct the documentation.

**Related seeds:** AUD-104

### CLAUDE-execution-015

**Fix status:** fixed in bark-recon #71 (`293d43ff`).

**Severity:** low

**Location:** `packages/simulate/src/honeypot.ts:26`, `packages/simulate/src/honeypot.ts:42`, `packages/simulate/src/honeypot.ts:115-125`, `packages/simulate/test/honeypot.test.ts:16`, `docs/simulation.md:19`

**What is wrong:** `sigReplace` is not, to my knowledge, a `simulateTransaction` option; the option is `sigVerify`, which defaults to false. I could not verify this online. Unit transaction errors also arrive from JSON-RPC as strings (`"BlockhashNotFound"`), while the code and tests expect objects (`{BlockhashNotFound: null}`).

**Evidence:** `classifySimulation({value: {err: "BlockhashNotFound"}})` reports "unclassified reason". The repository's localnet tests use `sigVerify`.

**Impact:** The verdict stays `unknown`, so nothing is marked safe. The specific reasons never appear on real responses, and the test pins a parameter that does nothing. Separately, a successful simulation is `sellable` / severity `low` without checking what the sale would return.

**Suggested fix:** Send `sigVerify: false`, handle string errors, test against recorded RPC shapes, and state that success does not check proceeds.

**Related seeds:** AUD-043, AUD-044

### CLAUDE-execution-016

**Severity:** low

**Location:** `packages/paper/src/simulator.ts:67-70`, `packages/paper/src/records.ts` (`simulate`)

**What is wrong:** `quotedAtMs` has no bound relative to the order or event time. A far-future quote fills in the future even when `atMs` is supplied.

**Evidence:** A quote dated 9e12 fills; every later order at a real time is refused with "must not precede local history", and reset has the same check.

**Impact:** One bad host quote permanently disables a paper account. Arbitrarily old quotes also fill; `docs/paper.md` states there is no expiry model.

**Suggested fix:** Reject quotes dated after the supplied event time, or more than a small bound after order creation.

**Related seeds:** R3-G11-009 (adjacent)

### CLAUDE-execution-017

**Fix status:** partly fixed in bark-recon #23 (`unknown-transition` also requires the lifecycle guard to refuse the retry, and the quote check is relabelled `clockPastScriptedExpiry`); `expired-quote` still compares two harness clock values with no product expiry check and still counts as a checked assertion (`packages/harness/src/lifecycle-actions.ts:181-190`), open.

**Severity:** info

**Location:** `packages/harness/src/lifecycle-actions.ts:168-176`

**What is wrong:** The `expired-quote` assertion advances the harness's own clock by 2 s and checks it passed an expiry the fixture set 1 s ahead. No product expiry logic runs, yet it counts as a checked assertion. `unknown-transition` checks graph membership only (its comment says so).

**Evidence:** `return { ..., expiredBeforeReview: ctx.now() > quote.quote.expiry.expiresAt };`

**Impact:** "checked assertions" slightly overstates coverage of quote expiry. The consent step is correctly listed as not covered.

**Suggested fix:** Assert against a real expiry check (for example `OrderEntry.beginSigning` or `evaluateGates`), or move it to not-covered.

**Related seeds:** none

### CLAUDE-execution-018

**Severity:** info

**Location:** `packages/execution/src/rate-limit.ts:33-37`, `packages/paper/src/records.ts:174`, `packages/execution/src/order-store.ts:113`, `packages/execution/src/copy-trade.ts:73`, `packages/execution/src/sniper.ts:80`

**What is wrong:** Notes for before any of this is composed into a host:
- The rate limiter never removes idle chat keys.
- Retired paper accounts count toward the 128-account leaderboard cap, so repeated resets disable the test leaderboard for everyone.
- `FileOrderStore` does not fsync and has no multi-writer protection.
- The Q14-fenced code still omits fees from affordability and splits SOL into fractional lamports. These must be fixed before the fence is lifted.

**Evidence:** From reading the code.

**Impact:** None today.

**Suggested fix:** Handle each when the corresponding component is activated.

**Related seeds:** AUD-041, AUD-042, R3-G11-001

## Seed status table

| ID | Status | Evidence |
| --- | --- | --- |
| R3-G11-001 | still open | `order-store.ts:21-22` keeps `complete` and `all` optional; `order-state.ts:95-96` treats missing `all` as empty history. |
| R3-G11-002 | still open | `orders.ts:75` accepts an omitted age policy; `Market` has no denomination or ordering witness; `integration/src/scenario.ts:127` omits the limit. See also 003. |
| R3-G11-003 | still open | `scripts/e2e.mjs:114` is still `if (!detail.honeypot)`, which `"unattributed"` satisfies. |
| R3-G11-009 | still open (paper side) | `CalibratedSimulator` still throws; no cohort binding in `paper`. `frontier-curve` not re-reviewed. |
| R3-G10-006 | still open (orderentry part) | `orderentry/src/entry.ts` has no compliance or admission hook. The other listed files are outside this slice. |
| AUD-006 | still open (partial) | Missing status stays pollable, but `signed` orders still expire on height (001); see also 006 and 010. |
| AUD-007 | appears fixed | `commit` publishes after `save`; regression tests pass. |
| AUD-008 | appears fixed | Generation symbol in `receiveQuote`. |
| AUD-009 | appears fixed for `FileOrderStore` | Restore in constructor; general adapter gap is R3-G11-001. |
| AUD-016 | undetermined | `runner/src/market.ts` read as a callee only; owner decision is to keep it. |
| AUD-040 | appears fixed | `excessInput` is reported alongside shortfall; residual in 012. |
| AUD-041 | still open (unreachable) | Q14 fence throws first; `copy-trade.ts:73` still ignores fees. |
| AUD-042 | still open (unreachable) | Q14 fence throws first; `sniper.ts:80` still splits in floating point. |
| AUD-043 | appears fixed | An explicit `err === null` is required for `sellable`. |
| AUD-044 | unit contract fixed; E2E still open | `honeypot.ts` returns `"unattributed"` with high severity; see R3-G11-003. |
| AUD-045 | appears fixed (valid clock) | Expiry precedes trailing; missing clock is 011. |
| AUD-046 | appears fixed | `evaluateTrailing` preserves state on invalid price. |
| AUD-047 | still open (partial) | As R3-G11-002. |
| AUD-049 | undetermined | The code is in `venues`, outside this slice. |
| AUD-052 | appears fixed in `validateOrder` | `tick` does not call it (011). |
| AUD-100 | appears fixed | `dca.ts` refuses zero tranches; remainder goes to the last tranche and the sum is exact. |
| AUD-101 | appears fixed | Ceiling division in `preview`; see 007 for the input mismatch. |
| AUD-104 | appears fixed (builder) | `pubkeyBytes` requires a 32-byte key. Wallet side not checked. |
| AUD-106 | appears fixed | `marketFromStore` declares migration unsupported. |
| AUD-151 | appears fixed | Failure is terminal only at confirmed or finalized. |
| AUD-152 | appears fixed | Records are cloned on the way in and out. |
| AUD-157 | appears fixed | Identical observations return without writing. |
| AUD-158 | appears fixed | Bad rows block reads and writes and keep the bytes; see 005. |
| AUD-160 | appears fixed for clock and height | Monetary fields remain unchecked (004). |

R3-G7b-003 and R3-G7b-006 matched a text search on "harness" but concern `frontier-localnet`, not `packages/harness`. I did not assess them.

## Coverage

**Read fully**
- All `src` files of the seven packages. The one `.synthetic` fixture pair in `harness/src` is included.
- All tests of `execution`, `orders`, `orderentry`, `txbuilder` and `simulate`.
- `scripts/validator-send.mjs`, `packages/runner/src/market.ts`, `packages/frontier-gates/src/cluster.ts`, `packages/alerts/src/telegram-commands.ts`.

**Read partially**
- `packages/server` (order route, JSON helper, and searches of the paper route).
- `scripts/e2e.mjs`, `scripts/verify-chain.mjs`, `packages/solana/src/public-key.ts`.
- `docs/write-path.md`, `docs/simulation.md`, and the audit status documents.

**Not covered**
- `paper` and `harness` test files: I ran them and surveyed test names and TODOs, but did not read their assertions line by line.
- Harness scenario and config JSON files.
- Server paper and rankings HTTP routes as a security surface.
- `@bark/pnl`, `@bark/ledger`, `@bark/lifecycle` and `@bark/quote` internals that `paper` and `harness` call.
- Nothing was run against a validator or any network.
