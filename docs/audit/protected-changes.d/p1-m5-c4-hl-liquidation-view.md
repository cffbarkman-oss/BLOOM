# Protected source changes: p1-m5-c4-hl-liquidation-view

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/simulate/ | 749decba1920362ff26509cfa6f0a946aa232b50d908361d2afa298560b62a9f | self | New read-only module hyperliquid-liquidation-view.ts and its synthetic test. It shows the venue's liquidation price for one Hyperliquid perpetual position, and its distance from the mark. A missing price stays unknown and is never estimated. It has no order, close or leverage call. No existing file of this package changes | frontier review: pending |
