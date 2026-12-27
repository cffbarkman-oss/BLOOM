# tcw-gate-git-reads: audit-status reads register history once per check

These two gate scripts store no user data, and they still do not. The
audit-status gate now reads each register's git history once per check
through a cache that lives only in memory for that run. The register
self-row helper takes that cached git reader as an optional argument. The
`nonstore` group still fits both of them.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/audit-status.mjs` | `2399754f9de8ebbc-fda9585aa050a613-519f2c7e7600b185-014dd1952270e464` |
| `nonstore` | `scripts/register-self-row.mjs` | `18f816ce6d1a8d0d-2ac432f0afb97bcf-ad6ca672315b0fcb-6c8b9b4499069019` |
| `nonstore` | `scripts/tsgo-canary.mjs` | `4caa139f983210ce-8f1f055cf4f2450f-cf41c41c04483878-dc16972eab0f956b` |
