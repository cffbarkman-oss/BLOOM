# F13-ASTRA-005 · F11 report omits the execution-profile provenance

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Benign report-shape test on the existing labelled opening fixture, using an empty observation set. It checks only the returned metadata. No chain, signer or effect port.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { researchReport } from "./packages/frontier-solana/dist/src/measurement.js";
import { window } from "./packages/frontier-solana/dist/test/fixtures/opening.synthetic.js";

test("simulation report retains its actual profile", () => {
  const report = researchReport(window, [], []);
  assert.equal(report.synthetic, true);
  assert.equal(report.profile, "test");
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-005.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Carry the actual assumption profile, not a hardcoded environment inference, in the immutable report and any separately consumed evidence output. Preserve synthetic=true and the unavailable native status through serialization.
