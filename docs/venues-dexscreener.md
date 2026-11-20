# DEX Screener: the cross-venue snapshot

Two modules, two questions:

| Module | Question | Output |
| --- | --- | --- |
| dexscreener.ts (adapter) | what is this token worth on its best pair | MarketSnapshot |
| dexscreener-pairs.ts (summary) | where does it trade, how deep, and how much do venues disagree | venue totals + spread |

The summary never averages prices. Live on 2026-11-20, one BONK request returned 30 pairs across
Orca, Meteora and Raydium with a **32.2% spread** between the low and high venue - and averaging
that would have produced a number no trader could have executed at.

Rules the tests pin:

- an unvalued pair leaves a venue total a floor, not a guess
- one priced pair means no spread, not a spread of one
- the spread names both venues and the ratio, so a reader can check it
- both response shapes parse (object with pairs, or the bare array)
- unusable entries are counted, not dropped silently

Evidence: docs/evidence/dexscreener-bonk-2026-11-20.json.
