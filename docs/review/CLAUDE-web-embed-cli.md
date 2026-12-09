# Claude review: web-embed-cli

- **Slice:** `web-embed-cli`
- **Scope:** `apps`, `packages/tokenpage`, `packages/chart`, `packages/embed`, `packages/cli`
- **Model and effort:** `sonnet` / `high`
- **Head:** `74c3c9a5`
- **Date:** 2026-12-07
- **Status:** Same-model review (Claude), fresh session; not an independent or human audit

## Summary

No critical or high findings. I found no signing or execution path in the CLI or web preview, and money actions in the preview are blocked.
The main weaknesses are in what a person is shown: human CLI output assumes SOL or 6 decimals, prints missing quote evidence as zero, passes untrusted token text to the terminal, and draws a definitive PnL card from incomplete history.
The legacy CLI reads public mainnet by default without `BARK_MAINNET_READ`. That could be high if the owner applies the flag rule to the CLI and not only to the runner scripts.
The browser and accessibility suites run in no gate.
`bark-recon status` exits 1 on this head.
The slice's build output passed `node --test`: 452 tests, 444 pass, 8 todo, 0 fail (browser suites not included or run).

**Count:** critical 0, high 0, medium 6, low 6, info 3.

No file was added under `review-tests/web-embed-cli/`, because tests are required only for critical and high findings. Reproductions below were offline probes against the built `dist` output.

## Findings

### CLAUDE-web-embed-cli-001

**Fix status:** partly fixed in bark-recon #33; `providers.ts:38` (protected `renderOrder` region) is open, held as prot-07-jupiter-v2-binding.
**Severity:** medium

**Location:** `packages/cli/src/providers.ts:38`; `packages/cli/src/commands/pool.ts:69`; `packages/cli/src/pool.ts:25-45`; `packages/cli/src/render.ts:42-46`, `:59-65`, `:73-90`; `packages/cli/src/commands/launchlab.ts:79`

**What is wrong:** Human-readable output hard-codes units.
- Route hops are formatted with 6 decimals whatever the mint.
- The `pool` text path passes `{ baseDecimals: 6, quoteDecimals: 9 }`, although the JSON path at `commands/pool.ts:62-63` uses `quoteDenomination`. `renderPool` formats the quote side as SOL and quotes a "1 SOL" buy as `1_000_000_000n`.
- The curve and trade renderers label every quote amount SOL, although a curve may carry another `quoteMint` (`packages/pumpfun/src/accounts.ts:32`).
- `launchlab` prints "lamports" for any quote mint.

**Evidence:** A synthetic 1 SOL to 150 USDC hop printed `100.00%  D  1,000.00 -> 150.00`. A pool holding 150,000 raw USDC units (0.15 USDC) printed `150.000000 quote` in my probe, which is 1000 times too large.

**Impact:** Amounts can be wrong by powers of ten, or carry the wrong asset name, for non-SOL quotes and for any hop leg that does not have 6 decimals. The headline in and out figures in `quote` are shown in base units and are not affected.

**Suggested fix:** Take decimals and the asset label from the same denomination lookup the JSON paths use. Where precision is unknown, print base units with the mint.

**Related seeds:** AUD-021, AUD-033

**Test:** none required (medium).

### CLAUDE-web-embed-cli-002

**Fix status:** fixed in bark-recon #33.
**Severity:** medium

**Location:** `packages/cli/src/render.ts:24`, `:28`; `packages/cli/src/commands/watch.ts:23`; `packages/cli/src/providers.ts:49`, `:63-64`

**What is wrong:** Token symbol, name, URI and provider factor text are written to the terminal unsanitised. `read-cmd.ts:109-113` strips control characters, but these renderers do not.

**Evidence:** A name of `"x\n  creator   FAKE\u001b[2K"` passed through raw, including the newline and the escape byte.

**Impact:** Anyone who creates a token can forge extra report lines (for example a false creator line) or use escape sequences to erase or restyle real ones, in the output of `watch`, `capture` and `risk`.

**Suggested fix:** Run every externally sourced string through one sanitiser that removes C0, C1 and bidirectional control characters before human output.

**Related seeds:** none

**Test:** none required (medium).

### CLAUDE-web-embed-cli-003
**Severity:** medium (uncertain; high if the flag rule is meant to cover the CLI)

**Location:** `packages/cli/src/main.ts:254`; `packages/pumpfun/src/watch.ts:50`; `packages/cli/src/commands/watch.ts:7`; `docs/env.md:20`

**What is wrong:** With no `--rpc` or `SOLANA_RPC_URL`, the CLI connects to `https://api.mainnet-beta.solana.com` and does not check `BARK_MAINNET_READ`. `watch` also ignores `--rpc` and `SOLANA_RPC_URL` and subscribes to the mainnet WebSocket.

