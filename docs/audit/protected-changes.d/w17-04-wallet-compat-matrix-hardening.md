# Protected source changes: w17-04-wallet-compat-matrix-hardening

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/wallet/ | e5b7ddaa1e6d3a0888beabf0f2b4f5ab5b90cc4e3331c489dc479daf5828821f | self | w17-04 makes the wallet matrix refuse inherited fields, holes, malformed lists and options; standard.ts is unchanged | frontier review: pending |
| whole:packages/wallet/ | efa30d097cae3525851dbcb6a15e1f188ac4098f2cade47f4c2652b4c43daa93 | self | w17-04 also refuses an oversized column list unread and tests both halves of an inherited stored choice | frontier review: pending |
