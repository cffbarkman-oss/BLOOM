# F13-ASTRA-003 · Synthetic parity deduplication does not retain all case identity bindings

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Static identity-inventory assertion: the source should no longer use the deduplicated list as the exclusive case-identity check. An owning reviewer should independently assert the full identity invariant over a labelled corpus. No contradictory corpus or manipulation sequence is provided.

```js
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

test("case identity is checked independently of semantic deduplication", () => {
  const source = readFileSync("packages/frontier-curve/src/corpus.ts", "utf8");
  assert.doesNotMatch(source, /distinct\.some\(row => row\.id === entry\.id/);
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-003.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Maintain a separate complete ID-to-canonical-input binding before collapsing equivalent cases. Check representable aliases and conflicts independently, preserve the semantic coverage counter, and retain recorded-candidate exclusion.
