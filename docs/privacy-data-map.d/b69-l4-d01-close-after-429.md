# b69-l4-d01-close-after-429: close the connection after a 429

`createServer` now keeps two short-lived facts about an open connection. One is the set of its requests that
are still being answered, held as functions that release each one. It replaces a plain count. The other is a
mark that the connection got a 429 and is closing. Both are keyed by the socket object, and both go away with it.
They hold no address, key, header or body. Input that arrives after the 429 is thrown away unread. Nothing is
written to disk. So the groups, fields and retention keys of this source do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `telemetry, api-quota` | `packages/server/src/server.ts` | `56df7d860c40bb26-eb7b8f96db0b917b-bc21316c52ac967a-7a92442ee47d9b39` |
