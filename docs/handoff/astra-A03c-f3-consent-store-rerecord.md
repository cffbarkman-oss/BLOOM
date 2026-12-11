# A03c · Consent store verification and conflict provenance

Date: 2026-12-05

Gate: G3

Disposition: pass — the three A03b review corrections are present and the F13-ASTRA-008 recovery regression passes in the test profile.

| Previous result | Treatment |
| --- | --- |
| A03b stopped at the pre-commit status check. Its store implementation landed in dbc3281. | S83 (5119877) supports pending runner commits. S85 (2692bae) already mapped the old b21318d approval to the frontier-fees digest introduced by dbc3281. The historical tuple is now explicitly marked superseded. The new package change has its own self row. A03b retains its process STOP. |

## Conflict provenance

F13-ASTRA-008 is fixed in `packages/frontier-fees/src/store.ts`. Each new conflict carries its own synthetic and test-profile fields. The history view returns profile `unknown` for a legacy conflict and leaves its synthetic flag absent. The store verifies the original checkpoint anchor before reading the journal and preserves the stored envelope when checkpointing again.

The regression in `packages/frontier-fees/test/store.synthetic.test.ts` uses an anchor captured from the pre-change writer. It recovers both event formats, checks the detached envelopes and rejects the new anchor for the old snapshot. Repeating the disputed terminal leaves the old anchor intact. The restored conflict still closes the operation and fences shared funds.

## G3 recheck

| A03b review item | Evidence in the current tree |
| --- | --- |
| Transfer schedule binding | In terms.ts, matchTerms reprices the supported transfer and checks the waterfall, costs, minimum receipt and gross debit vector. In quote.ts, reconstructReview binds the disclosure, terms and scope under one digest. verifyStoredReview recomputes it on grant load. |
| Conflict evidence | In store.ts, reconcile retains the original terminal and a detached copy of each distinct conflicting terminal. The operation projection closes and commitReservation checks disputed resources across operations. The receipt-conflict and recovery tests exercise these fences. |
| Trusted time | At reservation and exposure the store requires a trusted safe-integer time at least as high as its previous observation. It records that time before checking expiry. Checkpoints bind highTime to the retained anchor. The Table D test rejects a rollback even after an expired reservation attempt. |

Sol's earlier static review applies to A03b. The wave-4 independent review of the store contract and this fix remains due at G3. Q03 fee policy and Q08 database and isolation decisions remain with Charlie. The in-memory contract and SQL template provide no operational database qualification. The package root and internal guard still require an owner decision outside the test profile.

Assumptions-invoked: ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q08-ACID-STORE

All store and fee evidence is synthetic, profile=test. Fixture-funded balances exercise mechanics only. Devnet transaction evidence is unavailable. This run supplies no provider, G7 or G8 qualification.

## Verification

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| F3 | 10 / 10 / 0 / 0 | 11 / 11 / 0 / 0 |
| Workspace | 3,883 / 3,748 / 135 / 0 | 3,884 / 3,749 / 135 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

The F3 baseline was measured at d8d99bf. Workspace and system baselines come from its A02c handoff. The waterfall property seeds are 0, 1, 42, 20261203 and 2147483647. The recovery regression is deterministic. The first workspace run caught the changed fees declaration in the composition test. In `packages/frontier-e2e/test/flow.synthetic.test.ts`, the fees/store declaration SHA-256 assertion changed from `225f9056df246f6d88c000022e0fe6aef8723dc9e168414cc9d4ab5f0432445d` to `e496b8b94903d545fa0251710e3a41ab1f6675d9bdad1337a8b5d58d9de672f7` because the emitted conflict, history and checkpoint types changed. The test still requires an exact digest match for every seam. The separate synthetic F3 kit checked 53 cases, with 36 passes and 17 vector-needed outcomes.

The original F13 static schema check passed. Offline import checks for both localnet and devnet profiles raised OwnerDecisionPending at the package root and the store module. The runner owns the commit and post-commit check. Supporting records include the F13 findings catalog, protected changes, frontier assumption generator and register, generated counts, handoff index and frontier status.

On Node 22.23.5, the clean install, build, typecheck, workspace suite, system suite and 19/19 offline E2E steps passed. The focused run used `node --test packages/frontier-fees/dist/test/*.test.js`. The separate kit used `node scripts/frontier-fees-kit.synthetic.mjs`.

The full pre-commit verification exited 0, including all 64 aggregate gates.
