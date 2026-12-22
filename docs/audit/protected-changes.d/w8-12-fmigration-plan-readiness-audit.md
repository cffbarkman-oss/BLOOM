# Protected source changes: w8-12-fmigration-plan-readiness-audit

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-migration/ | 15c0f013f0528750b73a836a03cf9a79f472b10979647c7f294d6a4d04ea45a1 | self | w8-12 (Wave 8 C4): new read-only plan-readiness-audit.ts with its synthetic test. summarizeMigrationPlanReadiness names each exactPlan clause, replays MigrationJournal transitions and keeps the deny-by-default F10 posture. Existing src files unchanged; no fee, amount, rate or split change | frontier review: pending |
| whole:packages/frontier-migration/ | dd0959ef22b03a72a1911bb73a40cb4462a3231e24286424378b8898b66babd4 | self | w8-12 fix round 1: tamper rows pin each reachable replay rule. Every report lists its unassessed evidence. Existing src files unchanged; no fee, amount, rate or split change | frontier review: pending |
| whole:packages/frontier-migration/ | 6dbc50674c8c278c6c5ed7a63f1331e80c06cf55dfe5f77bb92b25e618b1bf85 | self | w8-12 fix round 2: rows pin the graduation occurrence hold and a patched native port instance. They also pin receipt and post-effect binding, a second no-dispatch and the binding guards. Existing src files unchanged; no fee, amount, rate or split change | frontier review: pending |