**Evidence:** `docs/env.md:20` lists only `scripts/capture-tx.mjs` and `scripts/program-drift.mjs` as users of the flag, and nothing in `packages/cli/src` reads it. Established by code reading; I made no network call.

**Impact:** Mainnet reads happen without the opt-in, and an operator who points `watch` at devnet or localnet still gets mainnet data. These are reads only.

**Suggested fix:** Require an explicit endpoint, or require `BARK_MAINNET_READ=1` before using a mainnet default. Pass the chosen WebSocket endpoint to `PumpLaunchWatcher`. If the CLI is meant to be exempt, record that in `docs/env.md`.

**Related seeds:** none

**Test:** none required (medium).

### CLAUDE-web-embed-cli-004
**Severity:** medium

**Location:** `packages/venues/src/jupiter-swap-v2.ts:227-268` (`parseOrder`, outside slice); `packages/cli/src/providers.ts:9-26`

**What is wrong:** Missing monetary fields are defaulted to zero (and a missing swap mode to `ExactIn`), then rendered as observed values.

**Evidence:** `renderOrder(parseOrder({}), null)` prints `min out    0 base units of  (slippage 0 bps)`, `impact     0.00%`, `network       0.000000 SOL`, `fee subtotal  0.000000 SOL` and `platform fee  0 bps`. Because of the mode default, a missing mode cannot reach the `slippage bound unknown` branch.

**Impact:** "No fee" and "no price impact" are indistinguishable from "not reported". This contradicts the rule that missing evidence never implies safety. The CLI does not sign or send the order.

**Suggested fix:** Keep these fields nullable through parsing, print `unknown`, and omit or mark any subtotal that has an unknown part.

**Related seeds:** R3-G11-004

**Test:** none required (medium).

### CLAUDE-web-embed-cli-005

**Fix status:** fixed in bark-recon #28.
**Severity:** medium

**Location:** `packages/cli/src/commands/pnlcard.ts:22`; `packages/pnl/src/card.ts:32-39`, `:44` (outside slice); compare `packages/pnl/src/leaderboard.ts:46`

**What is wrong:** The card marks results provisional only for `orderUnknown`, not for `oversold` (sells without enough recorded buys). `pnlcard` also passes no prices, so `Unrealized` reads 0 for open positions.

**Evidence:** A fill set with a sell and no buy produced a card titled `PnL` with `Realized: 0` and no incomplete marker. The leaderboard marks the same condition incomplete. The card footer does disclose the number of unvalued mints.

**Impact:** A shareable image can present incomplete history as a final result.

**Suggested fix:** Treat `oversold` like `orderUnknown` on the card, and show `Unrealized` as unknown when any open position has no price.

**Related seeds:** AUD-021, AUD-053

**Test:** none required (medium).

### CLAUDE-web-embed-cli-006
**Severity:** medium

**Location:** `apps/web/package.json:16`; `package.json:19`; `apps/web/test/browser.mjs:7`, `release.mjs:4`, `release-two.mjs:4`, `accessibility.synthetic.mjs:6`; `apps/web/src/preview.ts:9-13`, `:86`

**What is wrong:** `test:browser` is not part of `npm test`, and I found no reference to it under `scripts/` or `.github/`. Three of its four files test `fixtureServer` (the archive UI). Only the accessibility file tests `contractServer`, which is what `npm run preview` serves.

**Evidence:** `package.json:19` includes `apps/web/dist/test/*.test.js` only.

**Impact:** Focus, reflow, target-size and disclosure properties can regress with every gate green. Closures of the R3-G9 items that rest on browser behaviour are not re-checked automatically, and mostly not on the served UI.

**Suggested fix:** Add a CI job for the browser suites and point the release suites at the served UI as well.

**Related seeds:** R3-G9-002 to R3-G9-006

**Test:** none required (medium).

### CLAUDE-web-embed-cli-007
**Severity:** low (latent: no producer of this field found in the repo)

**Location:** `packages/tokenpage/src/page.ts:70`, `:197-205`; `packages/tokenpage/test/page.test.ts:115-117`

**What is wrong:** `lateBuyerNetLamports` is documented as "Net lamports spent" by late buyers, but a negative value (net spend below zero, so they took out more than they put in) prints "late buyers are net down". A positive value prints "net up". Zero prints "no late-buyer flow recorded yet", which confuses a measured zero with missing data. The test asserts the code's sign, not the documented one.

**Impact:** A producer that follows the field documentation would get the verdict reversed.

