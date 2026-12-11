# F13-ASTRA-010 · R2 stale and partial scenarios are not bound to stale and partial data

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Static binding assertion for the current shell: the ordinary archive mount must require archive mode unless the owning change introduces an explicit scenario data binding. No browser, HTTP or effect call.

```js
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

test("ordinary release-two archive is scoped to the archive scenario", () => {
  const source = readFileSync("apps/web/src/app.tsx", "utf8");
  const mount = source.match(/isReleaseTwo\(page\).*?&& <ReadBoundary[^\n]*/)?.[0] ?? "";
  assert.match(mount, /example\s*===\s*"archive"/);
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-010.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Bind each displayed scenario to an appropriate immutable stale/partial observation and explain the coverage at the field level, or withhold the ordinary archive in the affected scenario. Add assertions pairing the banner with observation metadata, not just visibility.
