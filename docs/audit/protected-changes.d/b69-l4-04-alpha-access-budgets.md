# Protected source changes: b69-l4-04-alpha-access-budgets

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/auth/ | c4560e05330cb956f3c8d60128c9de9e4ed098a33e4040e91ad31474b030e463 | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). The alpha access store needs a limits port. After the code matched a live invitation, it spends one of 3 confirmation messages or 5 redemption attempts an hour. A port that throws or answers unclearly refuses. So does a promise as the answer or in any field of it. Its rejection is dropped and cannot end the process, even when another field is missing or throws. The refusal log keeps 1,000 entries and counts the dropped ones. No other auth source file changes. | frontier review: pending |
