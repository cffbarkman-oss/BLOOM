# A23c — Zero-funds localnet harness

Date: 2026-12-05

Gate: G7 (infrastructure)

Disposition: pass — cached Agave ran the synthetic localnet lifecycle and the A12b controller corpus.

| Previous result | A23c handling |
| --- | --- |
| A23 skipped after verify and a fail-closed STOP. Exact runner diagnostics unavailable. | S83 landed before this run. Registers use the prospective commit convention. |
| Agave 4.1.2 startup failure suspected from A12b. | Selection probes the override, cache and PATH. Startup failures collect reasons. Cached 2.3.13 ran the corpus. |

## Steps and files

- `packages/frontier-localnet/` contains the test-profile launcher, memory-only A01 signers, genesis SPL account helpers, guarded RPC, airdrop, confirmation, reset and process-group cleanup. The probe checks the local genesis file independently. Both program-loader flags are confined to the controller build output.
- `packages/frontier-liquidity/test/controller.localnet.mjs` uses that session for A12b. The original host sequences, simulated denials, sealed admission and four prefix checks still run. The controller fixture funded its own payouts.
- The A12b shell entry and companion README retain the separate invocation. The root workspace, lockfile, TypeScript graph and generated registers include the new package. The toolchain matrix, invocation and rent estimate are in [LOCALNET.md](../frontier/LOCALNET.md).
- Offline coverage uses a fake launch probe. It checks fallback, diagnostics, public-genesis refusals and program-path confinement. No existing test expectation changed.

Assumptions-invoked: ASSUME-Q01-CANDIDATE-A-PROTECTION

A12b uses that registered Q01 candidate only in the test profile. The harness selects no owner policy. Host property seeds were 7, 42, 20261203, 314159 and 2147483647. Validator keys and genesis values are ephemeral. All loopback observations carry synthetic/test/localnet provenance. The host properties are offline synthetic data. Independent G7b review belongs to Sol. G7/G8 qualification remains open.

## Verification

| Suite | Before | After |
| --- | --- | --- |
| Workspace tests | 3,868 registered, 3,733 passed, 135 TODO, 0 failed | 3,871 registered, 3,736 passed, 135 TODO, 0 failed |
| System tests | 76 passed | 76 passed |
| Offline E2E | 19 steps | 19 steps |
| Localnet | Separate A12b corpus | Airdrop and reset plus A12b, 10,000 synthetic sequences and 240,000 prefixes |

The Agave 2.3.13 binary SHA-256 was `d1825e82b9bb65752f6adfe03881077686eaf7b9e153a4530a1496eece744df4`. Controller genesis `G1bBxKuWo2LSM97mhfeXH7L4kNMP6wF3eTfeRdcRji4X` loaded the repo-built ELF with SHA-256 `167d25210bcfa3b6cba387c3b1906b6b544cc0e7c86a8833eb773f605b8622e4`. The fixture claimed 10 units and retained 5 in reserve. Devnet transaction evidence is unavailable. The runner has no funded signer.

The first workspace check picked up an ignored compiled reconciliation suite from a different tree (nine failures). Its source map names a TypeScript file absent from this checkout. The old execution build was preserved outside the repository and regenerated from current sources. The standalone A12b invocation also passed. With the 4.1.2 executable first, the self-test fell back to cached 2.3.13 and passed.

The status gate detected the new assumption row after its first render. STATUS was regenerated from the final assumption register. The environment inventory now documents both localnet variables. The mutation selftest passed in isolation (108 mutations) after overlapping diagnostic runs were separated.

Final verification exited 0 on Node 22.23.5. Clean install, build, typecheck, workspace tests, system tests, offline E2E and all 64 aggregate gates passed. The opt-in localnet command and standalone A12b run also exited 0. The runner owns post-commit verification.
