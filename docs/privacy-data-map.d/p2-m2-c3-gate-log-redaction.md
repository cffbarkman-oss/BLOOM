# p2-m2-c3-gate-log-redaction: move the log field rules out of the logger

The logger now holds less. Its three constant word lists (`numericFields`, `nestedFields` and
`walletFields`) and the set of visited objects in each call have left this file. The field rules now
live in `gate-log-redaction.ts`, which has no storage signal: constant vocabularies, and a linked path of
the objects being read that ends with the call. What stays in the logger is the request ID context and the
write to fd 2, both as they were.

No record is stored that was not stored before, and no retention changes. A record can now also hold the
class and code of an error, the host of an endpoint URL, and the sizes of a transaction. It never holds an
error text, a URL path, query or user name, a header, or a byte of a transaction. So `telemetry` still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `telemetry` | `packages/telemetry/src/logger.ts` | `df14427651c9c5dc-890e2e551676a5ea-9bf8a03e9a4bd2b9-4694cc3159c247d9` |
