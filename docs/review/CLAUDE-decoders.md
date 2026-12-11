# Claude review: `decoders`

| | |
| --- | --- |
| Slice | `decoders` |
| Scope | `packages/{solana,rpc,pumpfun,pumpswap,bags,venues,indexer,stream,series}` |
| Model / effort | `sonnet` / `high` |
| Head | `74c3c9a5` |
| Date | 2026-12-07 |
| Nature | Same-model review (Claude), fresh session; not an independent or human audit |

## Summary

The account and instruction identity decoders are mostly careful, and the 560 tests in the nine packages pass (0 fail, 5 TODO).
The serious problems are in what the tests do not exercise.
The live launch watcher accepts a "launch" printed by any program.
Two quote functions give wrong money numbers: pump.fun over-fills past completion, and PumpSwap exact-output omits the LP fee.
PumpSwap indexing loses pool orientation and quote identity, so the claimed curve-to-AMM candle series throws with the real decoders.
Nothing in scope holds keys. Mainnet *reads* are not gated by `BARK_MAINNET_READ`, and the generic RPC client does not itself refuse write methods.

| Severity | Count |
| --- | ---: |
| critical | 0 |
| high | 5 |
| medium | 9 |
| low | 7 |
| info | 3 |

All five high findings have failing tests in `review-tests/decoders/` (run after `npm run build`).
Other behaviour marked "probed" was reproduced with throwaway scripts against `dist`; those scripts are not kept.

## Findings

### CLAUDE-decoders-001: Launch watcher reports a CreateEvent emitted by any program

**Fix status:** fixed in bark-recon #18.

- **Severity:** high
- **Location:** `packages/pumpfun/src/watch.ts:92`, `packages/pumpfun/src/watch.ts:98`
- **What is wrong:** `PumpLaunchWatcher.handle` decodes every `Program data:` line without checking which program emitted it. The other pump.fun parsers use `programDataLines` for this; the watcher does not.
- **Evidence:** `for (const line of logs) { if (!line.startsWith("Program data: ")) continue; ... decodePumpEvent(...)`. `logsSubscribe` with `mentions` matches any transaction that references the pump program id, so an attacker's own program can print CreateEvent bytes.
- **Impact:** A forged launch (chosen mint, bonding curve, creator, name and symbol) is delivered to `onLaunch` and printed by `bark-recon watch` as a real pump.fun launch. This is a phishing and impersonation path into the discovery feed. The seed AUD-068 rates this low; I rate the watcher part high.
- **Suggested fix:** Iterate with `programDataLines` and accept only lines attributed to the accepted program ids, as `decodePumpfunTransactionDetailed` does. Treat unattributed lines as unknown.
- **Related seeds:** AUD-068
- **Test:** `review-tests/decoders/CLAUDE-decoders-001.review.test.mjs`
  - `node --test review-tests/decoders/CLAUDE-decoders-001.review.test.mjs`
  - Fails with `forged launch was delivered to onLaunch`.

### CLAUDE-decoders-002: pump.fun buy quote fills past curve completion

**Fix status:** fixed in bark-recon #18.

- **Severity:** high
- **Location:** `packages/pumpfun/src/curve.ts:179` (`applyBuy`), `packages/pumpfun/src/curve.ts:216` (`quoteBuy`), `packages/pumpfun/src/curve.ts:305` (`quoteBuyForTokens`)
- **What is wrong:** Buys are not capped at `realTokenReserves`, and `state.complete` is ignored. `quoteBuyForTokens` only refuses a request that reaches the *virtual* reserve.
- **Evidence:** A 100 SOL buy on a fresh curve (completion needs about 85.005 SOL) returns 825,384,615,384,616 tokens against 793,100,000,000,000 real tokens, leaves `realTokenReserves = -32,284,615,384,616`, and charges the whole budget plus fees. A curve with `complete: true` still quotes. `quoteBuyForTokens` returns a price for more than the real reserve (probed).
- **Impact:** The final curve trade and graduation are wrong: overstated output, overstated debit and fees, negative reserves. Owner decision 1 names the final trade and graduation as required cases. No production caller exists in this repo today, but the package is meant to be lifted into Bark.
- **Suggested fix:** Refuse completed curves. Cap output at `realTokenReserves`, recompute the quote consumed (rounded up) and fees from the capped fill, and report the unspent budget and completion explicitly. Refuse exact-output requests above the real reserve.
- **Related seeds:** none (R3-G2-001 is the same topic in `frontier-curve`, not this code)
- **Test:** `review-tests/decoders/CLAUDE-decoders-002.review.test.mjs`
  - `node --test review-tests/decoders/CLAUDE-decoders-002.review.test.mjs`
  - Fails with `tokensOut 825384615384616 exceeds real reserves 793100000000000` and `completed curve returned a buy quote`.

