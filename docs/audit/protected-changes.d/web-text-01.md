# Protected source changes: web-text-01

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | 023c87c8a942d3ac55a2477fe234bbeeaec91671dc6619ff7ac8ce67e948a177 | self | web-text-01: the watchlist and the risk panel share one text and time screen (text-screen.ts, moved out of risk-panel.tsx with the same rules), so the watchlist now also withholds a name, source, quote or caption that holds a hidden character or a listed word split by one, and shows an impossible calendar time as Time unknown; the watchlist keeps its 128 character cap; read-only screen, no network, no signing, no fee | frontier review: pending |
