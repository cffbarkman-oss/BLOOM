# A35 · F7 reproducible build and authority packet

Date: 2026-12-06

Disposition: pass-with-limitations — the immutable localnet deployment matched both clean builds. Independent packet review, external audit and production authority decisions remain open.
Gate: G7 + G8 (packet only)
Assumptions-invoked: ASSUME-Q01-CANDIDATE-A-PROTECTION

| Previous limitation | A35 result |
| --- | --- |
| A12b required audit of the exact binary, deployment procedure and transitive authority graph. | The packet supplies pinned inputs, a checked ELF, a replayable loopback seal and a role graph for each candidate. Independent and external sign-offs remain outstanding. |

The build verifies the v1.57 Linux compiler and linker digests, including alternate installation paths. Two empty build directories produced byte-identical ELFs with SHA-256 `167d25210bcfa3b6cba387c3b1906b6b544cc0e7c86a8833eb773f605b8622e4`. An alternate tool directory without the pinned binaries was rejected.

The new opt-in deployment rehearsal installs the controller in a disposable local ledger and explicitly finalizes removal of bootstrap authority before any value admission. The shared verifier binds the executable and ProgramData to the loader, PDA, seal and complete ELF payload. Agave 2.3.13 interpreted the genesis authority argument `none` as a present zero address. That attempt failed verification. The explicit local seal yielded an absent authority and matching deployed bytes at finalized slot 1. Both public cluster target arguments failed with ClusterNotAllowed before opening a validator. Both non-test profiles refused entry with OwnerDecisionPending.

The authority graph records the local roles and directed powers, the timelock and multisig paths (including composition), the immutable path and the provider-native alternative. The packet identifies the inputs, flags, hashes, instructions, dependencies, invariants, commands, recovery procedure and remaining evidence. [Audit packet](../frontier/F7-AUDIT-PACKET.md) · [Graph](../frontier/F7-AUTHORITY-GRAPH.localnet.json) · [Finalized rehearsal](../frontier/F7-DEPLOYMENT.localnet.json)

blocked: G7 packet sign-off requires a Sol reviewer independent of the author to reproduce the build and compare the deployment evidence and authority edges.
blocked: External G8 sign-off requires an external auditor to approve the exact binary, toolchain provenance, deployment procedure and transitive authority graph for the proposed deployment.
decision-needed: N4 Which controller authority model does the owner approve for production under Q01?
decision-needed: Q01 Which custody and successor restrictions must hold for the chosen production route?

## Verification and evidence

All runtime evidence is synthetic, profile test, cluster localnet. The captured rehearsal has a fresh program and genesis. It uses no value-bearing controller state. The adjacent custody scenarios issue their own position and fund their fee fixtures. They exercise mechanics only. Devnet transaction evidence requiring SOL is unavailable. The directed verifier tests and build check use no PRNG seeds. The existing host sequence harness uses 7, 42, 20261203, 314159 and 2147483647.

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace | 3980 / 3846 / 134 / 0 | 3981 / 3847 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Files include the controller build script and ELF checksum, frontier-liquidity verifier, synthetic verifier regression and localnet rehearsal, root localnet suite command, F7 packet, graph, deployment record, assumption generator and generated count and handoff registers. Existing test expectations are unchanged. The new regression exercises loader tags, authority presence, link substitution, ownership, account ambiguity and payload drift including trailing bytes.

Register maintenance aligned A34's gate declaration with its runner commit trailer, `G7 (localnet only)`. The A34 handoff still records the outstanding independent G7b re-review.

The opt-in suite passed on Agave 2.3.13, including 10,000 host sequences, 240,000 prefixes and a second fresh finalized deployment matching the ELF pin. The Node 22 workspace and system counts above are runtime results. All 19 end-to-end steps passed.

The full pre-commit command exited 0, including all 65 aggregate gates. The runner owns post-commit verification.