### CLAUDE-decoders-003: PumpSwap `quoteBuyForBase` omits the LP fee

**Fix status:** fixed in bark-recon #18.

- **Severity:** high
- **Location:** `packages/pumpswap/src/math.ts:222`, `packages/pumpswap/src/math.ts:234-235`
- **What is wrong:** The required quote is computed as `net / (1 - protocol - creator)`. Everywhere else in the module, and in the captured buy, all three fees (LP included) are added **on top of** net: `gross = net + ceil(lp) + ceil(protocol) + ceil(creator)`.
- **Evidence:** For the captured buy, `quoteBuyForBase` returns 37,481,537,636 lamports. The chain charged 37,575,185,568. The gap is the LP fee (93,656,993) to within rounding. Spending the quoted amount buys 19,016,198 base units, not the 19,063,707 requested. The function has no test.
- **Impact:** The "total cost, fees included" is understated. Shown as a consent total it is wrong; used as a maximum input the trade fails.
- **Suggested fix:** Compute the net needed for the output, then add each fee with the same ceiling rounding as `splitAmmFees`. Add a round-trip property test against `quoteBuy` and the captured buy.
- **Related seeds:** none
- **Test:** `review-tests/decoders/CLAUDE-decoders-003.review.test.mjs`
  - `node --test review-tests/decoders/CLAUDE-decoders-003.review.test.mjs`
  - Fails with `cost 37481537636 buys 19016198 < requested 19063707 (chain charged 37575185568)`.

### CLAUDE-decoders-004: SOL-base PumpSwap pools are indexed inverted

**Fix status:** fixed in bark-recon #18.

