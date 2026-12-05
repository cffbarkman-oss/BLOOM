# F13-ASTRA-006 · F11 hypothetical fee evidence lacks runtime bigint validation

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Static exact-domain check for explicit bigint validation of monetary evidence. The owner may use a shared runtime schema instead of these inline checks; no malformed evidence is supplied to the implementation.

```js
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

test("hypothetical native fee and cap have validated integer domains", () => {
  const source = readFileSync("packages/frontier-solana/src/conduct.ts", "utf8");
  for (const field of ["fee.units", "cap.units", "fee.decimals", "cap.decimals"]) {
    assert.ok(source.includes("typeof " + field), field + " lacks explicit type validation");
  }
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-006.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Validate both quantities and both decimal representations against an exact integer runtime schema before comparisons. Malformed evidence remains unknown; retain Q04's hard denial for enabling controls.
