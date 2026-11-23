# Reproducing what this repository claims

**Confidence:** OBSERVED (the commands in this file were run).

Every number in the recon docs should be checkable without an RPC and without trusting prose. These are the
commands, in the order a sceptical reader would run them.

## 1. Build and the full gate

```
npm ci
npm run build
npm run check          # 24 gates: index, claims, selftest, map, calibration, unit, system, e2e, CLI, docs
```

`npm run check` is the authority. CI runs it on every push; the local run is the same script.

## 2. The label dataset

```
node packages/cli/dist/src/main.js label status
node --test packages/integration/dist/test/labels.test.js
node --test packages/eval/dist/test/decay.test.js   # the decay selector and horizon rule
```

The integrity test checks every mint is 32 bytes, every verdict is one of three, no mint repeats, the 200 floor
holds, every structured row has a capture time, and the untimed backlog stays under its cap. Decay is a script
(`scripts/label-decay.mjs`), not a CLI command, and its selection logic is unit-tested.

## 3. The matrix, offline

```
node scripts/matrix-offline.mjs --cache docs/evidence/signals-cache.jsonl
node scripts/matrix-offline.mjs --cache docs/evidence/signals-cache.jsonl --json /tmp/matrix.json
```

It reads labels and the committed signal cache, prints per-cohort precision and recall for share, owners and
union, and never touches the network. `docs/evidence/matrix-172.json` is the snapshot the integration test
validates, and the committed cache reproduces it exactly; without `--cache` the script reads the live cache in
/tmp, which is what an operational run uses after new scores.

## 4. The evaluator, on a fixture

```
node --test packages/eval/dist/test/     # ladders, decay, scoring, audit, pacing, targets
node --test packages/integration/dist/test/
```

The integration suite also checks workspace imports and versions, dependency cycles, evidence JSON integrity,
recon doc coverage for all 21 targets, a confidence line on every finding doc, and the matrix accounting identity.

## 5. The demo page

```
node packages/cli/dist/src/main.js demo --server http://127.0.0.1:8080 --out /tmp/demo.html
grep -c '<h2>' /tmp/demo.html    # sections: links, optional Believe card, alert preview
```

The alerts section is generated from a real `sentimentDelivery` payload and escaped; the page sends nothing.

## 6. The queue for a live window

```
node scripts/score-queue.mjs                      # writes /tmp/unscored-mints.json from the evidence
node scripts/score-signals.mjs --mints /tmp/unscored-mints.json --new-limit 60
```

`score-queue.mjs` derives the queue from the `unscored` array in the matrix evidence, collapsing duplicates and printing how many it wrote. A dry run with `--new-limit 0`
prints requested/matched/missing and fetches nothing. The scorer is paced at 20 requests per minute, stops after
five consecutive failures, and exits **3** when the endpoint refuses.

## 7. The pool feed (public, rate-limited)

```
node scripts/sample-pools.mjs --pages 2 --per-dex 2        # dry run
node scripts/sample-pools.mjs --pages 2 --per-dex 2 --write
```

It labels base tokens from recently created pools and records the venue and quote side. The doc states the bias:
the feed only sees tokens that reached a pool. If it returns 429, stop; a later window is cheaper than a retry
loop.

## 8. What no command here can prove

The human audit, execution latency, label method and live stream transport are not reproducible from this
repository because they need a person, credentials or an endpoint. The docs say so where each is claimed, and
the gaps page lists what would settle them.
