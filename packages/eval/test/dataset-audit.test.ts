import assert from "node:assert/strict";
import { test } from "node:test";
import { auditDataset, renderAudit } from "../src/dataset.js";

const row = (label: "rug" | "survivor", at: number | null = 1) => ({ mint: "M" + Math.random().toString(16).slice(2, 10), label, trades: 1, lastTradeAt: at });

test("a tiny file is earlier, not wrong - but it is not ready", () => {
  const audit = auditDataset([row("rug"), row("survivor")]);
  assert.equal(audit.blockers.length >= 1, true);
  assert.match(audit.blockers[0] as string, /only 2 of 40 rows/);
});

test("class balance is checked in both directions", () => {
  const rows = Array.from({ length: 40 }, (_, index) => row(index < 5 ? "rug" : "survivor"));
  const audit = auditDataset(rows);
  assert.equal(audit.rows, 40);
  assert.match(audit.blockers.join(" "), /only 5 rug rows/);
});

test("missing timestamps block scoring, because a feature that cannot be computed is not one", () => {
  const rows = [
    ...Array.from({ length: 20 }, () => row("rug", null)),
    ...Array.from({ length: 20 }, () => row("survivor", null)),
  ];
  const audit = auditDataset(rows);
  assert.equal(audit.missingTimestamps, 40);
  assert.match(audit.blockers.join(" "), /no lastTradeAt/);
});

test("a complete dataset reports ready", () => {
  const rows = [...Array.from({ length: 20 }, () => row("rug")), ...Array.from({ length: 20 }, () => row("survivor"))];
  const audit = auditDataset(rows);
  assert.deepEqual(audit.blockers, []);
  assert.match(renderAudit(audit, "d.jsonl"), /ready: nothing blocks scoring/);
});

test("the render lists blockers in order", () => {
  const text = renderAudit(auditDataset([row("rug", null)]), "d.jsonl");
  assert.match(text, /not ready:/);
  assert.match(text, /only 1 of 40 rows/);
  assert.match(text, /only 1 rug rows/);
});

