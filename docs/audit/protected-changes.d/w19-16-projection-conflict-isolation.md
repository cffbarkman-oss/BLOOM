# w19-16-projection-conflict-isolation: quarantine a conflicting event, keep the run

This is queue item `w19-16-projection-conflict-isolation`, class C3, 28 Dec 2026.
It changes no protected region, so the table at the end has no rows.
Review by Claude is same-model review. It is not an outside audit.

## For the reviewer to accept explicitly

Until now any identity conflict failed the whole run (`packages/projection/src/pipeline.ts`).
That was deliberate.
The code comment called it fail-closed.
Now a conflicting incoming event is saved as a quarantined record. Its reason is `projection-conflict`.
The rest of the run is saved.
Every other projection failure still aborts the run before any save.

These failures are unchanged:

- a contradictory copy of a finalized event;
- an invalid envelope;
- a different program registry;
- a store error;
- saved records that already conflict among themselves.

`packages/projection/src/projection.ts` is untouched and stays the only conflict detector.

## Rule

1. Try all incoming events on top of the saved records. If they project, nothing changes.
2. Otherwise try the saved records alone. If those fail too, the run fails with their error.
3. Otherwise take the incoming decoded events by project, in ascending order of project ID.
4. Admit a project whole if it projects. If not, admit its events one by one in replay order.
5. Quarantine only the events that conflict. A saved record is never quarantined.

The code bisects instead of taking each step. A test compares it with the plain rule over seeded shuffles.
Two saved sources can hold different copies of one confirmed event.
An incoming copy may then hide the saved one.
A joint success across such a copy proves nothing. The bisection splits there and still equals the rule.

## Limits

- A quarantined event is durable. A wrong first pool or curve therefore needs a manual repair.
- The wallet-tracking refresh (`packages/wallet-tracking/src/store.ts:321`) still fails as a whole on the same conflict.
- What was saved first decides the outcome. A rebuild in one run can quarantine the other side.
- A build older than this change refuses a state that holds the new reason.

## Cost

The data is synthetic: 1,000 projects with 5 events each. The server was shared and loaded, with Node 22.

| Run | Projections for isolation | CPU time |
| --- | --- | --- |
| `main`, no conflict | 0 | 1.4 s |
| No conflict | 1 | 1.6 s |
| 1 conflicting project | 17 | 2.5 s |
| 10 conflicting projects | 145 | 12.6 s |

Without a new decoded event there is no extra projection.
If all n events of one project conflict, isolation takes up to 2n projections.
With 100 such events on the same data, one run took 40 s.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
