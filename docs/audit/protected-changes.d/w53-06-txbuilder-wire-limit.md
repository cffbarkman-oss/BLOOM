# Protected source changes: w53-06-txbuilder-wire-limit

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/txbuilder/ | b65b4b1b33292b8cfecb6a2b1d28c422bb1fac0cae83bcd43b0555b7e66d30e0 | self | assembleTransaction refuses a legacy or v0 transaction above 1232 wire bytes, after the signature count checks and before any signature is verified; bytes within the limit are unchanged; no fee amount, rate or split changed | frontier review: pending |
