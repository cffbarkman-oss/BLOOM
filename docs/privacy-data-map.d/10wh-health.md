# 10wh-health: keep the reduced facts of gap rows between health probes

`GapJournalReader` in `history.ts` keeps, for each of the two gap journals, what a history status
reports: slot intervals, the number of malformed rows, the source and signature of each quarantined
transaction, and the id of each conflicting occurrence. It also keeps the file stamp, a length and a
SHA-256 digest. `store.ts` owns one reader per journal and a count of events without a known position.
All of this is in memory only, is derived from rows the same store's files already hold, and goes with
the store. Each reader keeps at most an estimated 64 MiB and drops everything above that. When a journal
is removed or replaced, the next history status drops or rebuilds what was kept from it. The signatures
never leave the process: a status still reports only counts and slot intervals. No new subject, field or
file is added, so the group, its fields and its retention key do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events` | `packages/runner/src/history.ts` | `7a61107b9cd8c5b2-0cc22b36ed25a30d-92094b360ffc071b-e5f4f02d30c744ff` |
| `runner-events` | `packages/runner/src/store.ts` | `e711e685ba69b24f-cec55ebe9715320d-5287acb485cd25cd-92c118639d9cc4c1` |
