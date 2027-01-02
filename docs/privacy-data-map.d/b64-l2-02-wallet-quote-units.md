# b64-l2-02-wallet-quote-units: total one wallet's realized PnL per quote asset

The wallet route builds a second map, from quote identity to one running total. An entry holds the
quote mint, its decimals, the number of positions and a running sum. The route already read all of it
from that wallet's fills. It lives for one request and goes away with the response. Nothing new is
stored or retained, so the groups, fields and retention keys of this source do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `telemetry, api-quota` | `packages/server/src/server.ts` | `c1eacddde24a4342-80cd8971557fa4d3-4e6c88cbbb8cc28f-9e4eb26998402585` |
