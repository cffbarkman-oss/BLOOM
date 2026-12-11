# Graceful shutdown

The system could start, serve, authenticate, limit and report. It could not stop cleanly.

~~~ts
closeGracefully(server, { indexer?, timeoutMs? }) -> { drained, waitedMs, stoppedIndexer }
~~~

---

## Order matters

1. **Stop the indexer first.** Nothing new is written while the process drains - otherwise the next
   process may read a store a dying one is still appending to.
2. **Stop accepting connections.**
3. **Wait for in-flight requests**, up to a deadline.

The deadline is not optional. **A drain that waits forever is a process that cannot be restarted**,
which is worse than dropping one response.

---

## Two failures found while building it

1. **Keep-alive sockets held the process open.** `server.close()` stops accepting but waits for idle
   connections, so the test process never exited. Fixed with `closeIdleConnections()` immediately
   after `close()`, and `closeAllConnections()` when the deadline wins - which is also the correct
   production behaviour.
2. **The in-flight hook was not configurable**, so the test that simulates a stuck request failed
   with `Cannot redefine property`. It is now configurable, which is a small concession to
   testability that costs nothing at runtime.

Both are the same lesson as the scheduler round: the component was right and the *environment* it
runs in was not understood.

---

## What it does not do

- **No connection draining for WebSockets.** There are none yet.
- **No signal handling.** `SIGTERM` wiring belongs to the entrypoint, not the library.
- **No store flush.** `FileEventStore` appends synchronously; a database would need its own close.
- **No health transition.** `/health` does not flip to "draining"; a load balancer should stop
  routing before shutdown starts.

---

## Tests

Four: an indexer stopped before draining and the port refusing connections afterwards, a shutdown
with no indexer reporting so, the in-flight hook existing and reading zero at rest, and a stuck
request reporting `drained: false` promptly instead of hanging.
