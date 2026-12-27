# Protected source changes: w20-02-solana-base58-fixed32

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/txbuilder/ | 5b038ccaec41adf318ab26d4a42f1f6ab474a7fe03afa72e3dc5718c83728931 | self | w20-02: update the txbuilder control so it decodes 45 characters directly, which still takes the BigInt path, and still proves pubkeyBytes refuses inputs over 44 characters before decoding | frontier review: pending |
