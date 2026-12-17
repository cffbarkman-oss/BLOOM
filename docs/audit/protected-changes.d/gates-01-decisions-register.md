# Protected source changes: gates-01-decisions-register

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-gates/ | a1bce6d4ceebbd0f48bb741df2a1409009ed9f2d8baaaf52b03743cc53dff5d7 | self | gates-01-decisions-register CLAUDE-wallet-authority-013, CLAUDE-gates-docs-005 and CLAUDE-money-curve-012 (same-model review plus owner sign-off, not an outside audit): requireAssumption keeps resolving while the decision register row has fenceRelease false, answered or unanswered (owner pick D2 of 8 Dec 2026); a missing or other fenceRelease value, or the old date field, refuses. The guards test now pins that an unset profile refuses the F1 engine and the F3 fee waterfall, and that a recorded answer opens no requireDecision fence. | frontier review: pending |
