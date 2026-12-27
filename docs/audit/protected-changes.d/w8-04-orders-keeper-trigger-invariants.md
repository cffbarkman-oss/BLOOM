# Protected source changes: w8-04-orders-keeper-trigger-invariants

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/orders/src/orders.ts#evaluateTrailing | c6fdfecc033a81574f7e3354fa9d6bf6c3833e66c4e53ccd52ce68d925126734 | self | AUD-046: Multiply by remaining basis points before division. A 3400 bps drop from 100 now fires at 66. | frontier review: pending |
