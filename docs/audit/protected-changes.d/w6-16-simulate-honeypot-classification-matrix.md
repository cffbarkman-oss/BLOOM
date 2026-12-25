# Protected source changes: w6-16-simulate-honeypot-classification-matrix

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/simulate/ | 5998e9be082d6150c47c528e77ababb5f2fa87c6044ce83b6958b9a6cf38abd8 | self | w6-16-simulate-honeypot-classification-matrix (Wave 6 C3, M2). New src/honeypot-summary.ts adds summarizeHoneypotAssessment over classifySimulation and honeypotFactor. Classes: clean, high-tax, zero-output, revert, indeterminate. It never rates below honeypotFactor. Proceeds count only on a run a context binds, in nonnegative bigint units. honeypot.ts and index.ts are unchanged. New tests in honeypot-summary.synthetic.test.ts | frontier review: pending |
