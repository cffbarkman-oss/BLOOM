# 10wh-ws-watchdog: a second connection for a silent launch feed

A private class in the launch watcher holds, per program: the first and at most
one second `LogsSubscriber`, a function that opens the second one, one timer,
three flags and two small counters. All of it lives in memory only, and
`connect()` starts it again. It holds no address, signature or log line. The
endpoint, which may carry a credential, stays inside a closure as before. The
groups stay the same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `indexer, stream` | `packages/pumpfun/src/watch.ts` | `11655197dd40cdef-2e6b9816f60dc617-a96b8ded618baffd-13f8788f5c226824` |
