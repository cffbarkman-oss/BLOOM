# p2-m7-c4-web-buy-sell: remember the open trade ticket while its screen is mounted

`ReleaseScreen` in `screens.tsx` keeps one more value in memory: the devnet ticket that the user opened from
the marketplace. It holds the side, the name of a synthetic quote condition, and the last recorded review.
A review holds the terms that were on the screen and the time of that press. Those terms come from a
synthetic example. They name no account, wallet or person.

The value is dropped when the user opens any screen other than these two: marketplace and quote review. It is
also dropped when the screen unmounts. Nothing is written to a file, a cookie or browser storage. Nothing is
sent. No new subject, field or store group is added. The reviewed groups and their retention stay as they
are. The ticket component itself (`market-trade-ticket.tsx`) is stateless and keeps nothing.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `apps/web/src/screens.tsx` | `313f44660ba4d550-1fb85228bfcc1f10-7ef061d25015707e-089588f0783bd656` |
