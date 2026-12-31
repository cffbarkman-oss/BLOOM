# p6-m1-c3-labels-merge-conflicting-provenance: contradicting claims and withdrawals

`packages/labels/src/store.ts` keeps two more kinds of row, in the same label file
and in the same in-memory view of it.

- A claim that contradicts another one of the same observation. It used to be
  refused and lost. Now both stay on record.
- A withdrawal. It is a label row with the standing `revoked` and a format
  version. Its source and time say who withdrew the label and when.

The lookup by observation now holds a list of claims instead of one. A query also
builds a set of the withdrawn labels and drops it at the end.

No field is new apart from the standing and the version. The `labels` group covers
the other fields already: address, label, kind, source, confidence, evidence and
observation time. So the group and its retention key still fit. A withdrawal
deletes nothing. A deletion request must cover it and the rows it withdraws.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `labels` | `packages/labels/src/store.ts` | `e7291620394b2856-574c599bf9cf15af-ad5d4088b392db08-a04ae633cf06c596` |
