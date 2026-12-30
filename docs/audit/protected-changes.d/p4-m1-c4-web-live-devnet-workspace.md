# Protected source changes: p4-m1-c4-web-live-devnet-workspace

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | 956a9549cc677a190e50a779f59b23ff80b3b6f86cd20b216a9e1ad40abe7b95 | self | Add the live devnet mode: live market reads, balances and a checked, wallet-signed trade | frontier review: pending |
| whole:apps/web/ | a7041c7a313e9624f10ea51a2c68abb219b160d00d300de750f5a4665ae9c711 | self | Keep a late trade outcome away from a balance feed that the host has replaced | frontier review: pending |
| whole:apps/web/ | a32d3733cd631a9e301f1f859549e55eab7d4910baae6e8936351440744ec2bd | self | Count the wrapped SOL account and the sale proceeds in the test run, so that they cannot hide a debit | frontier review: pending |
| whole:apps/web/ | 9e978d966a1171fd19cc199d1d84a664e30d4ebc496d2c388cef0a6f5485cdc6 | self | Count every wrapped SOL account that the test run could debit, and refuse when a partial reading may hide one | frontier review: pending |
