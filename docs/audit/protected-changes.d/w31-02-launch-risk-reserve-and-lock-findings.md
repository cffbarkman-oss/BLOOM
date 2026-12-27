# Protected source changes: w31-02-launch-risk-reserve-and-lock-findings

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | 5a7532ddc68bf7e0eedaf66f283e4ef40e7886cfea21c7467eddc0c6e62bee6a | self | w31-02: assessLaunchRisk adds two medium findings with exact shares, reserve-released-by-second-round (rounds one and two release over 5000 bps of the reserve) and partial-liquidity-lock (a lock above 0 and below 10000 bps); worstFinding reads every finding instead of trusting the first; the existing findings keep their ids, severities, text and order; there is still no score; synthetic tests; no fee amount, rate or split changes and the Bark fee stays 0 bps | frontier review: pending |
