# A31 · LaunchLab observed account privileges

Date: 2026-12-06

Disposition: pass-with-limitations — replayed all 36 positions in one recorded buy and one recorded sell. The corpus falls below the three-per-direction threshold for steps 2 and 3.
Gate: G7 (binding stays open)
assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS

| Previous limitation | A31 handling |
| --- | --- |
| A09b retained three unnamed trailing positions without observed privileges. | Bound finalized message flags and token-balance program IDs to the existing wire digests. Both trades show read-only position 15 and writable positions 16 and 17. Role and instruction-specific minimum privileges remain unproven. |

## Steps and remaining evidence

1. Replayed both A09b LaunchLab transactions on public devnet using finalized reads and retained a minimal recorded supplement. The offline tabulator distinguishes message indices from cross-transaction address identity, counts distinct transactions and reports missing owner evidence explicitly.
2. Role inference deferred at the corpus threshold.
3. Planner extension deferred at the same threshold. The existing incomplete-account-list and G7 binding denials still apply.
4. Published the position table, sample counterexample, provenance, replay commands and evidence gaps. [F6 observation report](../frontier/F6-LAUNCHLAB-OBSERVED.md)

blocked: corpus (step 2) — need at least two more distinct admitted finalized buys and two more sells, historical ownership and enough pool/user variation and seed evidence to distinguish and check proposed trailing roles.
blocked: corpus (step 3) — require the step 2 sample floor and derivation-checked positions before extending the test-only descriptor. Any unresolved position must retain incomplete-account-list.
blocked: G7 binding requires independent Sol reproduction, verified deployment and effect evidence, human review.
decision-needed: N5 Who will the owner designate to review the Raydium deployment binding?
decision-needed: Q01 Which provider path and configuration does the owner select before activation?

## Verification

The change adds the review script at `scripts/frontier/launchlab-observed.mjs`, the `launchlab-accounts.recorded.json` supplement beside A09b's records, the F6 report and this handoff. The assumption generator and generated assumption, status and handoff registers record A31. The privacy inventory records the tabulator’s process-local maps and the generated review surface lists its read-only RPC and fixture access. No planner, package export or existing test assertion changed.

The evidence is recorded, synthetic=false, profile=devnet, commitment=finalized. Offline analysis runs in the test profile and uses A09b's candidate-path assumption only for decoding. No random or PDA seeds were used. No new signed transaction, funded key, program binary or external layout was needed. These public third-party records supply zero qualification evidence.

| Suite | Before (registered / pass / TODO / fail) | After |
| --- | --- | --- |
| Workspace runtime | 3979 / 3845 / 134 / 0 | 3979 / 3845 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Repeat reads of the finalized locators produced byte-identical supplementary projections. A separate read of the compiled JSON messages confirmed every signer and writable flag from the message headers and resolved account lists, and confirmed the equality labels across all 36 positions. The first aggregate check requested the new protected digest for the recorded fixture. The protected-change register records that digest with `self` and pending frontier review.

Final clean verification exited 0 on Node 22.23.5. Install, build, typecheck, workspace and system suites, 19 offline end-to-end steps and all 65 aggregate gates passed. The runner owns the commit and post-commit verification.
