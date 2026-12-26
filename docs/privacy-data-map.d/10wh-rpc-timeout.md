# 10wh-rpc-timeout: spare reads and the lists that look back after them

With `spareAfterMs` the fetcher keeps two slots, the length of its last list and three small counts. It marks
unread signatures as late when only a longer list showed them. They wait in the existing bounded queue of unread
signatures, for the same address and with the same meaning, so the groups are unchanged. Nothing new is stored.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `e780244818cb4054-56f1c130e2a5bc03-324a88d63470b298-1a970df6b403accb` |
