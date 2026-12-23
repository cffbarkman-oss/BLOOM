# Protected source changes: w17-03-txbuilder-launch-plan-hardening

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/txbuilder/ | 7cfb7dbaecc1d4e2eb86ecf91d5c12b32fb974c7c24ae11c4df685e3f5f99d10 | self | Launch params are validated by field before encoding and plan faults are named; encoded bytes are unchanged | frontier review: pending |
| whole:packages/txbuilder/ | 10552ae3e1151100cf8c7a98706fa992f6acf964548932171746b7fd10f779c0 | self | The final pool account check reads the regenerated plan, not params a second time; encoded bytes are unchanged | frontier review: pending |
