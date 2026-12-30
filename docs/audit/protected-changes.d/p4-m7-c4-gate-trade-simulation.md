# Protected source changes: p4-m7-c4-gate-trade-simulation

`gateTradeSimulation` sends the unsigned transaction and its account addresses to the injected devnet port.
It checks the genesis hash first, so nothing else reaches a node outside devnet.

The module stores and logs nothing.
Its messages are fixed text, never what the node said.
The privacy inventory has no storage fingerprint for this source.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/simulate/ | 9203705a54ae1519328fd8aef13edc57634e8d0b858bc89e6abf44a09cb9e919 | self | Add the gate that simulates marketplace and Jupiter trades, with tests and index export. It only reads, needs a full match with the review and never signs. Existing simulate code is unchanged. | frontier review: pending |
