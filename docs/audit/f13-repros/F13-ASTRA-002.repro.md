# F13-ASTRA-002 · Composed synthetic accounting lacks a continuous balance-history witness

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Money-path model only, not a live effect. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Static assertion against the existing labelled composition fixture's witness construction. It requires the shared setup resource to derive its opening from the trace rather than reuse a fixed pair. No effect is submitted or constructed by this check; it is a narrow source-contract regression, not a runtime attack scenario or a complete conservation oracle.

```js
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

test("setup witnesses are not repeated fixed shared-resource snapshots", () => {
  const source = readFileSync("packages/frontier-e2e/test/flow.synthetic.test.ts", "utf8");
  const setup = source.slice(source.indexOf("const setup ="), source.indexOf("const store ="));
  assert.ok(setup.length > 0);
  assert.doesNotMatch(setup, /asset: gas, opening: 40n, closing: 30n/);
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-002.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Require an explicit ordered account/asset balance-continuity witness in the composition: each known opening must follow the preceding closing, with independently represented external movements and an explicit unknown state for gaps. Check exact telescoping per physical account/asset, including fees, before calling the trace complete. Keep the native guards closed.
