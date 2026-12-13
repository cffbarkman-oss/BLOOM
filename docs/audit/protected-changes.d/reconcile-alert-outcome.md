# Protected source changes: reconcile-alert-outcome

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-reconcile/ | 308fd72b2e24d5fc95d70b6bf96113ddcc5c193ba4acc399e1b9528b66cf0c48 | self | Review fix rev12-w-011: the F4 transaction-finalized alert names its reconciled outcome (succeeded, partial, failed or unknown for finalized but unreconciled) and binds it into the event ID; confirmation and disputes still yield no alert; no fee amount, rate or split changed | frontier review: pending |
