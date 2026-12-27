# tcw-gate-git-reads: audit-status reads register history once per check

These three gate scripts store no user data, and they still do not. The
audit-status gate now reads each register's git history once per check
through a cache that lives only in memory for that run. The register
self-row helper takes that cached git reader as an optional argument while
preserving its process-wide immutable-object cache. The tsgo canary script
also recognizes `createRequire` TypeScript compiler consumers. The
`nonstore` group still fits all three of them.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/audit-status.mjs` | `2399754f9de8ebbc-fda9585aa050a613-519f2c7e7600b185-014dd1952270e464` |
| `nonstore` | `scripts/register-self-row.mjs` | `b663a8488438d284-30befdbbc79eb043-1de019f256d8f237-211a5cb7bb143f1f` |
| `nonstore` | `scripts/tsgo-canary.mjs` | `4caa139f983210ce-8f1f055cf4f2450f-cf41c41c04483878-dc16972eab0f956b` |
