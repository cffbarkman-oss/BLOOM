# F13-ASTRA-008 · F3 conflict journal event lacks its own provenance discriminator

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Static event-schema assertion; it checks the declaration rather than creating terminal conflicts or moving accounting state. An equivalent common labelled base interface would also satisfy the design requirement.

```js
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

test("conflict journal schema explicitly declares lane provenance", () => {
  const source = readFileSync("packages/frontier-fees/src/store.ts", "utf8");
  const schema = source.match(/interface Conflict[^}]+}/)?.[0] ?? "";
  assert.match(schema, /synthetic:\s*true/);
  assert.match(schema, /profile:\s*"test"/);
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-008.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Make synthetic and profile required on the conflict variant and every construction/restoration path, preferably via a shared discriminated envelope. Keep conflict preservation and resource freezing unchanged.
