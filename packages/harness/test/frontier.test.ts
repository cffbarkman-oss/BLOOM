import assert from "node:assert/strict";
import test from "node:test";
import { FrontierPendingError, isFrontierPending } from "@bark/frontier";
import { NotImplementedError as CurvePending } from "@bark/curve";
import { NotImplementedError as QuotePending } from "@bark/quote";
import { NotImplementedError as LifecyclePending } from "@bark/lifecycle";
import { NotImplementedError as LedgerPending } from "@bark/ledger";
import { NotImplementedError as SupportPending } from "@bark/support";
import { NotImplementedError as PaperPending } from "@bark/paper";

test("all six legacy exports are the same class, including cross-package instanceof", () => {
  const aliases = [CurvePending, QuotePending, LifecyclePending, LedgerPending, SupportPending, PaperPending];
  for (const Alias of aliases) {
    assert.equal(Alias, FrontierPendingError);
    const error = new Alias("F3", "synthetic-cross-package");
    assert.ok(isFrontierPending(error));
    for (const OtherAlias of aliases) {
      assert.ok(error instanceof OtherAlias);
    }
  }
});
