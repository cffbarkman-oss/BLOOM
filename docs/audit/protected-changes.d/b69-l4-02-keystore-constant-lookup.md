# Protected source changes: b69-l4-02-keystore-constant-lookup

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/auth/ | 16edb5f221485b978fd1907edfafaada569510a1530ef99a26cbc1990c8b6ef5 | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). KeyStore.verify reads one record, not all. Tests cover answers, revocation and open order streams. | frontier review: pending |
| packages/auth/src/keys.ts#KeyStore | fcb4f4a1b3393807016973775ccce0283f4b9d46ddae79ec0c4c645d38ad5cbe | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). Verify uses the hash index and a constant-time compare. Add checks the copy it keeps. | frontier review: pending |
| whole:packages/auth/ | ac0a6ddd5ca077c84b1e5af47d7ed4ae72c26a0085f0c1c180358ed3ccae1334 | self | Review fix for b69-l4-02. KeyStore.add again accepts hidden scopes and class getter scopes. A new test covers both. | frontier review: pending |
| packages/auth/src/keys.ts#KeyStore | debf4db254d40a8f29d7bee20da9641e49d7bf2481c17b14e8652c5a8ef95e8c | self | Review fix for b69-l4-02. When the spread leaves scopes out, add reads them once from the original record. It still checks the copy it keeps. | frontier review: pending |
| whole:packages/auth/ | b0340a60c55642d4bb3e09c91620f73124dddbcf5391842f62bea927394fae3f | self | Second review fix for b69-l4-02. KeyStore.add again accepts every hidden or getter-backed field. A new test covers all seven. | frontier review: pending |
| packages/auth/src/keys.ts#KeyStore | dfbb3dafa0b0c9a55290d3cef636bb5004e1404ebffe6032a9cc8250abe955ae | self | Second review fix for b69-l4-02. Add reads each field that the spread leaves out once, and checks it. Answers always carry the id. | frontier review: pending |
