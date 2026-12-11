# F13-ASTRA-001 · Ledger session does not share the history wrapper's monotonic clock fence

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Money-path model only, not a live effect. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Static defensive clock-boundary contract. Pin the absence of raw clock reads in time-dependent predicates; the owner can replace this with an equivalent independently checked clock abstraction. This checks an implementation requirement, not a live or simulated authorization bypass.

```js
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

test("session time predicates use the validated clock boundary", () => {
  const source = readFileSync("packages/frontier-ledger/src/session.ts", "utf8");
  assert.doesNotMatch(source, /(?:<=|>=|const t =) now\(\)/);
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-001.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Centralize exact, monotonic trusted-time admission inside the session and bind its accepted high-water mark to recovery. Route every time-dependent operation through that boundary. Refusal must retain existing reservations and irreversible history; independently verify clock failure, restart and freshness invariants with the F5 model before admission.
