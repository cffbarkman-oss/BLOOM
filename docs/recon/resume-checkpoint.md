# Resume checkpoint, round 150

**Last updated 2026-11-23, round 150 of 200.** Nothing depends on a conversation; this file plus the repository is
the state.

## State

| | |
| --- | --- |
| HEAD | see `git log -1`; this commit is the tip |
| CI | green on every pushed commit |
| Tests | **1023 unit + 18 system**, 56 CLI cases, 24 gates |
| Labels | **258** - 191 rug, 22 survivor, 45 unclear (213 decidable); **27 untimed early rows** documented |
| Recon docs | **66** under docs/recon, 63 confidence-labelled plus 3 named navigation exceptions |
| Competitors | **21 of 21 named** have a doc; coverage enforced by test |
| Goal | active, round 150 of 200 |
| Solana RPC | **throttled this host** since 2026-11-23; matrix is 72 of the then-191 decidable |

## Done, and where it lives

- **Decoders (13, chain-confirmed):** pump.fun v1-v3, PumpSwap, Meteora DAMM v2 and DBC, Meteora DLMM, Raydium
  AMM v4 / CPMM / CLMM / LaunchLab, Orca Whirlpools, Boop, Moonshot, BonkSwap; five pricing rules documented.
- **Believe:** venue resolved to Meteora DBC/DAMM v2; 954 mint pages catalogued; two record schemas parsed into a
  type, badges, a page, a CLI command and a demo card; mobile app reconstructed from store screenshots; platform
  token history measured. The mint/presale layer remains server-side.
- **Alerts:** rules, engine, Telegram/Discord/webhook payloads, graduation and spread delivery, liquidity drop
  rule with watcher, peak baseline, cooldown, scheduler and `liqalert` command.
- **Market data:** four-venue SOL/USDC chain pricing, spread alert, DEX Screener adapter, volatility selector.
- **Datasets:** 258 labels, an integrity test, a tested decay selector, a blind 30-record audit protocol with an
  agreement tool, a dated 174-record matrix snapshot and a 72-of-191 partial re-score.
- **Stream:** offline benchmark plus backfill planner, replay merger, restart state and a provider-injected loop
  with a demo script; no transport.
- **PnL:** positions, portfolio and a deterministic wallet leaderboard with an incomplete-history flag and a CLI.
- **Sentiment:** scorer, aggregator, validated post-ingestion adapter and a `sentiment` CLI; no live X.
- **Integrity tests:** workspace imports and versions, dependency cycles, evidence files, label rows, recon doc
  coverage and confidence labels.

## Open, and why

- **RPC-throttled work:** the matrix on 213 decidable labels, new uniform samples, fresh decoder fixtures and live
  holder scans. The scorer is paced and resumable; failures are cached for retry. No TLS or DNS workaround.
- **Human audit** of the 30-record sheet: the only thing that moves claim 25 past partial-human.
- **Live stream transport:** a Yellowstone/Helius client behind the tested provider interface.
- **Live X ingestion:** needs a licensed key, a storage policy and a retention decision.
- **Execution-path gaps for BullX, Padre, Trojan, Bloom:** no session, no docs; certificate and bundle evidence
  only, and each profile says so.

## Next steps, in order

1. When the RPC path allows: `node scripts/score-signals.mjs --new-limit 60 --max-per-minute 20` until coverage
   completes, then replace the dated matrix in docs/recon/benchmark-200.md.
2. Re-run the uniform sampler to balance the promoted-heavy batch.
3. A person fills docs/audit/labels-audit-sheet.jsonl, then `node scripts/audit-agree.mjs`.
4. Wire a real stream provider and backfill scheduler behind the documented interface.

## Verify before working

```
git log --oneline -1 && git status --porcelain
node packages/cli/dist/src/main.js label status
node scripts/index.mjs && npm run check
curl -s -m 8 -o /dev/null -w '%{http_code}' -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' https://api.mainnet-beta.solana.com
```
