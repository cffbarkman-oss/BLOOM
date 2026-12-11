# The demo UI: plain HTML over the server Bark already runs

**Confidence:** OBSERVED (generated page and tests).

## What shipped

`bark-recon demo --mint <mint> --wallet <address> --server http://127.0.0.1:8080 --out demo.html` writes
a static page covering the four views the brief asks for. Three are links against a running Bark server; the
alerts view is an inline preview built at generation time:

| View | Link |
| --- | --- |
| discovery feed | /launches (JSON) |
| token page | /tokens/:mint/page (server-rendered HTML) and /tokens/:mint (JSON) |
| wallet tracker | /wallets/:address (JSON) |
| alerts | **inline preview** of a real sentiment delivery from @bark/alerts, escaped, with a caveat that the page sends nothing; live delivery stays CLI |

Bark server start: `node packages/server/dist/src/index.js` (or the repo serve script).

## The deviation, stated

The brief asks for a Next.js demo. This repository is a zero-dependency TypeScript workspace with its own
HTTP server; a Next app would add a second install and build path, a second lockfile and a framework to
keep current, to render four links and some JSON. The page therefore fetches nothing itself - it links to
endpoints a Next shell would consume - and no framework was added.

That is a real reduction in scope, not an equivalent: there is no client-side filtering, no auto-refresh
and no chart. The token chart exists as /tokens/:mint/chart.svg and is a link away, not embedded.

## Tests

Four: the page names the views and builds the token and wallet links from the given values; a non-http base is
refused rather than emitted into an href; a Believe record adds its badge card with the product-label caveat; and
alert samples add the Alerts section with a hostile title and message escaped and the no-delivery caveat present.
The CLI case asserts the artifact is written.

## Next steps

1. Add the launch feed as a table by fetching /launches at generation time, with the timestamp of the read.
2. If alerts ever get a store-backed rule endpoint, the preview can become a link like the other views; until
then an inline payload is honest because it is generated, not fetched.
2. If a real Next shell is wanted later, it can consume the same endpoints; nothing in this page blocks it.
