# Protected source changes: b72-l3-05-hl-fills-set-lookup

The fill reader checked every fill against all earlier fills and then against all known orders.
It now looks each one up in a set.

- **Repeated fill:** the key is the trade ID, a colon and the order ID, both in full decimal text. A repeated pair still refuses the whole page. Two orders of one trade are still accepted.
- **Known order:** order numbers stay bigint and client order IDs stay lower-case text. Neither can match the other.
- **Compared with main:** both builds gave the same answer, refusal or error for 30,000 random pages. Malformed fills and bad lookups were among them.
- **Time:** the p50 for 2,000 fills and 2,000 known orders fell from about 90 ms to 25 ms. The host had two CPUs and a load of 17.

Both sets live only while one page is checked. Nothing is signed or sent as an order.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/embedded/ | e2ac6bc3fa7870788a5087b72131ccd22e49964d52ef88ffe35679729c302d7b | self | Look up repeated fills and known orders of a Hyperliquid testnet fill read in sets instead of nested scans. Answers and refusals stay the same. Read only. | frontier review: pending |
