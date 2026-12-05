# A13b — F8 provider-neutral migration coordinator

Date: 2026-12-05

Disposition: pass-with-limitations — synthetic migration, external observation and crash recovery are implemented. Native F6/F7 evidence, a qualified F10 binding and independent G7 review remain outstanding.

| Round-1 STOP | A13b handling |
| --- | --- |
| A13 at b3ce071 lacked a fee destination and rights contract. | A14 published the [F10 assessment contract](../frontier/F10-DESTINATION-CONTRACT.md). F8 binds the project, both pools, cutover, per-stream rights, authorities, backing and immutable beneficiary instructions in its assessment port. The shipped adapter always denies. Only the test fixture accepts its pinned synthetic contract. |

## Steps and evidence

1. The coordinator reads F4 eligibility facts, requests an F6 plan, checks F7 prefix protection and consults F10 before reservation. Completion requires matched receipts, exact initial credits, deductions, both price witnesses and finalized projection lineage. An offline integration kit supplies eligibility from F4's pending guard and checks F4-classified transfer footprints. F4's native graduation guard still refuses.
2. External keeper observations enter the journal without local consent, reservation or handoff. An observed external occurrence survives worker restart. It cannot settle an unresolved local attempt. Reconciliation checks the local reservation ordinal.
3. C1–C5 inject interruptions before reservation, after reservation, at each synthetic sign/simulation/send intent and before finalized receipt commit. C6–C8 interrupt after prefix closure, around completion and at delivery before consumer acknowledgement. A stale tail is refused. Replaying a closed node or delivering the graduation marker twice preserves one closure and one consumer identity. Worker recovery uses the same authoritative in-memory journal.
4. The F8 completion packet reads the existing projection's finalized track for the original project, mint, curve, pool, program and migration occurrence. A confirmed-only marker, duplicate delivery, wrong pool or later balance cannot substitute for initial credit and matched lineage.
5. The availability port denies unknown and paused actions separately from the protection port. Both candidate paths are parameters. Neither native port returns a qualified plan or custody proof.
6. M01–M05 exercise terminal fill, cap, exact per-asset partition, fixed supply and independent price witnesses. M06–M12 cover worker races, holds, costs, custody, missing evidence, residual steps and a synthetic reverted group. M13–M19 cover initial credit, pause, replay, external actors, binding, leg attribution and native refusal. M10 also checks all 4,096 combinations of twelve completion evidence groups. M03 runs 10,000 exact-partition cases and their one-unit mutations for each of seeds 20261203, 1, 42, 314159 and 2147483647.

assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-CANDIDATE-A-PROTECTION

All newly exercised evidence is synthetic, profile test. The synthetic adapter supplies its own backing and observations to exercise mechanics only. No actual migration, fee payment, localnet execution or devnet transaction was observed. The runner reports 0 devnet SOL. This suite contributes no G7 or G8 qualification evidence.

blocked: F6/F7 native — the native portions of M01–M07, M09–M19 need pinned, qualified deployments and reconciled create, trade, final-fill, migration, custody, pause and failure traces for each candidate. The interrupted and repeated flows require the same native evidence. M08 uses synthetic fee receipts and caps.

blocked: F10 native destination — qualification requires reviewed fee-only authority, segregated backing, predecessor and successor fee-right continuity and matched attributable occurrences for the chosen route. DenyByDefaultFeeDestination remains the only shipped adapter.

blocked: G7 independent review — a different model or person must review the coordinator, fence and fee-destination boundary alongside the qualified execution corpus. A14's acceptance covered the interface for synthetic assessment.

## Files

Implementation and fixtures are in packages/frontier-migration. The F4 composition is in scripts/frontier-migration-kit.synthetic.mjs. The package README, assumption and dependency registers, privacy inventory, protected-change record, workspace manifests and generated indexes accompany them.

## Verification

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace runtime | 3,817 / 3,682 / 135 / 0 | 3,839 / 3,704 / 135 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| F8 workspace | 0 / 0 / 0 / 0 | 22 / 22 / 0 / 0 |

Item command: `node --test packages/frontier-migration/dist/test/*.test.js`.

The clean install, build, typecheck, workspace and system suites, all 19 offline end-to-end steps, all 58 aggregate gates and the separate F8 item command exited 0.
