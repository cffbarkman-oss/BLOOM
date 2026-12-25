# 10wh-ws-watchdog: websocket liveness check

`LogsSubscriber` gains two instance fields. The first is the handle of its one
liveness timer. The second is a three-value state: whether this endpoint answers
heartbeats. Both live in memory only and are reset by `connect()`. They hold no
address, signature, log line, endpoint or other user data, so the group stays
`stream`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream` | `packages/solana/src/ws.ts` | `4c51c990f88c697c-881b9df495d63e1c-f1f8940327ec4253-2ab2ff5526035373` |
