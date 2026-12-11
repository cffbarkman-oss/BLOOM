# F13-ASTRA-004 · F11 finalized-position validation is not bidirectional

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Source-contract check for a reverse consistency lookup. The assertion pins a straightforward defensive implementation shape; a different equivalent bidirectional check may replace it after independent review. It does not provide inconsistent trace data or operational manipulation steps.

```js
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

test("opening evidence also looks up transaction identity", () => {
  const source = readFileSync("packages/frontier-solana/src/measurement.ts", "utf8");
  const opening = source.slice(source.indexOf("function opening("), source.indexOf("function validOutcome("));
  assert.match(opening, /\.get\(e\.signature\)/);
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-004.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Check a bidirectional transaction-identity/position invariant independently of occurrence deduplication. Withhold complete-window or ordering-dependent values when contradictory evidence makes those values unknown. Keep the synthetic label and no-native-effect policy.
