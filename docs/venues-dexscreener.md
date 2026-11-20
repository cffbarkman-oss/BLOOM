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

---

## The command

    $ bark-recon basis --venues <mint>            # live, one request
    $ bark-recon basis BONK --venues-file p.json  # the same path from a recorded response

    venue        pairs     liquidity usd      volume 24h
    orca             1           392,847         311,355
    meteora          1           279,536               0
    raydium          1            63,848          18,477

    spread    32.25% between orca (low 0.000002056) and raydium (high 0.000002719)
    note      the spread is reported, not averaged: one price would hide both ends
    coverage  3 pair(s), 1 without a price

The fixture flag is the same pattern as holders and curve: a recorded response makes the live path
testable offline, and the harness runs it so the rendering cannot drift.

---

## A pair, not a mint

    $ bark-recon basis BONK --venues
    resolved BONK -> DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
    venues DezXAZ8...
      orca      10   392,584   312,924
      meteora   11   278,630   141,639
      raydium    9    63,789    18,493
    spread    32.25% between orca and raydium

The symbol is resolved to a Solana mint through the Backpack registry before the venue query, which
is the first time the multi-chain resolver does work for a command other than resolve.

### The limitation this exposed

    $ bark-recon basis SOL/USDC --venues
    resolved SOL -> So11111111111111111111111111111111111111112
    venues: no pairs for So11111111111111111111111111111111111111112

DEX Screener does not index the wrapped-SOL mint, so a pair whose base is native SOL has no venue
rows. The command says exactly that and exits 1 rather than printing an empty table as if the token
had no liquidity. Query the token being traded, not the chain's native asset - and if Bark ever
needs SOL itself, it will need a second source rather than a different query.

The API's pairs: null response is parsed as an empty list for the same reason: a token that is not
indexed is a fact about the source, not a malformed payload.
