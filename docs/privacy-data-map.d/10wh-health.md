# 10wh-health: keep the reduced facts of gap rows between health probes

`GapJournalReader` in `history.ts` keeps, for each of the two gap journals, a copy of the journal's own
whole rows and what a history status reports from them: slot intervals, the number of malformed rows, the
source and signature of each quarantined transaction, and the id of each conflicting occurrence. The copy
is compared with the file on every status, and is what proves the other facts. `store.ts` owns one reader
per journal and remembers how many leading events it has seen with a known position. All of this is in
memory only, holds nothing the same store's files do not already hold, and goes with the store. A journal
over 64 MiB is not kept. When a journal is removed or replaced, the next history status drops or rebuilds
what was kept from it. Nothing kept leaves the process: a status still reports only counts and slot
intervals. No new subject, field or file is added, so the group, its fields and its retention key do not
change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events` | `packages/runner/src/history.ts` | `2888678a8194a5b8-2fcc00424a26eb38-a30da2a0847964c3-3dcce4697cf4cc69` |
| `runner-events` | `packages/runner/src/store.ts` | `e711e685ba69b24f-cec55ebe9715320d-5287acb485cd25cd-92c118639d9cc4c1` |
