# Protected source changes: 10wh-ws-watchdog

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/pumpfun/src/watch.ts#PumpLaunchWatcher.constructor | eb601ee5b27934e11f9241843ca14be20011e11515f9ca1d539aa09b22c87586 | self | 10WH ws-watchdog (network finding 3): the constructor creates a SparedSubscriber instead of a LogsSubscriber, with the same options. The first connection is a LogsSubscriber as before: nothing extra is sent to it and it is never closed for silence. After 15 s without a log a second connection is opened next to it and feeds the same handler, which already ignores a signature it has launched; it closes when the first connection delivers or reconnects. The endpoint check, the programs watched and the handler are unchanged | frontier review: pending |
