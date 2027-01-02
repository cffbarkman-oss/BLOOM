# Protected source changes: b69-l4-04-alpha-access-budgets

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/auth/ | d9b90b1cee22766cbb342a800b6a08c1638ae9bcd456bdbde756e932de0e0841 | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). The alpha access store needs a limits port. After the code matched a live invitation, it spends one of 3 confirmation messages or 5 redemption attempts an hour. A port that throws or answers unclearly refuses. The refusal log keeps 1,000 entries and counts the dropped ones. No other auth source file changes. | frontier review: pending |