**Suggested fix:** Decide the sign convention, align the name, documentation and sentence, and represent missing flow as null. Note that spend alone does not show whether holders are under water.

**Related seeds:** none

**Test:** none required (low).

### CLAUDE-web-embed-cli-008
**Severity:** low

**Location:** `packages/tokenpage/src/page.ts:161`

**What is wrong:** The default marker window ends at the last candle's bucket start, not its end, so events inside the last bucket are dropped.

**Evidence:** With a last candle at 60 and a graduation marker at 90, the page had 0 markers.

**Impact:** The most recent events, such as a graduation, can disappear from the page.

**Suggested fix:** Extend the window to the end of the last bucket.

**Related seeds:** none

**Test:** none required (low).

### CLAUDE-web-embed-cli-009

**Fix status:** fixed in bark-recon #24.
**Severity:** low

**Location:** `packages/cli/src/operator-status.ts:308`

**What is wrong:** The handoff completeness check allows a fixed set of non-index files. It lacks `PR-ROUND3.md`, `WAVE4-REVIEW-CHECKLIST.md` and `WAVE4-STATUS.md`, which exist in `docs/handoff/`.

**Evidence:** `node packages/cli/dist/src/entry.js status` exits 1 and prints `Latest handoffs: unknown` and `Unavailable records: docs/handoff/INDEX.md`. The tests use synthetic repository trees, so they did not catch it.

**Impact:** The operator status command is broken on the integration head. It fails closed.

**Suggested fix:** Update the allowlist (or derive it from the index) and add one test that runs against the real tree.

**Related seeds:** none

**Test:** none required (low).

### CLAUDE-web-embed-cli-010
**Severity:** low

**Location:** `packages/cli/src/page-html.ts:23-42`; `packages/cli/src/commands/page.ts:60-125`

**What is wrong:** The HTML report drops context.
- The last price carries no quote mint or precision.
- `venuesCapturedAt` is never passed, and the rejected venue pair count is absent from the HTML.
- `--launch`, `--risks` and `--holders` files are not bound to the requested mint.

**Impact:** A saved report can be read with the wrong unit or stale venue data, and facts from another token can be attached without any error.

**Suggested fix:** Carry quote identity, capture time and rejected count into the view, and require each input file to name the mint.

**Related seeds:** AUD-064

**Test:** none required (low).

### CLAUDE-web-embed-cli-011
**Severity:** low

**Location:** `packages/cli/src/main.ts:70-119`, `:145`; `packages/cli/src/commands/prices.ts:22`; `packages/cli/src/commands/alerts.ts:22`, `:25-27`

**What is wrong:**
- `parseArgs` consumes only a few flags. Other flags, or their values, are taken as the target (`page --html o.html <mint>`, `holders --full <mint>`, `basis --chain SOL/USDC`).
- `BigInt(amount)` accepts `0x10` and negative values.
- The `prices` fixture path accepts `NaN`.
- `alerts from --holders` is cast without validation, and a missing `--labels` file is silently ignored.

**Impact:** Confusing failures, and alert rules proposed without the labels the operator asked for.

**Suggested fix:** Parse all flags from one table, require canonical positive decimal amounts, validate fixture and holder rows, and fail on a missing named file.

**Related seeds:** none

**Test:** none required (low).

### CLAUDE-web-embed-cli-012

**Fix status:** fixed in bark-recon #33.
**Severity:** low

**Location:** `packages/cli/src/read-cmd.ts:112`

**What is wrong:** `/safe|verified/i` replaces the whole cell with `[omitted]`, including cells that say "unsafe" or "unverified".

**Impact:** The filter meant to block assurance language also removes cautions.

**Suggested fix:** Match whole assurance words and keep negated forms, or redact only the matched term.

**Related seeds:** none

**Test:** none required (low).

### CLAUDE-web-embed-cli-013
**Severity:** info

**Location:** `apps/web/src/preview.ts:67-68`

**What is wrong:** The preview proxy computes the content digest from the body it is about to send and hard-codes profile `test`.

**Impact:** The client's digest and profile checks are self-attested and do not show that a record is unchanged from its source. This is acceptable for a synthetic preview only.

**Suggested fix:** Say so in the preview documentation, and take digest and profile from the data source before any real data is used.

**Related seeds:** none

**Test:** none required.

### CLAUDE-web-embed-cli-014
**Severity:** info

**Location:** `packages/chart/src/markers.ts:55` (field declared at `:26`)

**What is wrong:** `reserveMarkers` stores a share in basis points in `Marker.amount`, which is documented as base units.

**Impact:** A consumer that formats `amount` as tokens would show a wrong quantity. I found no such consumer.

**Suggested fix:** Add a separate basis-points field or change the documented meaning.

