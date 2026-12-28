# Protected source changes: txb-compile-copy-once

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/txbuilder/src/message.ts#compileMessage | 13ba9651a07e0756e8cd3d284c8ebf125ee17ce21c5b9ffc650fe93faab10c17 | self | compileMessage copies the blockhash and every instruction field once and encodes only the copies; shortVec writes one to three byte compact-u16 lengths and refuses values above 65535; a table of more than 127 accounts is refused; well-typed plans that compiled before give the same bytes; no fee amount, rate or split changed | frontier review: pending |
| whole:packages/txbuilder/ | 4c12623dc68df38feb8c7dece6893e2657d7a41623d467974c4580da4263e7b1 | self | compileMessage copies the blockhash and every instruction field once and encodes only the copies; shortVec writes one to three byte compact-u16 lengths and refuses values above 65535; a table of more than 127 accounts is refused; well-typed plans that compiled before give the same bytes; no fee amount, rate or split changed; tests and the three length todos updated to match | frontier review: pending |
