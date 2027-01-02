# Protected source changes: b68-l2-03-claim-readiness-launch-proof

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | a5f1912e8d10c707a079828cd51d2ddbc1e86b79cf51a6ac50b05d6cbe3353ea | self | ClaimLedger can be bound to one network, launch and mint. It then counts each finalized accrual event once. It also keeps the slot up to which a bucket was read. The claim readiness view takes the recorded launch. It says ready only for accruals counted that way. Surplus and leftovers wait for a recorded migration. Unknown claims name their cause. The plain ledger, its claims, balances, fees, rates and splits stay as they were. The Bark fee stays 0 bps. Nothing signs or sends. | frontier review: pending |
| whole:packages/launch/ | 0b840c155a1080179fad749cd6809bf15c1012cd63f8daae6340c421bd9f817e | self | An empty surplus or leftover bucket now counts as read only from the recorded migration on. Until then the claim is unknown, not zero. While that migration has no slot, it is unknown too. No balance, fee, rate or split changes. | frontier review: pending |
