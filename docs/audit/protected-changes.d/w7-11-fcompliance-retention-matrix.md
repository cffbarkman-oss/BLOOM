# Protected source changes: w7-11-fcompliance-retention-matrix

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-compliance/ | a86bc9db9be7e7fbbe50103e8d7684a43214f85a5aac38ce913a82aec5a8e751 | self | w7-11 summary (queue item w7-11-fcompliance-retention-matrix, 21 Dec 2026): adds src/retention-matrix.ts with summarizeComplianceRetentionMatrix, a pure synthetic summary over checkSyntheticAcceptance, retentionReview and publicationHooks; probes reach no domain service; it refuses outside the test profile and while F14 is enabled; adds test/retention-matrix.synthetic.test.ts; no existing file changed | frontier review: pending |
