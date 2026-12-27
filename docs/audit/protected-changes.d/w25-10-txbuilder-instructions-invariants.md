# Protected source changes: w25-10-txbuilder-instructions-invariants

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/txbuilder/src/instructions.ts#pubkeyBytes | 0168863a343a3ab565e57d785e01c1148f93b8f758d5ce113d5e67decd14632c | self | Only a primitive string is decoded; raw bytes and length-32 objects are refused with the same error | frontier review: pending |
| whole:packages/txbuilder/ | 63d3cc22b2df2ffad555ab5ec54021a1d88debcec2a2dc0c34746df98707315a | self | u64 and pubkeyBytes refuse non-primitive values; bytes for valid inputs are unchanged; synthetic instruction tests added | frontier review: pending |
