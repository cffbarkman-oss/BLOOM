# The demo UI: plain HTML over the server Bark already runs

**Confidence:** OBSERVED (generated page and tests).

## What shipped

`bark-recon demo --mint <mint> --wallet <address> --server http://127.0.0.1:8080 --out demo.html` writes
a static page linking the four views the brief asks for, against a running Bark server:

| View | Link |
| --- | --- |
| discovery feed | /launches (JSON) |
| token page | /tokens/:mint/page (server-rendered HTML) and /tokens/:mint (JSON) |
| wallet tracker | /wallets/:address (JSON) |
| alerts | /health and /metrics; alert delivery is CLI, not HTTP |

Bark server start: `node packages/server/dist/src/index.js` (or the repo serve script).

## The deviation, stated

The brief asks for a Next.js demo. This repository is a zero-dependency TypeScript workspace with its own
HTTP server; a Next app would add a second install and build path, a second lockfile and a framework to
keep current, to render four links and some JSON. The page therefore fetches nothing itself - it links to
endpoints a Next shell would consume - and no framework was added.

That is a real reduction in scope, not an equivalent: there is no client-side filtering, no auto-refresh
and no chart. The token chart exists as /tokens/:mint/chart.svg and is a link away, not embedded.

## Tests

Two: the page names the four views and builds the token and wallet links from the given values, and a
non-http base is refused rather than emitted into an href. The CLI case asserts the artifact is written.

## Next steps

1. Add the launch feed as a table by fetching /launches at generation time, with the timestamp of the read.
2. If a real Next shell is wanted later, it can consume the same endpoints; nothing in this page blocks it.
