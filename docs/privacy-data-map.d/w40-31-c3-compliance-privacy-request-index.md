# w40-31-c3-compliance-privacy-request-index: index reference rows by subject and dispose of expired requests

`SyntheticPrivacyStore` in `privacy-reference.ts` holds its synthetic rows in a private Map. Each row has its own running number. A
second private Map, `#subjectRows`, goes from a subject to the numbers of the rows that name it, oldest first. Both hold
only what the old row list held, which is the rows and the subjects of their fields. An export or an erasure now finds
the rows of its subject and reads no others.

An index entry is made together with its row. Erasing a subject removes its fields and its entry in the same step. A row
leaves with its last subject, so every other entry stays valid. The running number only counts the appended rows. It
does not derive from a subject. No reader sees it.

`PrivacyRequests` in `privacy.ts` gains `disposeExpired`. It holds no new state, so its digest does not change. It removes
the expired requests of one subject. The record, any bundle, the active entry and the entry in `#subjectRequests` leave
in one step. This replaces the note of w16-10 that the service never removes a record. The caller must state the
retention facts, and the window that this group already has applies. No new duration is set, and Q05 stays open. A later
export of the same subject may still list a disposed request until that bundle expires.

All of this stays in memory and ends with the process. The group with its fields and retention key does not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `privacy-requests` | `packages/compliance/src/privacy-reference.ts` | `91fb11b3c86df542-77069f90d1cba6ec-14c869bf9e522f53-20ee5846c6dcfc85` |
