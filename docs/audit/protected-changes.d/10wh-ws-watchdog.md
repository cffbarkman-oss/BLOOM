# Protected source changes: 10wh-ws-watchdog

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/pumpfun/src/watch.ts#PumpLaunchWatcher.constructor | 8e2dbae056c2a4ce583aded98f1c31de9404459a9c0cb31c7121c27271cc4acd | self | 10WH ws-watchdog (network finding 3): the constructor makes one SilenceNotice per program and tells it about every log before the unchanged handler runs. After 15 s without a log (doubling up to 240 s for a quiet program) the notice says so once through onError. It only watches: the subscriber, its options, the connection, the endpoint check, the programs and the launches are unchanged | frontier review: pending |
