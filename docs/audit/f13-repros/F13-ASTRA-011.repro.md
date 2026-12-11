# F13-ASTRA-011 · Synthetic terms acceptance receipts lack explicit lane metadata

**NON-EXECUTED** defensive regression specification. Profile `test`; static inspection or existing labelled synthetic fixtures only. Non-money-moving. Expected to fail at review head `10197c7` by source inspection; not an observed test result. The Markdown is not discovered or compiled by any workspace suite.

Benign in-memory acceptance receipt shape check using deterministic fictional terms, no consent or external authority. Metadata only.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { SyntheticTermsReview } from "./packages/frontier-compliance/dist/src/review.js";

test("terms rehearsal receipt identifies its synthetic profile", () => {
  const review = new SyntheticTermsReview(() => 0n);
  const terms = { scope: "synthetic scope", version: "fixture", hash: "a".repeat(64) };
  const receipt = review.accept("synthetic subject", terms, terms);
  assert.equal(receipt.synthetic, true);
  assert.equal(receipt.profile, "test");
});
```

Manual command from the built workspace root (not run in A21b-1):

```sh
sed -n '/^```js$/,/^```$/p' docs/audit/f13-repros/F13-ASTRA-011.repro.md | sed '1d;$d' | BARK_FRONTIER_PROFILE=test node --input-type=module -
```

Acceptance criterion: Make synthetic=true and profile=test part of the immutable receipt contract. Verify them in any persistence or downstream consumption; do not infer legal approval from this type or from a fixture acceptance.
