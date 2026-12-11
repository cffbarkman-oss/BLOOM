# Resume checkpoint, round 192

> **Historical snapshot — superseded for current project status:** see the [state of the project](../state-of-the-project.md). Original observations and counts below are retained.

**Last updated 2026-11-23, round 192 of 200.** Nothing depends on a conversation; this file plus the repository is
the state.

## State

| | |
| --- | --- |
| HEAD | see `git log -1`; this commit is the tip |
| CI | green on every pushed commit |
| Tests | **1071 unit + 20 system**, 59 CLI cases, 24 gates |
| Labels | **282** - 213 rug, 22 survivor, 47 unclear (235 decidable); 27 untimed early rows documented |
| Matrix | **172 of 235 scored**; the 63 unscored are listed by mint in docs/evidence/matrix-172.json |
| Recon docs | **79** under docs/recon; 76 carry a confidence line, 3 are navigation (index, gaps, this file) |
| Competitors | **21 of 21 named** have a doc; coverage and confidence labels are enforced by tests |
| Goal | active, round 192 of 200 |
| Solana RPC | **intermittent**: refused all morning, answered for one window, refused again |

## Done, and where it lives

- **Decoders (13, chain-confirmed):** pump.fun v1-v3, PumpSwap, Meteora DAMM v2 and DBC, Meteora DLMM, Raydium
  AMM v4 / CPMM / CLMM / LaunchLab, Orca Whirlpools, Boop, Moonshot, BonkSwap; five pricing rules documented.
- **Extra targets:** Believe (venue Meteora DBC/DAMM v2, 954 mint pages, two record schemas, mobile market) and
  **StonkFun** (Raydium LaunchLab front end, stock-paired launches, found in a pool feed); **GoonFi** recorded as a
  venue lead with two program ids and no layout.
- **Alerts:** rules, engine, Telegram/Discord/webhook payloads, graduation and spread delivery, liquidity drop
  rule with watcher, peak baseline, cooldown and scheduler, and a sentiment rule with visible thresholds.
- **Market data:** four-venue SOL/USDC chain pricing, spread alert, DEX Screener adapter, volatility selector.
- **Datasets:** 282 labels, an integrity test, a tested decay selector, a blind 30-record audit protocol, a
  174-record snapshot superseded by a reproducible 172-of-235 matrix, and the 63 unscored listed for the next window.
- **Stream:** offline benchmark plus backfill planner, replay merger, restart state, provider-injected loop and a
  demo script; no transport.
- **PnL and wallets:** positions, portfolio, deterministic leaderboard with an incomplete flag, a quote-unit PnL
  card, and CLI surfaces (`leaderboard`, `pnlcard`).
- **Sentiment:** scorer, aggregator, validated post-ingestion adapter, `sentiment` CLI, alert rule and delivery.
- **Telegram chain (no transport):** command parser, ed25519 signed-nonce wallet binding, in-memory and file-backed
  stores, confirmation tokens, a sliding per-chat limiter, and a flow that returns replies and proposals.
- **Order planning:** copy-trade planner, gates, migration snipe policy planner, DCA planner.
- **Verification:** reproduce guide (commands checked), public-data limits with incidents, 24 gates, generated
  indexes, and integration tests for imports, versions, cycles, evidence, doc coverage and confidence labels.

## Open, and why

- **63 unscored decidable labels:** the RPC refused before the window closed. The queue is listed and the scorer
  takes it with `--mints`; a dry run matches all 63.
- **Human audit** of the 30-record sheet: the only thing that moves claim 25 past partial-human.
- **Live stream transport:** a Yellowstone/Helius client behind the tested provider interface.
- **Live X ingestion:** needs a licensed key, a storage policy and a retention decision.
- **GoonFi layout:** needs one transaction or account read from the RPC.
- **Execution-path gaps for BullX, Padre, Trojan, Bloom:** public evidence only, and each profile says so.
- **Telegram transport:** the flow exists; nothing receives an update or sends a reply.

## Next steps, in order

1. When the RPC allows: `node scripts/score-queue.mjs && node scripts/score-signals.mjs --mints /tmp/unscored-mints.json --new-limit 63`, then
   `node scripts/matrix-offline.mjs --json docs/evidence/matrix-172.json` to refresh the matrix.
2. A person fills docs/audit/labels-audit-sheet.jsonl, then `node scripts/audit-agree.mjs`.
3. Wire a stream provider and the backfill scheduler behind the documented interface.
4. One GoonFi transaction sample to turn the lead into a layout.

## Verify before working

```
git log --oneline -1 && git status --porcelain
node packages/cli/dist/src/main.js label status
node scripts/matrix-offline.mjs | head -8
node scripts/index.mjs --check && node scripts/claims.mjs --check
npm run check
curl -s -m 8 -o /dev/null -w '%{http_code}' -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' https://api.mainnet-beta.solana.com
```
