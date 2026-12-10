# F13-ASTRA-009 · R2 fixture response bodies do not consistently preserve synthetic provenance

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Read the ordinary fixture discovery result in process, not over the network. Check detached metadata only. Existing fixture records, profile test.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { releaseTwoFixture } from "./apps/web/dist/src/release-two-fixture.js";

test("detached fixture discovery response retains its lane", async () => {
  const read = releaseTwoFixture();
  const value = await read(new URL("http://example.invalid/market/discovery"));
  assert.ok(value);
  assert.equal(value.synthetic, true);
  assert.equal(value.profile, "test");
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-009.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Preserve an explicit synthetic/profile envelope on every fixture response, including empty pages and array-shaped views. Validate that envelope with the header at the UI boundary and keep the read-only host restrictions. Coordinate the contract with the recon wire types without extending effect authority.
