# Protected source changes: p5-m2-c4-launch-claim-readiness-view

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | c161da41c4d1b5593334e3183f992e488314bc51800ad7089809ef474676dc15 | self | ClaimLedger numbers each successful claim and records its payment. Only finalized evidence of the exact amount at the canonical destination counts, on devnet or localnet. A read-only view shows a claim as ready, paid, not yet claimable or unknown. No balance, claim result, fee or rate changes. The Bark fee stays 0 bps. Nothing signs or sends. | frontier review: pending |
