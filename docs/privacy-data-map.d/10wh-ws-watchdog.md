# 10wh-ws-watchdog: websocket liveness check

`LogsSubscriber` gains two instance fields. The first is the handle of its one
liveness timer. The second is a small count: how many connections in a row ended
soon after a heartbeat. The time of a connection's first heartbeat is a local
variable of that connection. All of it lives in memory only, and `connect()`
starts it again. It holds no address, signature, log line, endpoint or other
user data, so the group stays `stream`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream` | `packages/solana/src/ws.ts` | `d67c5f1db6862f50-38179abdd4e0361c-95553d3b23f49ad6-5814ba243bed1ede` |
