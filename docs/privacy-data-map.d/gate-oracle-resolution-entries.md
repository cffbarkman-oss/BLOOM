# gate-oracle-resolution-entries: the round-four oracle check reads resolution entries

The round-four oracle check still stores no user data. It now also reads
`docs/audit/R4-ORACLE-RESOLUTIONS.json` and its own index, in the worktree
and in the local Git history. These files hold finding ids, counts,
queue item ids and the ids of synthetic comparison rows. Nothing in them
comes from a person, a wallet or a live system. The only file it writes is
still that synthetic index, so the `nonstore` group still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/oracle-diff-round4.mjs` | `a09f2e17b6942a55-cb9d32b2b188715f-96b016710fbc7a39-ef00c32261f65fd7` |
