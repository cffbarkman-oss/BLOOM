# Protected source changes: w26-08-compliance-review-terms

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-compliance/ | b0d26001f76da8db865058ba1494d3107ded8700f92d4c874d4e5a7558d2f2d8 | self | w26-08 acceptance matrix (26 Dec 2026): test only; adds test/review-terms-matrix.synthetic.test.ts with one case per refusal clause of checkSyntheticAcceptance, exact time boundaries, subject isolation in SyntheticTermsReview and retentionReview, and the profile fence of each entry point; no source change and no existing test changed | frontier review: pending |
| whole:packages/frontier-compliance/ | fa0f6c23bee4f0fdc67d1bc4b1aa9237d13463adc7432bf7b33638ffbf11ee03 | self | w26-08 follow-up (27 Dec 2026): the fence case in test/review-terms-matrix.synthetic.test.ts names both child settings at the spawn, as the frontier source policy requires; test only | frontier review: pending |
