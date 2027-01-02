# Protected source changes: b69-l4-04-alpha-access-budgets

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/auth/ | 969bd544ccd61352b3d187a56361b3b92998242ec9f42ed0aa0515647bb09bb7 | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). The alpha access store needs a limits port. After the code matched a live invitation, it spends one of 3 confirmation messages or 5 redemption attempts an hour. A port that throws or answers unclearly refuses. So does a port that answers with a promise. Its later rejection is dropped and cannot end the process. The refusal log keeps 1,000 entries and counts the dropped ones. No other auth source file changes. | frontier review: pending |
