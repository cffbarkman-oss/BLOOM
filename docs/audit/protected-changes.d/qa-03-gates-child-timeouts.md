# Protected source changes: qa-03-gates-child-timeouts

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-gates/ | fd7c38b44654da7f0fa1d7eebcbba5f5bb7a31cafcf297cedd520943b6741a24 | self | Test only (qa-03): each child process started by guards.test.ts has a 60 s limit, and one that does not finish fails its test instead of counting as a refusal. No assertion is removed and no line moves. | frontier review: pending |
