# A43 · Fee consent binding and concurrent recovery

Date: 2026-12-07
Gate: G3
Disposition: pass-with-limitations — Synthetic refusal and file-journal contracts pass. G3 is pending external reviewer and operational qualification.
Commit: self
Assumptions-invoked: DECISION-Q03-EARNED-CLAIMS, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-Q05-COUNSEL, DECISION-Q08-FRONTIER-PACKAGES

The first binding regression found no cluster in the stored review. The first recovery regression found no F3 command-replay adapter in A36. There was no prior A43 STOP or skip.

The package README enumerates the consent fields. A populated transfer commits unchanged, and 185 independent single-field mutations refuse consumption. Of these, 41 input changes also produce valid alternate reviews. Each refused the original request and left an empty journal. The sheet bytes and expected review digest were derived separately from the transfer fixture using sorted-key JSON and an independent type-tag encoder. The independently derived pre-binding checkpoint restores a live hold with its original anchor. Both historical pricing generations require fresh consent. Existing test expectations were preserved.

A36 now runs the same store contract as the in-memory implementation across two child processes synchronized after reading the same head. One of 100 command keys consumes the contested grant. One of two operations obtains the shared 60/40 hold. A partial write followed by SIGKILL commits once on retry. A published write followed by SIGKILL replays the original command key. A refused clock observation survives reopening and fences a rollback. A nonempty checkpoint plus a nonempty command tail reproduces the full replay anchor, holds, events and high-water time. A second restart at an active hold replays a failed terminal, releases both holds and charges exactly 10 gas units once. Truncating the published tail refuses recovery.

Evidence is synthetic, profile test. The fixture supplies every balance. G3, provider, G7 and G8 qualification receive zero transactions from these runs. Localnet, devnet and unsupported mainnet profile import probes raise OwnerDecisionPending offline. The F3 cases are deterministic except for OS writer order. The A36 default seed is 20261205 and the long seed is 20261206.

blocked: R3-G3-001 independent qualification needs approved V2 schemas, an independent canonical-byte and refusal comparison, and F6/F9 native and authority evidence.
blocked: R3-G3-002 operational qualification needs database and isolation selection plus independently reproduced multi-writer, fault, exact-integer and recovery evidence on that driver. Q08 selected package placement only.
blocked: Fee policy needs an approved fee sheet and destinations. The 0.68% gross rate remains provisional.
blocked: G3 pending external reviewer. Obtain Sol review after rebase, two independent reviewers including a different model family, and named qualified human review of the money, authority and recovery boundaries. Sol and Astra together count as at most one reviewer.

## Files and verification

The fee implementation changes are in src/binding.ts, src/quote.ts and src/store.ts under packages/frontier-fees. Its README and test/refusal.synthetic.ts document and exercise the binding. The three A36 store modules under scripts/frontier contain the file adapter, worker and process tests. The F3 qualification manifest and Astra resolutions list the outstanding evidence. The protected-change, privacy and generated registers track the affected files.

| Suite | Before | After |
| --- | ---: | ---: |
| Workspace registered / passed / TODO / failed | 4250 / 4111 / 139 / 0 | 4255 / 4116 / 139 / 0 |
| System | 82 | 82 |
| Offline end-to-end | 19 steps | 19 steps |

The full check exited 0 on Node 22.23.5, including all 73 aggregate gates. The long A36 run passed all four process tests. Its seeded workload completed 20,000 logical operations with 16 writers.

## Gates to register after rebase

Register the bound-review refusal matrix, two-process store contract, crash retry, clock continuity and snapshot-plus-tail checks for G3. All run under npm test. The long A36 command is BARK_LONG_DURABILITY=1 node --test scripts/frontier/store-durability.synthetic.test.mjs. The runner owns post-commit verification.
