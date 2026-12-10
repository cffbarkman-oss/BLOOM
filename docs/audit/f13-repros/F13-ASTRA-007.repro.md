# F13-ASTRA-007 · Detached F5 accounting snapshots and history checkpoints lack lane metadata

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Benign empty-session shape test. It opens the existing synthetic policy via the in-memory history model and inspects only empty detached outputs, with no claim or delivery.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { openHistory } from "./packages/frontier-ledger/dist/src/replay.js";
import { policy, matrix } from "./packages/frontier-ledger/dist/test/fixtures.synthetic.js";

test("empty accounting artifacts retain synthetic provenance", () => {
  const history = openHistory(policy(), () => 0n, matrix);
  for (const artifact of [history.snapshot(), history.checkpoint()]) {
    assert.equal(artifact.synthetic, true);
    assert.equal(artifact.profile, "test");
  }
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-007.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Bind synthetic=true and profile=test to snapshot, frame and checkpoint schemas and their restore validation. Preserve exact frame hashing and independent expected-head recovery; do not relabel historical bytes as qualified.