**Related seeds:** none

**Test:** none required.

### CLAUDE-web-embed-cli-015

**Fix status:** fixed in bark-recon #36.
**Severity:** info

**Location:** `packages/embed/src/embed.ts:41`, `:97`, `:123`, `:156`, `:164`, `:189`

**What is wrong:** The framing origin is optional and not part of the signed payload, there is no maximum lifetime, and any non-blank string is accepted as the HMAC secret.

**Impact:** A leaked URL can be framed anywhere the host does not check the origin, for as long as the signer chose. The optional origin is documented in the code.

**Suggested fix:** Have hosts enforce `frame-ancestors`, cap the lifetime at verification, and require a minimum secret length.

**Related seeds:** R3-G10-006

**Test:** none required.

## Seed status

The R3-G9 items are marked closed (model review) in `R3-FINDINGS.json`, except G9-002 (reopened). The status below is what I could confirm. No browser tests were run.

| ID | Status | Evidence |
|---|---|---|
| R3-G9-001 | appears fixed | Scoped observation at `apps/web/src/intent-screen.tsx:55`; covered in `apps/web/test/screens.test.ts` |
| R3-G9-002 | still open | `app.tsx:116-118` records a return point only for triggers with an `id`. The links at `contract-screen.tsx:58-59` and `release-two.tsx:88` have none. The `ReadBoundary` key at `app.tsx:149` includes the project, so the market query is lost on remount |
| R3-G9-003 | appears fixed | For the listed tables, by code reading. Residual: the UTC row header in the contract candle table (`contract-screen.tsx:105-108`) has no mobile label |
| R3-G9-004 | undetermined | The fix is visible in the archive UI code; not checked in a browser or on the served UI |
| R3-G9-005 | undetermined | In the contract UI the "stale" scenario returns state partial with freshness not established |
| R3-G9-006 | appears fixed | In archive `release-two.tsx:77`, `:100`. The contract market search (`contract-screen.tsx:182-189`) has no field error association |
| R3-G9-007 | appears fixed | Ordering test in `apps/web/test/screens.test.ts` |
| R3-G10-006 | still open | `packages/embed/src/embed.ts` has no compliance or F14 gate |
| R3-G11-004 | still open | Finding 004 |
| AUD-021 | still open (partial) | The CLI boundary rejects mixed or unknown denominations; per-denomination grouping is still `test.todo` (`packages/cli/test/denomination.synthetic.test.ts:70-71`) |
| AUD-033 | still open | `packages/cli/src/main.ts:130` TODO; `denomination.synthetic.test.ts:62` todo |
| AUD-053, AUD-054 | still open (partial) | Same boundary check and todo as AUD-021 |
| AUD-064 | still open (partial) | `denomination.synthetic.test.ts:71` todo |
| AUD-068 | undetermined | Mostly outside the slice; `watch` uses `PumpLaunchWatcher` |
| AUD-113 | undetermined (partial) | A credential-bearing RPC URL on the HTTP path printed only the host. The WebSocket error path (`commands/watch.ts` `onError` prints `error.message`) was not exercised |

## Checked with no finding

- Embed verification: canonical payload, `timingSafeEqual`, exclusive expiry.
- HTML escaping and the static SVG validator.
- Preview server: loopback host, GET only, CSP; money actions blocked.
- Backup and replay: offline, with symlink and secret checks.
- `risk` handles an unknown authority status.

## Coverage

**Read fully:**
- All source in `packages/embed/src`, `packages/tokenpage/src`, `packages/chart/src`.
- All of `apps/web/src`, plus its `package.json`, `build.mjs`, `index.html`, README and `tsconfig`.
- All of `packages/cli/src`, including `commands/`.
- Tests: `apps/web/test/screens.test.ts`, `contract.synthetic.test.ts`, `packages/cli/test/order-display.synthetic.test.ts`.

**Read partially:**
- `apps/web/style.css`; parts of `foundation.test.ts`, `release-two.test.ts` and `tokenpage/test/page.test.ts`.
- Outside the slice, only what was needed: the Jupiter parser, GoPlus factors, DEX venue summary, PnL card and leaderboard, liquidity alert state, support secret checks, harness seed reads, `scripts/dev-server.mjs`.

**Not covered:**
- Most tests in `cli`, `chart`, `embed` and `tokenpage` were run and searched for skips and todos but not read, so I make no claim that their assertions are sound.
- The browser suites were not run.
- No network or live RPC behaviour was exercised.

**Scratch files:** temporary probe scripts and their outputs were written under `/tmp`, outside the two permitted paths, and removed afterwards. Nothing in the repository was changed apart from this report.
