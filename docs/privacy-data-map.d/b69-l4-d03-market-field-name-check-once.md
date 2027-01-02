# b69-l4-d03-market-field-name-check-once: judge each market field name once per answer

`createFieldNameCheck` holds the field names that passed the badge rule in a Set, for one marketplace answer. The server
makes one for each body that it sends. `marketCopy` already had such a Set for its own walk, and that one does not change.

The new Set holds at most 1,000 field names. It never holds a value or a refused name. Each answer makes its own
check, and nothing keeps that check after the answer. Nothing is written to a file or a log.

A field name comes from a marketplace answer, which this group already covers. The group with its fields and retention
key does not change. The server source `routes/market/http.ts` holds no new state, so its digest stays the same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data` | `packages/market/src/data.ts` | `d65a2eedcb3e547e-99cc30c85f3c62f8-715bffabcceb3c21-c9d694c9d4442fa2` |
