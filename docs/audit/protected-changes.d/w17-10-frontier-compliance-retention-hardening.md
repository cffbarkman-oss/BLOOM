# Protected source changes: w17-10-frontier-compliance-retention-hardening

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-compliance/ | b1ccd534486238b44f8346019a7fe1171779642adc5c699580ad83f581b970ff | self | w17-10 retention matrix hardening (23 Dec 2026): summarizeComplianceRetentionMatrix reads each caller field once, judges all checks before any host source is called, names broken triggers and windows in the blocker reason, refuses blank subjects and grants dated after the clock, and echoes only known text reasons; adds test/retention-matrix-hardening.synthetic.test.ts; no existing test changed | frontier review: pending |
| whole:packages/frontier-compliance/ | 33074d548a5348c6f8e24389338a4f5b7e0aa50195679d347a89a066e3aa635c | self | w17-10 follow-up (24 Dec 2026): a negative or malformed trigger or window keeps its own blocker reason when the rule also carries names that are not text; three cases added to test/retention-matrix-hardening.synthetic.test.ts; comments and new test titles reworded; no existing test changed | frontier review: pending |
