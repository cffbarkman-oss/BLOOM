# Frontier runtime dependencies

| Workspace | Dependency | Locked version | Licence and purpose |
| --- | --- | --- | --- |
| frontier-gates | @bark/frontier | 0.1.0 | MIT, recon question types |
| frontier-gates | @bark/solana | 0.1.0 | MIT, base58 identity encoding and validation |
| frontier-ledger | @bark/frontier-gates | 0.1.0 | MIT, owner decision and synthetic assumption guards |
| frontier-ledger | @bark/ledger | 0.1.0 | MIT, accounting interfaces and offline property harness |

The devnet path adapter invokes the operator-installed Solana CLI and solana-keygen. A01 used CLI 4.1.2. The package adds no third-party npm runtime dependencies.
