# Protected source changes: p1-m5-c6-hl-testnet-orders

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-gates/ | 12939ed24676e9826d8c76cadbf991f8f4db5de2c27b54bdcf373b5caefc0be1 | self | Gate unsigned Hyperliquid perpetual limit intents on explicit testnet approval. Reject mainnet, real funds, extra instructions and inexact decimals. Bark fee stays at 0 bps. Offline tests cover refusals and Solana cluster isolation. No signing or submission. | frontier review: pending |
