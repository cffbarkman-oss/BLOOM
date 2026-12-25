# tcw-gate-git-reads: audit-status reads register history once per check

These two gate scripts store no user data, and they still do not. The
audit-status gate now reads each register's git history once per check
through a cache that lives only in memory for that run. The register
self-row helper takes that cached git reader as an optional argument. The
`nonstore` group still fits both of them.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/audit-status.mjs` | `2399754f9de8ebbc-fda9585aa050a613-519f2c7e7600b185-014dd1952270e464` |
| `nonstore` | `scripts/register-self-row.mjs` | `7a745b43401b0ba6-b52470328a2582df-15a9e17bbf02e924-113e9c6f58eedfc1` |
