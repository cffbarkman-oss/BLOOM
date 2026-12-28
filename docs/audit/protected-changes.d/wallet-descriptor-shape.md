# Protected source changes: wallet-descriptor-shape

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/wallet/src/standard.ts#validateWallet | 41da2a1c51811eacaeacaa32da9ed451bc117ab0b616cf58d7e837bcfef3a18e | self | validateWallet now gives a typed error for a malformed name, feature list, account list, account entry or chain list; well-formed wallets keep their exact errors | frontier review: pending |
| whole:packages/wallet/ | 67cafe7e1dee97a7943ae05be0e69355e3cfa11ad26c5eff1a088204af03ec29 | self | wallet-descriptor-shape reads extension data only through checked lists, so one malformed or throwing descriptor cannot hide or outrank another wallet; seven wallet todos become three tests and four retirements, with four new tests | frontier review: pending |
| packages/wallet/src/standard.ts#validateWallet | 0b8fcde805f92b696392475be861edd306799401e1ec2b00a8a29db4dcf4a409 | self | review fix: validateWallet reads each address once and counts only entries held by the account list itself, so no hole stays hidden | frontier review: pending |
| whole:packages/wallet/ | e5de9c687e30988e080d7644e97199c21dfbf50a7bdb17576505ad1038bdd6fc | self | review fix: the ranking uses the same single reading of each wallet field as the check, and lists count only own entries | frontier review: pending |
| whole:packages/wallet/ | c8f0b8f76ab80a6840a779f308c3edd916500caa0c358f6cab8884e617e14429 | self | review fix: the own entries of a list are mapped from its keys without an accumulator | frontier review: pending |
| packages/wallet/src/standard.ts#validateWallet | b43fae4048c8b13ed26bb30c1feff0c14750a8f862e0acb4673b6eab801d6a68 | self | review fix: validateWallet goes through positions in ascending order and reports a throwing account entry, address or chain list with its typed code | frontier review: pending |
| whole:packages/wallet/ | 39b578ca7b6a9a61cb0a46ff3cbbf6f2edde329b33938a3aa1301944d0db77d4 | self | review fix: each list entry is read only while the list still holds it, in ascending order, and one unreadable account no longer drops its siblings | frontier review: pending |
