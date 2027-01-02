# Protected source changes: b69-l4-04-alpha-access-budgets

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/auth/ | d3f0854c5c6582fcae84c7fd1db3a3c6749b7b1c8259d1212777862ade4668f6 | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). The alpha access store needs a limits port. After the code matched a live invitation, it spends one of 3 confirmation messages or 5 redemption attempts an hour. A port that throws or answers unclearly refuses. So does a promise as the answer. So does any field, symbol keys included, that throws or holds an object. Each field and `then` is read once. A rejected promise found there is handled, so it cannot end the process. The refusal log keeps 1,000 entries and counts the dropped ones. No other auth source file changes. | frontier review: pending |
