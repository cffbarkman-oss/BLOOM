# Protected source changes: wallet-descriptor-shape

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/wallet/src/standard.ts#validateWallet | 41da2a1c51811eacaeacaa32da9ed451bc117ab0b616cf58d7e837bcfef3a18e | self | validateWallet now gives a typed error for a malformed name, feature list, account list, account entry or chain list; well-formed wallets keep their exact errors | frontier review: pending |
| whole:packages/wallet/ | 67cafe7e1dee97a7943ae05be0e69355e3cfa11ad26c5eff1a088204af03ec29 | self | wallet-descriptor-shape reads extension data only through checked lists, so one malformed or throwing descriptor cannot hide or outrank another wallet; seven wallet todos become three tests and four retirements, with four new tests | frontier review: pending |
