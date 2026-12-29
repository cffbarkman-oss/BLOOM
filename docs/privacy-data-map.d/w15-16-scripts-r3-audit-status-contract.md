# w15-16-scripts-r3-audit-status-contract: R3 audit status as testable functions

The script holds no user data, before or after this change. It keeps one constant
set of status names. While it validates a register it also holds a set of seen
finding IDs and a map of finding groups. Both live in memory for one run only.
It reads the two committed finding registers and reads or writes `R3-OPEN.md`.

The digest changes because these same allocations and file calls moved from the
top level into `buildR3AuditStatus` and `main`. No store, file or personal
field was added, so the `nonstore` group still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/r3-audit-status.mjs` | `91547ff61b2db991-1961fc2d1a1e3c26-d80c9410652e7f02-01668c69ff33d2ef` |
