# Protected source changes: w6-16-simulate-honeypot-classification-matrix

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/simulate/ | 19eaa82291e3cfc1a28a9c286d250b6fea3e754261ee6165f2bdf9e10b76ced8 | self | w6-16-simulate-honeypot-classification-matrix (Wave 6 C3, M2). New src/honeypot-summary.ts adds summarizeHoneypotAssessment over classifySimulation and honeypotFactor. Classes: clean, high-tax, zero-output, revert, indeterminate. It never rates below honeypotFactor. Proceeds count only on a run a context binds, in nonnegative bigint units. honeypot.ts and index.ts are unchanged. New tests in honeypot-summary.synthetic.test.ts | frontier review: pending |
