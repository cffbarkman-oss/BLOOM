# Protected source changes: w25-07-frontier-compliance-publication-tests

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-compliance/ | 125b7b1800cf86c6bbfe6a244f17183139caf9a5623888c55fd171c3906022e3 | self | w25-07 publication hooks (24 Dec 2026): visible refuses an audience or channel made only of zero-width, control or other unseen characters, which trim() let through; a name that is not text still throws TypeError; adds test/publication-hooks.synthetic.test.ts; no existing test changed | frontier review: pending |
