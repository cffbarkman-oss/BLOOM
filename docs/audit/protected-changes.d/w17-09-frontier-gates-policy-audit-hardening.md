# Protected source changes: w17-09-frontier-gates-policy-audit-hardening

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-gates/ | f5d4b044931054c2bbe521bfc729dc695fb1d12bac87bdfd25ac273c2920020f | self | w17-09-frontier-gates-policy-audit-hardening: summarizeGateProfilePolicy (src/profile-policy-audit.ts) reads caller data by own key only and copies lists and rows; inherited, sparse, unreadable or wrongly shaped sections, registers, rows and flag maps now refuse with a stated reason instead of passing, throwing or being skipped; a register row must name Q01 to Q17, its owner decision, a restriction and supported profiles; read-only dry run, no real gate, signer, key or fee changes | frontier review: pending |
