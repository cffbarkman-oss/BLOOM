# Protected source changes: w17-05-embedded-provider-cost-matrix-hardening

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/embedded/ | e76f6be76d4ea9b006e574a7fcbd4e7f79e55c1a6be51def624bd3c00e7b3a60 | self | w17-05: the provider matrix prices each plan in exact decimals, so float noise no longer adds a cent or a signature or picks the wrong plan at an equal price; non-finite or negative usage and price terms are refused by field; the 2^50 cent bound is checked on the exact amount; a fit score tie goes by code unit, not by locale; cost.ts, providers.ts and the published terms are unchanged; no keys, signing, network or Bark fee code | frontier review: pending |
