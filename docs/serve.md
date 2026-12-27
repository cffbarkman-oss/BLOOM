# Serving

The pieces existed and were tested separately - `FileEventStore`, `startScheduler`, `createServer` -
but nothing wired them together, so "deploy the read path" meant assembling them yourself.

~~~text
node scripts/serve.mjs --data .bark-data --port 8080
~~~

All startup flags are validated before opening the data store or starting services. Missing values,
unknown/duplicate flags and out-of-range numeric options exit 2. Port 0 explicitly requests an
ephemeral port. See [serve flags](serve-flags.md) for the accepted values.

---

## Three parts, one process

| Part | Role |
| --- | --- |
| store | the only durable state, a JSONL file under `--data` |
| scheduler | only when `--fetcher` is supplied; otherwise absent |
| server | health, metrics, trades, search, launches, token routes |

**No fetcher is bundled.** Indexing needs a data source, and Bark has no RPC client for
`getSignaturesForAddress` yet; inventing one here would ship untested code on the money path. So the
fetcher is supplied (`--fetcher ./f.mjs` exporting `fetchBatch()` and `decode(tx)`), and without it
**`/health` honestly reports `indexer: null`** rather than pretending the pipeline is idle-and-fine.
The optional projection component also reports unknown when no observer is injected.
The Prometheus scrape is disabled unless `BARK_METRICS_ENABLED=1` and
a verified admin key is supplied. See [observability](observability.md) for
local JSON logging, privacy boundaries, metric labels, and the runbook.

---

## The demo fetcher, and what it proves

`scripts/fetcher-demo.mjs` emits three synthetic transactions once, then nothing. Run against it:

~~~json
{ "status": "ok", "events": 3,
  "indexer": { "running": true, "lastBatch": { "seen": 3, "indexed": 3,
               "unverifiedMint": 3, "versions": {} } } }
~~~

`unverifiedMint: 3` is the honest part: the demo's account keys are `["A","B"]`, so the decoder's
mint is not among them. The counter says so instead of the pipeline pretending otherwise.

---

## Shutdown

`SIGINT` and `SIGTERM` drain: stop the indexer, stop accepting, wait for in-flight requests up to a
deadline. The demo run reports `drained: true in 6ms`. An indexer with unpersisted pending work rejects stop; a drained HTTP server is not sufficient for a successful shutdown. The scheduler retains identity-only gap evidence for restart when it can persist it. A timed-out or failed stop is non-success. See [the replay contract](replay-contract.md).

---

## The dev key file

Each start issues one local API key with the scopes read, trade and admin. It is not a wallet key.
The key lives in memory. Its only copy on disk is `<data>/dev-key`: mode 0600 whatever the umask, no
trailing newline. The output shows the path and the first 16 hex digits of the file's SHA-256, never
the key. Every exit that Node handles removes the file.

A killed serve (`kill -9`, out of memory) cannot remove it. So each serve also keeps an empty
owner record beside it for as long as it runs:

~~~text
dev-key                                      the key, mode 0600
dev-key.owner-<pid>-<scope>-<fingerprint>    who wrote it; holds no key
dev-key.new-<pid>-<scope>-<fingerprint>      a replacement in progress, mode 0600
~~~

`scope` is a hash of the boot id and the PID namespace. A PID proves nothing about another boot,
container or host. `fingerprint` is the same 16 digits that the output shows, so the record belongs
to exactly one key.

When something is already at `dev-key`, the next start replaces it only if all of this holds:

1. it is a regular file, and a record has the fingerprint of its bytes;
2. that record is from this boot and this PID namespace;
3. the system reports that no process has the recorded PID;
4. every other record from this boot and namespace names a gone process too.

The new key is then written in full to a new 0600 file that takes the place of the old one in a
single rename. A line on stderr names the PID that left the old file. The old key was only ever valid
inside the gone process, so it opens nothing. Leftover records of gone serves are removed as well.

