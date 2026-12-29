# w40-25-c3-lifecycle-immutable-states-and-audit: summarize one launch from its log records

`summarizeLifecycleTimeline` reads the lifecycle log records that a caller passes in. While it runs, a
Map holds the events of one launch by record id, so that a repeated idempotency key is found. The result
lists the entries of that launch: record id, recorded time, event type, graph position and observed stage.
Accounts, owners, receipts and amounts are left out. The Map ends with the call. Nothing is written to
disk, sent or logged. The data is a subset of what the log already holds, so the group, its fields and
its retention key stay the same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `lifecycle` | `packages/lifecycle/src/log.ts` | `46202692c581cd03-ab58aee20157b33a-bc3d35d66b733b6a-c90f029be6825fd5` |
