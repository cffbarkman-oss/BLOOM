# F13-RECON-001 · Preserve the discovery evidence label

Non-executed regression specification. Profile `test`, deterministic synthetic input. The first assertion checks that the fixture reached discovery. The second requires the page that crosses the read port to identify its provenance. Today the field is absent. This also applies to an empty page, where no row could supply a label.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { FixtureReplaySource, projectEvents, discover } from "@bark/projection";
import { pumpEvents } from "./packages/projection/dist/test/fixtures/replay.synthetic.js";

test("discovery preserves synthetic provenance independently of row count", () => {
  for (const events of [pumpEvents.slice(0, 1), []]) {
    const projection = projectEvents(new FixtureReplaySource(events));
    assert.equal(projection.synthetic, true);
    const page = discover(projection, {commitment: "confirmed"});
    assert.equal(page.items.length, events.length);
    assert.equal(page.synthetic, true);
  }
});
```

From the built workspace root, the following command extracts only the source fence and evaluates it as an offline Node test. No test module is installed in the workspace.

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-RECON-001.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```
