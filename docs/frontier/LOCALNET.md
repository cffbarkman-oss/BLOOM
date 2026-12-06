# Local validator fixtures

From the repository root, run `npm ci && npm run build`, then opt in explicitly.

```sh
BARK_LOCALNET=1 npm run test:localnet
bash programs/bark-liquidity-controller/test.localnet.sh /absolute/path/to/solana-test-validator
```

The first command checks a free local airdrop, confirmation, account read and fresh genesis after reset, then runs the A12b host properties and controller corpus. The second runs A12b alone. A12b needs a C compiler, Solana CLI and platform-tools v1.57 LLVM. Set `SBF_LLVM_BIN` if LLVM lives outside the default cache.

| Validator | Runner behavior |
| --- | --- |
| Agave 4.x | The 4.1.2 build needs io_uring. Sandbox restrictions can prevent startup. |
| Agave 2.3.x | Cached 2.3.13 starts on loopback in this runner. |

Set `BARK_VALIDATOR_BIN` to an absolute executable path to probe it first. Next come versioned executables under `$HOME/.cache/bark-agave/<version>/solana-release/bin`, followed by PATH. Probes have a 30-second readiness deadline. Exhaustion produces a typed startup error. A genesis mismatch fails the run.

The harness starts a validator on loopback with a private temporary ledger. RPC identity must match the hash of that ledger's genesis file. A12b links its controller from repository C sources into a fresh program build directory. SPL comes bundled with the validator. Application signer handles stay in memory. Agave infrastructure identities can reside in the private temporary ledger. After abrupt termination, isolate the ledger from diagnostics and remove the abandoned session directory once its validator process group has exited. Teardown kills the process group and removes the ledger and build output. JSON receipts carry the test profile, synthetic label, localnet cluster, genesis and validator build identity. A12b supplies its own fee inventory and proves mechanics only. Independent G7 and external G8 review remain open.

| Later need | Devnet resource or evidence |
| --- | --- |
| A08b binding confirmation | Read-only RPC and independent deployment/IDL binding review. No SOL required. |
| R1 devnet buy | Faucet SOL for the buy and transaction fees, plus separate authorization. |
| F6 devnet sends | Faucet SOL for account rent and transaction fees, plus separate authorization. |
| A12b devnet deployment | **Estimate** from the 7,144-byte local ELF. With 45 bytes of loader metadata, local `solana rent 7189 --lamports` returned 50,926,320 lamports. The 36-byte program account adds 1,141,440 lamports, totaling 52,067,760 lamports for those accounts. Buffer rent, deployment fees and extra allocation are separate. |

The rent inputs were queried with `--url` set to the running loopback validator. Devnet deployment, buys and sends have no evidence from this run.
