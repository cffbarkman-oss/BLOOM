# Protected source changes: p1-m7-c5-market-sell-ticket

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | 3b8a02c7693e5b6524abe4a426d3901ec846279c6096eb1a64d3d6417b37388c | self | Add a devnet sell ticket and offline tests. A fresh quote binds both mints and the exact amount. Preparation checks preview identity, expiry and available balance. Bark fees must be zero. Nothing signs or sends. | frontier review: pending |
| whole:packages/launch/ | 99b54bf19d597f115d36386cc393a23ae4cccb55bc9758ed676ed9be91a51fb0 | self | Decode mint bytes and test wrapped SOL. Compare the validated bigint directly with the available balance. | frontier review: pending |
