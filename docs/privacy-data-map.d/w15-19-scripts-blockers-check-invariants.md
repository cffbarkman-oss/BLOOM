# w15-19-scripts-blockers-check-invariants: blocker check split into functions

The script still reads only `docs/unverified.json` and `docs/blockers.json`,
both committed. It holds no user data and writes no files.

- **File reads:** both now go through one helper, which reports any unreadable file.
- **Sets:** they hold claim ids from those documents, only while the check runs.
- **Group:** `nonstore` still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/blockers-check.mjs` | `5a8fc037906528d5-867553ae139d4209-3273de5011f37594-89b2a09701ac3fa5` |
