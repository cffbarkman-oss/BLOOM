# Protected source changes: simulate-02-sell-sim-qualification

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/simulate/ | e267787386cb7cd095e06deb064085932e155e6b7a6736605f7a2767c1280b61 | self | simulate-02 test-only qualification matrix (proposal simulate-02-sell-simulation-qualification, report res-safety-data-coverage): sell-qualification.test.ts pins verdict, honeypot field, severity and reason for 33 synthetic simulateTransaction replies in six outcome classes (success, program error, insufficient funds, transfer-hook or freeze refusal, RPC failure, timeout) and asserts that no outcome reads as safe or sellable, with or without a context, and that probe and transport failures stay unknown with no rating; the direct token-program InsufficientFunds attribution is pinned as characterization, not qualification (still open in docs/simulation.md); no classifier source change | frontier review: pending |
