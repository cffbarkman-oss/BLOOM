# Resume checkpoint, round 150

**Last updated 2026-11-23, round 150 of 200.** Nothing depends on a conversation; this file plus the repository is
the state.

## State

| | |
| --- | --- |
| HEAD | see `git log -1`; this commit is the tip |
| CI | green on every pushed commit |
| Tests | **1023 unit + 18 system**, 56 CLI cases, 24 gates |
| Labels | **282** - 213 rug, 22 survivor, 47 unclear (235 decidable); **27 untimed early rows** documented |
| Recon docs | **66** under docs/recon, 63 confidence-labelled plus 3 named navigation exceptions |
| Competitors | **21 of 21 named** have a doc; coverage enforced by test |
| Goal | active, round 150 of 200 |
| Solana RPC | **intermittent**: refused all morning, answered 200 in the evening; 162 of 279 labels scored through the paced scorer |

## Done, and where it lives

- **Decoders (13, chain-confirmed):** pump.fun v1-v3, PumpSwap, Meteora DAMM v2 and DBC, Meteora DLMM, Raydium
  AMM v4 / CPMM / CLMM / LaunchLab, Orca Whirlpools, Boop, Moonshot, BonkSwap; five pricing rules documented.
- **Believe:** venue resolved to Meteora DBC/DAMM v2; 954 mint pages catalogued; two record schemas parsed into a
  type, badges, a page, a CLI command and a demo card; mobile app reconstructed from store screenshots; platform
  token history measured. The mint/presale layer remains server-side.
- **Alerts:** rules, engine, Telegram/Discord/webhook payloads, graduation and spread delivery, liquidity drop
  rule with watcher, peak baseline, cooldown, scheduler and `liqalert` command.
- **Market data:** four-venue SOL/USDC chain pricing, spread alert, DEX Screener adapter, volatility selector.
- **Datasets:** 282 labels (235 decidable), an integrity test, a tested decay selector, a blind 30-record audit
  protocol with an agreement tool, a 172-of-235 re-score whose 63 unscored records are listed by mint, and the
  earlier 174-record snapshot.