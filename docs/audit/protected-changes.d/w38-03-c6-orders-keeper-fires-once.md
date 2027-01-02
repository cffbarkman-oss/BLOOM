# Protected source changes: w38-03-c6-orders-keeper-fires-once

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/orders/src/keeper.ts#tick | b5527d54dbafa44068858f3cbf685be2fede798c36dc81b6530881061294e99a | self | Refuse repeated fires and expiries before evaluating open orders | frontier review: pending |
| whole:packages/orders/src/keeper.ts | 36e961f825716a4ec27ad370e910c129f50d42913b1c728bf2317ff2c6e8f21a | self | Carry the first terminal outcome and mint per order id | frontier review: pending |
| packages/orders/src/keeper.ts#tick | 009442793b2c4b827e8bc3f0b181b40bf1989320ec697b7efd7ed672a0cd6183 | self | Bind keeper decisions to the identity used for duplicate checks | frontier review: pending |
| whole:packages/orders/src/keeper.ts | f791439640e9d6071ad1328752cc5adf2e853b58d6a86402e326766098237b3f | self | Preserve readable marks and terminal fields in detached snapshots | frontier review: pending |
| packages/orders/src/keeper.ts#tick | c4aa6837fb16e435fd9f6e2917901e4efa420f450417800c32bad83aac3c6468 | self | Preserve own terminal ids and isolate historical mark failures | frontier review: pending |
| whole:packages/orders/src/keeper.ts | 83c31db3a214cfc098b870abaa803bdd549f83876375668a28d8fddc6599b4db | self | Keep original getter receivers and detach malformed state fields | frontier review: pending |
| packages/orders/src/keeper.ts#tick | bc5816985f9ddbe872656c104c89578a154c909d0d7d43239f77e4225db67ed6 | self | Decide and report from the same captured order and market | frontier review: pending |
| whole:packages/orders/src/keeper.ts | b1ebed59591871bfe15f4d78bf630f7aab6be9744551deda7b6895003f803aed | self | Share one keeper snapshot and preserve refusals across empty ticks | frontier review: pending |
| packages/orders/src/keeper.ts#tick | 17b3ff54b9b420cbe8120551e9fce3b82b137416ddadaa53137b53b5adb16bec | self | Keep unreadable marks across ticks and restore reporting order | frontier review: pending |
| whole:packages/orders/src/keeper.ts | b6dec6db37cfb352a61bf94c76212f7686bcf5751b92f62b02e6a298327df1e2 | self | Reject masked history and capture shared orders once per batch | frontier review: pending |
| packages/orders/src/keeper.ts#tick | 6935c2f6bd0499878cefc9df62405a0ee6d5576460dfc92d00ceeba836c76f9c | self | Keep malformed callable entries out of order sorting fields | frontier review: pending |
| whole:packages/orders/src/keeper.ts | 445372b5c9cc0978f522f83fb5cdfc8ef6f72d58251941ed5a3fee19e7914ae5 | self | Check history lookups and share nested snapshots across keeper decisions | frontier review: pending |
| packages/orders/src/keeper.ts#tick | dac6b921bcdb3bc16b551dafc91a5872dc891709b3c2127837817fa8dafa132b | self | Document that a batch which is not a real array throws | frontier review: pending |
| whole:packages/orders/src/keeper.ts | b17f98078d63d0afa13891d73c4ffc10d700e65474ac6eca7b135835688dbdfe | self | Refuse unprovable history and batch shapes, and read caller fields once | frontier review: pending |
