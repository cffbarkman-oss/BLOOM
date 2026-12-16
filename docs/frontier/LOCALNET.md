# Local validator fixtures

From the repository root, run `npm ci && npm run build`, then opt in explicitly.

```sh
BARK_FRONTIER_PROFILE=test BARK_LOCALNET=1 npm run test:localnet
bash programs/bark-liquidity-controller/test.localnet.sh /absolute/path/to/solana-test-validator
```

`BARK_FRONTIER_PROFILE=test` must be explicit. An unset profile is a denying state in an ordinary process (only the offline `node:test` worker stands in for `test`), so the plain `node` scripts in this lane refuse without it.

The first command checks a free local airdrop, confirmation, account read and fresh genesis after reset, then runs the A12b host properties and controller corpus. The second runs A12b alone. A12b needs a C compiler and platform-tools v1.57 LLVM. It no longer calls the Solana CLI: the controller test computes rent from the default rent formula and checks it against the lamports read through the session. Set `SBF_LLVM_BIN` if LLVM lives outside the default cache.

| Validator | Runner behavior |
| --- | --- |
| Agave 4.x | The 4.1.2 build needs io_uring. Sandbox restrictions can prevent startup. |
| Agave 2.3.x | Cached 2.3.13 starts in this runner. On its own it serves JSON-RPC, PubSub and the faucet on `0.0.0.0` whatever `--bind-address` says, so the harness confines it (see below). |

When `BARK_VALIDATOR_BIN` is set, it is the only candidate (a path, or a bare name looked up on PATH). If it is missing, cannot run or fails to start, the run stops with that reason; it never falls back to a cached or PATH validator. When it is unset, the harness probes versioned executables under `$HOME/.cache/bark-agave/<version>/solana-release/bin` (newest version first), followed by PATH. Probes have a 30-second readiness deadline. Exhaustion produces a typed startup error. A genesis mismatch fails the run.

The harness starts a validator with a private temporary ledger inside its own user and network namespace (`unshare --user --map-root-user --net`). Loopback is the only interface there, and the in-namespace relay refuses to start the validator if it sees any other. `solana-test-validator` has no RPC bind option, so this, not `--bind-address`, is what keeps JSON-RPC, PubSub (`port + 1`) and the faucet (`port + 4`) off the host's interfaces. JSON-RPC alone leaves the namespace, over a Unix socket in the session directory (mode 0700), and the harness serves it on `127.0.0.1:<port>`. PubSub and the faucet are unreachable from the host. Airdrops use the `requestAirdrop` RPC method. The host needs unprivileged user namespaces, `unshare` and `ip`. Without them the probe fails with a typed startup error and nothing is started on the host network. RPC identity must match the hash of that ledger's genesis file. A12b links its controller from repository C sources into a fresh program build directory. SPL comes bundled with the validator. Application signer handles stay in memory. Agave infrastructure identities can reside in the private temporary ledger. Teardown kills the process group and removes the ledger and build output.

Stopping a run: Ctrl-C (SIGINT, exit 130), SIGTERM (exit 143) and SIGHUP (exit 129, a closed terminal or a dropped SSH session) all stop the session the same way, ending any running fixture build or validator and removing the session folder. Any other exit of the process (`process.exit`, an uncaught error) skips that teardown, so an exit hook kills the running build's or validator's process group; after SIGKILL the relay's stdin watchdog still ends the validator. In both cases the session folder stays behind, with the ledger and the Agave identity key files in it. Because SIGHUP now stops the session, a run started with `nohup … &` still stops at logout: use tmux or screen for unattended runs.

Leftover folders: `start()` first looks for `bark-localnet-*` folders in the temporary directory whose `rpc.sock` refuses connections, meaning no validator serves them any more, and lists them on stderr. Isolate each ledger from diagnostics and remove the folder once its process group has exited. A folder still in its fixture build, or one of another user, is not reported. The report never fails `start()`. JSON receipts carry the test profile, synthetic label, localnet cluster, genesis and validator build identity. A12b supplies its own fee inventory and proves mechanics only. Independent G7 and external G8 review remain open.

| Later need | Devnet resource or evidence |
| --- | --- |
| A08b binding confirmation | Read-only RPC and independent deployment/IDL binding review. No SOL required. |
| R1 devnet buy | Faucet SOL for the buy and transaction fees, plus separate authorization. |
| F6 devnet sends | Faucet SOL for account rent and transaction fees, plus separate authorization. |
| A12b devnet deployment | **Estimate** from the 7,144-byte local ELF. With 45 bytes of loader metadata, local `solana rent 7189 --lamports` returned 50,926,320 lamports. The 36-byte program account adds 1,141,440 lamports, totaling 52,067,760 lamports for those accounts. Buffer rent, deployment fees and extra allocation are separate. |

The rent inputs were queried with `--url` set to the running local validator's RPC port. That run predates the namespace confinement above, when the port was also open on other interfaces. Devnet deployment, buys and sends have no evidence from this run.
