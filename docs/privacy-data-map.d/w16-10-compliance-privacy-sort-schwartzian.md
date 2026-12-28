# w16-10-compliance-privacy-sort-schwartzian: index privacy requests by subject

`PrivacyRequests` in `privacy.ts` now keeps `#subjectRequests`, a private Map from a subject to the ids of its own
privacy requests, oldest first. Both values are already in the request records that the same object holds. The Map
adds no new kind of data and no new subject. It only lets an export or a deletion find one subject's requests without
reading the records of other subjects.

An entry is made together with its request record and lives exactly as long. The service never removes a record, so
it never removes an entry either. A real queue that disposes of records must drop the entry together with them. The Map
is in memory only, is never exported or logged, and goes with the process. The group, its fields and its retention
key do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `privacy-requests` | `packages/compliance/src/privacy.ts` | `5411d1e6e257cbfc-3e8728cad9b841ea-4b50517556c27944-a4f68fb73f34a363` |
