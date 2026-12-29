# Protected source changes: w37-11-c4-fgates-assumption-register-shape

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-gates/ | dbda4d5bce1d576fc632e452614d9e47e5ae0e6bb8f8f75b5ca96824c3345993 | self | w37-11-c4-fgates-assumption-register-shape: requireAssumption (src/decisions.ts) refuses a row without a visible restriction, source, assumed value or owner decision, a question outside Q01 to Q17, an unsupported profile name, an answered owner row without a visible date, and every id when a register has the wrong JSON shape; src/profile-policy-audit.ts applies the same owner date rule; shipped registers resolve as before, and no signer, key, cluster, flag or fee changes | frontier review: pending |
