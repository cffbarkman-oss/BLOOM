# p2-m2-c3-server-trade-status: count open trade-status streams per API key

One new in-memory map in `createServer` holds how many trade-status streams each API key has open. Its
index is the API key id, never the key itself. The value is a small count. It enforces a
quota on the same subject as the rate-limit buckets, so `api-quota` still fits. An entry exists only while
that key has a stream open: it goes away with the last connection, and all of them go away with the process.
Nothing is written to disk. Each poll reads the order from the host's order port. A stream keeps only the last
status it sent, to skip a repeat, and drops it when the connection ends.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `telemetry, api-quota` | `packages/server/src/server.ts` | `f4b555a7d4e783ea-425b5c1aa94600cc-03b9c5af261c047c-c617d1f5fbdca1e4` |
