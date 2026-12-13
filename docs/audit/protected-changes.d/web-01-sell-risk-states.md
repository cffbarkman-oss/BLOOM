# Protected source changes: web-01-sell-risk-states

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | e88e75f8bd783206e1ee08c11ac597dece316890f842dcac9aa357cb3fad1dd7 | self | Review fix rev12d-w-005, rev12d-w-006 (state split), rev12d-w-012 (type): sell-risk screen tests every branch; no result reads as not simulated, an unknown verdict as could not be simulated with the classifier reasons, an inconsistent result as unknown; prop type taken from @bark/simulate VerdictDetail; sentences pinned to honeypotFactor by test (runtime import would bundle node:crypto) | frontier review: pending |
