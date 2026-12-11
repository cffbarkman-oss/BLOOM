# F13-RECON-002 · Agree on representable discovery positions

Non-executed admission-contract test. Profile `test`. The two project identifiers are ordinary synthetic strings. The public cursor encoder supplies the representability oracle. The check calls the fixture validator in isolation and requires it to reject identifiers that cannot serve as discovery positions. Currently the second validation succeeds.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { encodeCursor, MAX_CURSOR_LENGTH } from "@bark/api";
import { assertFixtureMetadata } from "@bark/projection";
import { pumpEvents } from "./packages/projection/dist/test/fixtures/replay.synthetic.js";

test("admitted fixture project identifiers fit the discovery cursor contract", () => {
  const [base] = pumpEvents;
  assert.equal(base.synthetic, true);
  assert.doesNotThrow(() => encodeCursor(base.projectId));
  assert.doesNotThrow(() => assertFixtureMetadata(base));
  const projectId = "a".repeat(MAX_CURSOR_LENGTH);
  assert.throws(() => encodeCursor(projectId), RangeError);
  assert.throws(() => assertFixtureMetadata({...base, projectId}));
});
```

From the built workspace root:

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-RECON-002.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```