- **Severity:** high
- **Location:** `packages/pumpswap/src/decode-transaction.ts:35`, `packages/pumpswap/src/decode-transaction.ts:113-132`
- **What is wrong:** The caller supplies only `pool -> mint`. The decoder always treats the event's base amount as that mint and its quote amount as money. The package's own captured CreatePool event has wrapped SOL as **base** and the token as quote (`test/graduation.test.ts`), and `decodePumpswapMarkers` maps such a pool to the token.
- **Evidence:** With a registry built from that marker, a swap of 1 SOL in for 4,000,000 tokens (6 decimals) out is emitted as `side: "sell"`, `baseSize: 1000000000` (the lamports), `price: 4000` (tokens per lamport). The correct view is a token buy with `baseSize: 4000000000000`. The swap bytes are synthetic: the captured sell re-pointed at the captured pool.
- **Impact:** Price is the reciprocal, side is reversed and volumes are swapped for every such pool. Charts, PnL and anything reading `marketFromStore` see nonsense that resembles a huge price move.
- **Suggested fix:** Require the resolver to return both mints (or the token's side), orient amounts, side and price from that, and refuse pools whose orientation is unknown.
- **Related seeds:** AUD-021
- **Test:** `review-tests/decoders/CLAUDE-decoders-004.review.test.mjs`
  - `node --test review-tests/decoders/CLAUDE-decoders-004.review.test.mjs`
  - Fails with `baseSize 1000000000 is the SOL amount, not the token amount; side=sell price=4000`.

### CLAUDE-decoders-005: PumpSwap trades carry no quote mint, so curve-to-AMM history breaks

**Fix status:** partly fixed in bark-recon #18 (PumpSwap trades carry `quoteMint`); `runMigrationScenario` still uses hand-written decoders with no `quoteMint` instead of the real decoders and captured bytes (`packages/integration/src/scenario.ts:304`, `:319`), open.

- **Severity:** high
- **Location:** `packages/pumpswap/src/decode-transaction.ts:23-31` (no `quoteMint` field), `packages/pumpswap/src/decode-transaction.ts:126-133`; masking test path `packages/integration/src/scenario.ts:301`, `:316`
- **What is wrong:** `decodePumpfunTransaction` stamps `quoteMint` (wrapped SOL); `PumpswapTrade` has no quote identity. `@bark/chart` refuses to mix `quoteMint` values, including a value mixed with `undefined`.
- **Evidence:** Indexing one captured curve trade and one captured AMM trade under one mint, then calling `buildCandles(tradesFromEvents(...))`, throws `cannot combine different quote mints in one candle series`. `runMigrationScenario` passes only because both of its "decoders" are hand-written literals without `quoteMint`, so it does not support the claim in `docs/state-of-the-project.md` that a curve trade and an AMM trade form one continuous series. The reverse hazard also holds: two PumpSwap pools with different quote assets (SOL and USDC) both say `undefined` and merge silently.
- **Impact:** The chart fails for any graduated token fed by the real decoders. Multi-quote AMM data can be combined into one price series.
- **Suggested fix:** Have the resolver supply the quote mint, emit it on every PumpSwap trade (use the explicit unknown form when it is not known), and drive the migration scenario with the real decoders and captured bytes.
- **Related seeds:** AUD-021, AUD-064
- **Test:** `review-tests/decoders/CLAUDE-decoders-005.review.test.mjs`
  - `node --test review-tests/decoders/CLAUDE-decoders-005.review.test.mjs`
  - Fails with `cannot combine different quote mints in one candle series`.

### CLAUDE-decoders-006: `splitFromGross` does not sum to the input and goes negative on tiny inputs

**Fix status:** fixed in bark-recon #18.

- **Severity:** medium
- **Location:** `packages/pumpswap/src/math.ts:89-107`
- **What is wrong:** The `net += diff` loop can oscillate. After eight tries it returns a split without checking `net + fees == gross`.
- **Evidence (probed, default 20/5/75 bps):** For inputs 0 to 199,999, `net + fees > gross` in 1,882 cases and `< gross` in 99. For 100,000 random inputs near 1e6 to 1e12, 931 over and 45 under; the largest error seen was 3 units. `quoteBuy(reserves, 1n)` returns `netQuote: -2n`, `quoteIntoPool: -1n`, `baseOut: -20n`. `mulDivCeil` is documented for non-negative operands and is fed negatives here.
- **Impact:** The quoted debit can exceed the amount the user entered, the fee split does not add up, and dust inputs produce negative outputs.
- **Suggested fix:** Solve for the largest net with `net + fees(net) <= gross` (step down as `splitBudget` does), state who gets the remainder, and refuse inputs too small to produce a positive net.
- **Related seeds:** none

### CLAUDE-decoders-007: Quote outputs round up by one unit, and tests allow it

**Fix status:** fixed in bark-recon #18.

- **Severity:** medium
- **Location:** `packages/pumpfun/src/curve.ts:187`, `packages/pumpfun/src/curve.ts:278`, `packages/pumpswap/src/math.ts:152`, `packages/pumpswap/src/math.ts:194`; tolerances at `packages/pumpfun/test/curve.test.ts:63-65`, `:83`, `packages/pumpswap/test/math.test.ts:25`, `packages/pumpswap/test/buy.test.ts:60`
- **What is wrong:** Output is computed as `reserveOut - floor(k / newReserveIn)`, which rounds the user's output **up** and lets `k` shrink. The venues round output down: `floor(in * reserveOut / (reserveIn + in))`.
- **Evidence (probed against the captures):**
  | Trade | Chain | Code | Floor-output formula |
  | --- | --- | --- | --- |
  | pump.fun sell gross | 1,559,679,685 | ...686 | ...685 |
  | PumpSwap sell gross | 8,415,430,628 | ...629 | ...628 |
  | PumpSwap buy base out | 19,063,707 | ...708 | ...707 |

  The pump.fun launch buy has a separate unexplained drift of about 14,258 units that the floor formula does not remove; the test asserts the quote is optimistic.
- **Impact:** Quotes overstate what the user receives; a zero-slippage minimum would fail. The header "Every division floors, matching the on-chain program" is not true of the outputs. Owner decision 1 asks for venue-exact atomic units.
- **Suggested fix:** Use the floor-output formula and tighten the golden tests to exact equality. Keep the launch-buy drift as an explicit open item.
- **Related seeds:** none

### CLAUDE-decoders-008: PumpSwap sell quote can pay out more quote than the pool holds

**Fix status:** fixed in bark-recon #18.

- **Severity:** medium
- **Location:** `packages/pumpswap/src/math.ts:141-173`
- **What is wrong:** `grossQuote` is derived from effective depth (real plus virtual) and never compared with the real quote reserve.
- **Evidence (probed):** With `quote = 11.9e9` and `virtualQuote = 17.6e9`, a large sell returns `grossQuote = 26,818,181,819` and `reservesAfter.quote = -14,918,181,819`.
- **Impact:** An unfillable proceeds figure is presented as a quote.
- **Suggested fix:** Refuse, or label as unfillable, when gross exceeds the real vault balance (accounting for any fees the vault retains).
- **Related seeds:** none

### CLAUDE-decoders-009: Raydium CLMM `status` is read from the wrong offset

**Fix status:** fixed in bark-recon #29.

- **Severity:** medium
- **Location:** `packages/venues/src/raydium-clmm.ts:80`; `packages/venues/test/raydium-clmm.test.ts:17`
- **What is wrong:** `status` is read at byte 397. In the `PoolState` layout the module cites, `status` is at 389, followed by 7 padding bytes, and 397 is the first byte of `reward_infos[0]` (its `reward_state`). I derived this from the struct field widths, which sum to the 1544-byte size; the upstream source was not re-fetched (no network).
- **Evidence:** In the captured live fixture, byte 389 is `0` and bytes 390 to 396 are zero; byte 397 is `3`, and the next two reward slots (397+169, 397+338) are `0`. The decoder therefore reports `status: 3` (two operations disabled) for this pool. The unit test writes `bytes[397] = 0` and reads it back, and the live test never asserts status.
- **Impact:** A healthy pool can look partly disabled and a disabled pool can look enabled. No in-repo consumer reads it yet.
- **Suggested fix:** Read 389 and pin it in the live-fixture test, with a unit test that puts different values at 389 and 397.
- **Related seeds:** none

### CLAUDE-decoders-010: Any PumpSwap pool creation is labelled "graduated"

**Fix status:** fixed in bark-recon #18.

- **Severity:** medium
- **Location:** `packages/pumpswap/src/markers.ts:73-90`
- **What is wrong:** Every CreatePool event becomes `kind: "graduation"`. Neither the pool `index` nor the creator (the pump.fun migration authority) is checked. For two unknown mints it picks base as "the token".
- **Evidence:** The code path has no check between the discriminator match and `label: "graduated to PumpSwap"`. PumpSwap pool creation is, to my knowledge, permissionless (not verifiable offline).
- **Impact:** Anyone can create a pool for a token still on its curve and make Bark show it as graduated.
- **Suggested fix:** Require evidence that it is the canonical migration pool (creator matches the derived migration authority for the mint, canonical index, or a matching curve completion or migrate instruction). Otherwise label it "pool created".
- **Related seeds:** AUD-159 (adjacent)

### CLAUDE-decoders-011: Missing GoPlus transfer-fee or hook data reads as "none"

**Fix status:** partly fixed in bark-recon #29 (three GoPlus states kept); the severity-null factor for an unknown fee or hook is open.

- **Severity:** medium
- **Location:** `packages/venues/src/goplus.ts:103-104`, `packages/venues/src/goplus.ts:180-195`
- **What is wrong:** Absent `transfer_fee` and `transfer_hook` become `{}` and `[]`, and no factor is emitted. Authority fields in the same function correctly become `unknown`.
- **Evidence (probed):** A record with all four authorities revoked, `trusted_token: 1` and no fee or hook keys yields four severity-0 factors and nothing about fees or hooks.
- **Impact:** Missing evidence implies safety in `bark-recon risk`. A transfer hook can block selling.
- **Suggested fix:** Distinguish absent or malformed from observed-empty and emit a `severity: null` factor for absent.
- **Related seeds:** none

### CLAUDE-decoders-012: Jupiter orders and quotes are not bound to the request

**Fix status:** partly fixed in bark-recon #29 (Jupiter v1 half); the v2 half (`jupiter-swap-v2.ts`) is open, held as prot-07-jupiter-v2-binding.

- **Severity:** medium
- **Location:** `packages/venues/src/jupiter-swap-v2.ts:190`, `packages/venues/src/jupiter-swap-v2.ts:227-272`, `packages/venues/src/jupiter-swap.ts` (`quote`, `parseQuote`)
- **What is wrong:** The response's mints, amount, swap mode and slippage are never compared with what was asked. Missing fields become `""`, `0n` or `ExactIn`.
- **Evidence:** `order()` returns `parseOrder(raw)` directly. `parseOrder({})` returns a well-formed order with `outAmount 0n`, `otherAmountThreshold 0n`, `priceImpact 0`, all fees `0n` and an empty transaction (probed). `bark-recon quote` prints these.
- **Impact:** A wrong or truncated provider answer is displayed as a real quote with zero costs and zero minimum output. Signing is not implemented here, so this is display and consent risk today.
- **Suggested fix:** Reject responses whose identity fields differ from the request, and model required monetary fields as present or unavailable rather than zero.
- **Related seeds:** R3-G11-004

### CLAUDE-decoders-013: Mainnet reads are the default and are not gated

- **Severity:** medium
- **Location:** `packages/pumpfun/src/watch.ts:50`; outside scope `packages/cli/src/main.ts:254`
- **What is wrong:** The watcher defaults to `wss://api.mainnet-beta.solana.com` and the CLI defaults to the mainnet RPC. No package source reads `BARK_MAINNET_READ`; only scripts do.
- **Evidence:** A search of `packages/*/src` for `BARK_MAINNET_READ` returns nothing.
- **Impact:** Running `bark-recon watch` or `curve` with no configuration reads mainnet, against the "mainnet reads only under `BARK_MAINNET_READ=1`" rule. These are reads only.
- **Suggested fix:** Require an explicit URL in the library, default the CLI to devnet, and require the flag for any mainnet host.
- **Related seeds:** none

### CLAUDE-decoders-014: `SolanaRpc` will send and retry write methods

**Fix status:** fixed in bark-recon #41 (allow-list in `call()`) and #47 (also in `callOnce()`).

- **Severity:** medium
- **Location:** `packages/solana/src/rpc.ts:80-82`, `packages/solana/src/rpc.ts:140-162`
- **What is wrong:** `call()` is public, accepts any method and retries transport failures. The comment says retries are safe because every method used is read-only, but nothing enforces that. `HeliusReadRpc` and `readRpc` in `@bark/rpc` do enforce allow-lists.
- **Evidence:** No method check exists in `call` or `callOnce`.
- **Impact:** A caller holding a signed transaction can submit it to mainnet, with automatic resubmission on ambiguous outcomes (against decision 7). No in-repo caller does this.
- **Suggested fix:** Put a read-method allow-list in `SolanaRpc` itself; keep any localnet or devnet write path in a separate, cluster-verified client.
- **Related seeds:** AUD-049

### CLAUDE-decoders-015: WebSocket client robustness gaps

- **Severity:** low
- **Location:** `packages/solana/src/ws.ts:90-96`, `:126`, `:170-190`
- **What is wrong:** (a) A frame containing `null` passes `JSON.parse` and then throws a TypeError inside `onmessage`. (b) The reconnect attempt counter is never reset after a successful subscription. (c) `connect()` on a live subscriber opens a second socket without closing the first.
- **Evidence:** (a) probed: `Cannot read properties of null (reading 'id')`. (b) probed: delays 500, 1000, ... 30000 ms across seven cycles that each subscribed successfully. (c) from reading. Callback exceptions from `onLogs` are also uncaught.
- **Impact:** Process crash risk from an untrusted endpoint; after enough ordinary drops every reconnect waits 30 s and launches are missed; duplicate delivery.
- **Suggested fix:** Validate frame shape, wrap callbacks, reset backoff on acknowledgement, close and detach the old socket.
- **Related seeds:** AUD-071, AUD-149

### CLAUDE-decoders-016: Credential-bearing URLs can leak through objects and errors

- **Severity:** low
- **Location:** `packages/solana/src/rpc.ts:85`, `packages/venues/src/helius.ts:75`, `packages/solana/src/ws.ts:118`
- **What is wrong:** `SolanaRpc.endpoint` is a public enumerable field and `HeliusVenue.endpoint` is private only to TypeScript; both hold `?api-key=`. The WebSocket error message includes the full URL.
- **Evidence (probed with a synthetic key):** `JSON.stringify(helius)` and `JSON.stringify(helius.rpc)` both contain it.
- **Impact:** Any structured log of these objects, or of a socket error for a keyed URL, prints the key. I found no current call site that does so.
- **Suggested fix:** Use `#` private fields, expose only the host, and use `safeEndpointHost` for socket errors.
- **Related seeds:** AUD-113

### CLAUDE-decoders-017: Malformed RPC results become empty observations

**Fix status:** fixed in bark-recon #41 (envelope and result shapes) and #47 (reply id must match the request id).

- **Severity:** low
- **Location:** `packages/solana/src/rpc.ts:201`, `:241`, `:317`, `:334`
- **What is wrong:** `SolanaRpc` does not validate the JSON-RPC envelope or result shape, and several helpers default a missing `value` to `[]` or `null`.
- **Evidence (probed):** `{"result":{}}` makes `getTokenLargestAccounts` return `[]`.
- **Impact:** A broken provider reply is indistinguishable from "no holders" or "no supply".
- **Suggested fix:** Use `readJsonRpcResult` and check the value shape; fail instead of defaulting.
- **Related seeds:** none

### CLAUDE-decoders-018: Jupiter execute test seam can reach the mainnet host

- **Severity:** low
- **Location:** `packages/venues/src/jupiter-swap-v2.ts:166`, `:201-203`
- **What is wrong:** The N1 fence is skipped when `BARK_FRONTIER_PROFILE=test` and *any* `fetch` was passed, including the real one. The default base URL stays `https://api.jup.ag`.
- **Evidence:** The condition checks only the environment variable and `options.fetch !== undefined`.
- **Impact:** A misconfigured process with a signed mainnet transaction could submit it. It needs two deliberate mistakes.
- **Suggested fix:** Also require a non-routable or explicitly synthetic base URL for the test path.
- **Related seeds:** AUD-049

### CLAUDE-decoders-019: Curve parameter validation is incomplete

**Fix status:** partly fixed in bark-recon #18 (`quoteBuyForTokens` refuses a negative amount and one above the real token reserves); `validateLaunchParams` still does not require a positive total supply or real reserves within supply, open.

- **Severity:** low
- **Location:** `packages/pumpfun/src/launch.ts:59-86`, `packages/pumpfun/src/curve.ts:305-316`
- **What is wrong:** `validateLaunchParams` does not require a positive total supply or real reserves within supply. `quoteBuyForTokens` accepts a negative token amount.
- **Evidence (probed):** `tokenTotalSupply: 1n` returns no problems; `quoteBuyForTokens(state, -5n)` returns `0n`.
- **Impact:** A preview can describe selling more tokens than exist.
- **Suggested fix:** Add the missing bounds.
- **Related seeds:** none

### CLAUDE-decoders-020: Provider adapters invent decimals and splice raw ids into paths

**Fix status:** partly fixed in bark-recon #34 (ids are checked and URL-encoded before any keyed request); the invented `0` and `6` decimals in the DexScreener, Birdeye, fomo and pump.fun adapters, and a strict base58 32-byte id check (the new check accepts 1-44 letters and digits), are open.

- **Severity:** low
- **Location:** `packages/venues/src/dexscreener.ts:123`, `:143`, `:101`; `packages/venues/src/birdeye.ts:102`, `:118`; `packages/venues/src/fomo.ts:91`, `:78`; `packages/venues/src/pumpfun.ts:129`, `:81`, `:92`
- **What is wrong:** Unknown decimals become `0` or `6`. `mint` is concatenated into URL paths unencoded, in two adapters alongside a bearer token.
- **Evidence:** Literal defaults and `"/coins/" + mint`.
- **Impact:** A consumer formatting base units with the invented precision is off by orders of magnitude. A crafted id can reach other paths on the same provider with the credential.
- **Suggested fix:** Make decimals nullable; validate mints as base58 32-byte keys before use.
- **Related seeds:** none

### CLAUDE-decoders-021: One unpriced trade fails the whole chart batch

**Fix status:** fixed in bark-recon #31.

- **Severity:** low
- **Location:** `packages/stream/src/trades.ts:35`, `:52-54`; producer type `packages/indexer/src/indexer.ts` (`DecodedTrade` with `price: null`)
- **What is wrong:** The indexer deliberately emits `price: null` rows for unknown quotes; `tradesFromEvents` throws on them.
- **Evidence:** The function filters only by `kind`.
- **Impact:** Latent today: the real pump.fun decoder does not currently produce the unknown case from decoded bytes.
- **Suggested fix:** Skip and count unpriced rows.
- **Related seeds:** AUD-021

### CLAUDE-decoders-022: A router program is trusted as a pump.fun event emitter

- **Severity:** info (uncertain)
- **Location:** `packages/pumpfun/src/parse.ts:229`, `:307`, `packages/pumpfun/src/decode-transaction.ts:56`
- **What is wrong:** Data lines and CPI data from `PUMP_ROUTER_PROGRAM_ID` are accepted as pump events. The captured router logs (own `fee_bps` and fee recipient) suggest it may be a third-party program; I cannot confirm who controls it.
- **Evidence:** In the captured trade the event itself is a pump program event; the router only needs to be a caller.
- **Impact:** If it is third-party, its upgrade authority could forge trades and creates.
- **Suggested fix:** Accept events only from the pump program frame unless the router's ownership is established.
- **Related seeds:** AUD-068

### CLAUDE-decoders-023: Attribution fee check rounds Bark's share up and mishandles prototype names

- **Severity:** info
- **Location:** `packages/venues/src/attribution.ts:44`, `:67`
- **What is wrong:** The platform cut is floored, so `netBps` can overstate what Bark keeps by under 1 bps. `checkFee("toString", 5)` returns `undefined` (probed).
- **Evidence:** `Math.floor(...)`; plain-object lookup.
- **Impact:** Display only.
- **Suggested fix:** Report exact tenths or round the cut up; use `Object.hasOwn`.
- **Related seeds:** none

### CLAUDE-decoders-024: Confirm that decision 6 does not cover the DBC IDL excerpts

- **Severity:** info (uncertain)
- **Location:** `packages/bags/idl/NOTICE`, `packages/bags/idl/README.md`
- **What is wrong:** Possibly nothing. The excerpts are recorded as MIT from the published SDK. Owner decision 6 holds the "Meteora DBC copy" for legal because of a non-commercial licence, which I read as the program source or binary.
- **Evidence:** NOTICE lists `dbc-virtual-pool.json` and `dbc-migration-damm-v2.json` as MIT.
- **Impact:** Only if legal reads the hold more widely.
- **Suggested fix:** Ask the legal team to record that the SDK IDL excerpts are outside the hold.
- **Related seeds:** R3-G7a-001 (adjacent)

## Seed status

R3-FINDINGS has one entry that points into this slice (R3-G11-004). The R3-G7a entries concern `frontier-solana` and scripts, not `packages/solana`.

| ID | Status | Evidence |
| --- | --- | --- |
| R3-G11-004 | still open | `parseOrder({})` yields zero fees, zero minimum and zero impact (012) |
| AUD-016 | still open (frontier part); indexer and stream part appears fixed | `transactionIndex` carried and used by `compareEvents`; keeper admission is still a TODO in `runner/test/replay-store.synthetic.test.ts:47` |
| AUD-021 | still open | pump.fun path preserves the quote mint; PumpSwap path does not (004, 005) |
| AUD-033 | still open (partial) | protected `runQuote` still hand-serializes, per the TODO above it in `cli/src/main.ts` |
| AUD-048 | appears fixed | `requiredNativeBalance` adds SOL principal; CLI shows fee subtotal separately |
| AUD-049 | appears fixed for `JsonHttpClient` and Jupiter execute; residual | only GET retries; `SolanaRpc.call` still retries any method (014) |
| AUD-053 | stream part appears fixed; rest undetermined | numeric ordinals in `compareEvents`; `pnl` is outside this slice |
| AUD-068 | still open | watcher has no attribution (001); other parsers do |
| AUD-069 | appears fixed | `readProgramAccountData` in venue price readers; CLI pool checks vault program, type, state and mint |
| AUD-070 | appears fixed | `getUint32` with bounds checks in `pumpfun/src/v3.ts` |
| AUD-071 | still open (partial) | no request or socket correlation; TODO at `solana/test/ws.test.ts:206` |
| AUD-073 | appears fixed | `solToLamports` accepts strings only |
| AUD-102 | appears fixed | CLI uses `isExpired`; unknown bound shown as unknown |
| AUD-103 | appears fixed | "max in" and "min out" labels in `cli/src/providers.ts` |
| AUD-106 | appears fixed (declared unsupported) | `migrationSupport: "unsupported"` in `runner/src/market.ts` |
| AUD-113 | still open | `HttpError` is sanitized; raw parse and transport errors still escape `JsonHttpClient`; see 016 |
| AUD-130 | appears fixed | base-side gating in `dexscreener.ts` and shared identity validator |
| AUD-149 | appears fixed for decode errors; residual | `handle` catches decode failures; callback and `null`-frame throws remain (015) |
| AUD-159 | appears fixed | `latestEventOf` requires a matching mint |
| AUD-164 | appears fixed | deadline rechecked immediately before each read in `series/src/index.ts` |
| AUD-168 | appears fixed | `if (attempt === retries) break;` precedes the backoff |

## Coverage

**Read fully:** every `src/*.ts` file in the nine scoped packages.

**Tests:** all nine suites run from `dist` (560 tests: solana 52, rpc 40, pumpfun 112, pumpswap 48, bags 26, venues 192, indexer 16, stream 50, series 24). Only the tests relevant to findings were read closely (pumpfun curve and watch, pumpswap math, buy, graduation and decode, raydium-clmm). The other test files were **not** audited for tautology or over-mocking.

**Outside scope, read in part:** `chart/src/candles.ts`, `integration/src/scenario.ts` (migration scenario), `runner/src/market.ts`, `projection/src/accounts.ts`, `market-intel/src/full-holders.ts`, CLI `watch`, `pool`, `risk`, `holders`, `curve`, `capture`, `launchlab`, `providers` and the quote command.

**Layout checks:** account positions in the DBC, cp-amm, LaunchLab and CPMM instruction decoders match the committed IDL excerpts. Raydium AMM v4, CPMM, CLMM, LaunchLab and Orca offsets were re-walked by hand from known struct layouts (only the CLMM `status` offset disagreed).

**Not done:** no independent re-derivation of BonkSwap, Moonshot, Boop, Meteora DLMM, DAMM v2, DBC or PumpSwap account layouts from upstream; no check of provider API shapes or on-chain behaviour (no network); package READMEs not reviewed; ed25519 curve test and base58 not fuzzed.