In every other case the start is refused with exit 2, the reason is printed, and the file is not
touched. That covers a running or suspended serve, a process that may not be signalled, a reused PID,
a record this version cannot read, a symlink, and a file without a record (an older serve wrote none).
Rule 4 keeps two starters from replacing the same file: each makes its record before it looks. Two
that start at the same moment over a stale file may both be refused; start one again.

Some leftovers still need a person. After a power cut, a reboot or a recreated container, nothing
proves that the old serve is gone. The same goes for a system without Linux `/proc`. Check that no
serve uses the directory, then delete `dev-key`. That alone unblocks the next start.

---

## What it does not do

- **No persistence of the dev key.** A restart issues a new one; the output says so and warns against
  using it outside localhost.
- **No TLS, no auth on public routes.** Local development only.
- **No fetcher.** By design, until an RPC client is written and tested.

---

## Self-test

`node scripts/serve.mjs --self-test` starts on an ephemeral port, calls `/health`, asserts `ok` with
`indexer: null`, and exits. CI runs it, so the wiring is exercised on every push without a provider,
a port, or a fixture.

---

## The page as a route

    GET /tokens/:mint/page    text/html, Content-Security-Policy: default-src 'none'

When page inputs are registered programmatically, the route composes the same view model as /tokens/:mint and renders it through the shared
@bark/tokenpage renderer, so the JSON and the document can never tell different stories: same page,
same missing list, same risks.

The standalone launcher does not register page inputs: both token page paths return 404 without
a caller-supplied registration. Stored trades alone do not provide identity, cost, launch, risk,
or other required page inputs.

Three headers are part of the contract, not decoration:

| Header | Value | Why |
| --- | --- | --- |
| content-type | text/html; charset=utf-8 | a browser must render, not download |
| content-security-policy | default-src 'none'; style-src 'unsafe-inline'; img-src data: | nothing executes, nothing loads from elsewhere |
| x-content-type-options | nosniff | the type is declared, not guessed |

The contract test asserts the status, all three headers, the doctype, the absence of script tags,
and that the JSON route for the same mint is unchanged.

---

## The drawing is a document too

    GET /tokens/:mint/chart.svg    image/svg+xml, same CSP and nosniff

The route table now declares the chart's response type as svg, and the table-driven contract test
covers both declared types: html gets doctype and no-script checks, svg gets an image content type
and an svg root element, and both must carry the policy and nosniff.

The header for a drawing is not decoration either: an svg can carry scripts, and a page that
presents a token should not be able to run one. Same policy, one helper, two content types.

---

## Venue snapshots are unsupported by the standalone launcher

    $ node scripts/serve.mjs --data .bark-data --venues <mint>=pairs.json
    serve: venue snapshots unsupported without page registrations; this launcher does not accept --venues or --venues-max-age
    exit 2

The launcher refuses both `--venues` and `--venues-max-age` (even on their own) before
creating a store or starting the server. A venue snapshot cannot substitute for the token
page registration, and accepting the file would not produce a page that displays it.

Programmatic `createServer` callers may provide a matching `pages` registration and captured
`venueSnapshots` entry with explicit mint and chain. The HTML page shows the supplied observation time, not the process start
time. No venue requests are made per page request. Callers must validate snapshot identity and
freshness when loading snapshots; refuse stale observations under their startup freshness policy
rather than representing them as current. The standalone launcher has no snapshot freshness
configuration because it does not support the snapshots.

---

## Unknown flags are refused

    $ node scripts/serve.mjs --store events.jsonl --self-test
    serve: unknown flag(s): --store
    serve: known flags: --port --data --interval --fetcher --self-test --venues --venues-max-age
    exit 2

A flag that does not exist used to be ignored, which is why an example with --store looked like it
worked: the process accepted it, used the default data directory, and said nothing. The parser now
refuses any unknown --flag and prints the known set (including explicitly rejected legacy venue
flags), so a typo fails at startup instead of producing
a plausible run with the wrong settings.
