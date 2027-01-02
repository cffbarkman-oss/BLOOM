# Protected source changes: b69-l2-01-migration-view-venue-fee-and-inventory

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | bfa1b7a9b7fc7d29513023ce830e10a5d5e1e81aff35082c6643552f44f20658 | self | Migration readiness requires positive pool inventory. A current reading can report both venue fee amounts. Missing or invalid amounts leave the fee unknown. Only CPMM names the pool as surplus destination. The plan stays unchanged and Bark charges 0 bps. No signing or sending. | frontier review: pending |
