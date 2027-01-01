# Protected source changes: b69-l4-02-keystore-constant-lookup

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/auth/ | 16edb5f221485b978fd1907edfafaada569510a1530ef99a26cbc1990c8b6ef5 | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). KeyStore.verify reads one record, not all. Tests cover answers, revocation and open order streams. | frontier review: pending |
| packages/auth/src/keys.ts#KeyStore | fcb4f4a1b3393807016973775ccce0283f4b9d46ddae79ec0c4c645d38ad5cbe | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). Verify uses the hash index and a constant-time compare. Add checks the copy it keeps. | frontier review: pending |
