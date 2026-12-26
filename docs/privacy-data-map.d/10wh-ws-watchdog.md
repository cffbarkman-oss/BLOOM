# 10wh-ws-watchdog: notice of a silent launch feed

The launch watcher holds one small object per watched program: the public
program address, the host's error callback, the current limit in milliseconds,
whether notice was given, and one timer. All of it lives in memory only. It
holds no wallet address, signature, log line or endpoint, so the groups stay the
same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `indexer, stream` | `packages/pumpfun/src/watch.ts` | `1989abffc1983e8e-360663383c8194f9-b3a2ba61b79afa97-4a00d606504fa52e` |
