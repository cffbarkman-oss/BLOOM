# gate-oracle-resolution-entries: the round-four oracle check reads resolution entries

The round-four oracle check still stores no user data. It now also reads
`docs/audit/R4-ORACLE-RESOLUTIONS.json` and its own index, in the worktree
and at the commit that added an entry. These files hold finding ids, counts,
queue item ids and the ids of synthetic comparison rows. Nothing in them
comes from a person, a wallet or a live system. The only file it writes is
still that synthetic index, so the `nonstore` group still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/oracle-diff-round4.mjs` | `38a4cbf349deb861-e4ac89715ea5fad0-ac0bcc64f6f0c040-8de975acc14d8ce0` |
