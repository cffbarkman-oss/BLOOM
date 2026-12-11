import assert from "node:assert/strict";
import { test } from "node:test";
import { auditDataset, renderAudit } from "../src/dataset.js";

let nextMint = 0;
const row = (label: "rug" | "survivor", at: number | null = 1) => ({ mint: "M" + nextMint++, label, trades: 1, lastTradeAt: at });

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

test("invalid rows cannot contribute to readiness or class balance", () => {
  const rows = [...Array.from({ length: 20 }, () => row("rug")), ...Array.from({ length: 20 }, () => row("survivor"))];
  const valid = row("survivor");
  const invalid = [
    { ...valid, label: "unclear" },
    { ...valid, label: "unknown" },
    { label: valid.label, trades: 1, lastTradeAt: 1 },
    { mint: valid.mint, trades: 1, lastTradeAt: 1 },
    { mint: valid.mint, label: valid.label, lastTradeAt: 1 },
    { mint: valid.mint, label: valid.label, trades: 1 },
    { ...valid, mint: "" },
    { ...valid, trades: "1" },
    { ...valid, trades: 0 },
    { ...valid, trades: 1.5 },
    { ...valid, trades: Number.MAX_SAFE_INTEGER + 1 },
    { ...valid, lastTradeAt: "1" },
    { ...valid, lastTradeAt: Infinity },
    {},
    [],
    "survivor",
    null,
  ];
  for (const candidate of invalid) {
    const audit = auditDataset([...rows, candidate]);
    assert.equal(audit.rows, 40);
    assert.equal(audit.rug, 20);
    assert.equal(audit.survivor, 20);
    assert.equal(audit.missingTimestamps, 0);
    assert.equal(audit.blockers.length, 1);
    assert.match(audit.blockers[0] as string, /1 malformed row\(s\)/);
  }
});

test("the render lists blockers in order", () => {
  const text = renderAudit(auditDataset([row("rug", null)]), "d.jsonl");
  assert.match(text, /not ready:/);
  assert.match(text, /only 1 of 40 rows/);
  assert.match(text, /only 1 rug rows/);
});


test("AUD-034: duplicate or conflicting units cannot satisfy readiness", () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ mint: "same-mint", label: i < 20 ? "rug" : "survivor", trades: 1, lastTradeAt: 1 }));
  const audit = auditDataset(rows);
  assert.equal(audit.rows, 0);
  assert.equal(audit.rug, 0);
  assert.equal(audit.survivor, 0);
  assert.match(audit.blockers.join(" "), /duplicate/);
});

test("AUD-034: negative trade timestamps block readiness", () => {
  const audit = auditDataset(Array.from({ length: 40 }, (_, i) => ({ mint: "synthetic-" + i, label: i < 20 ? "rug" : "survivor", trades: 1, lastTradeAt: -1 })));
  assert.equal(audit.rows, 0);
  assert.match(audit.blockers.join(" "), /40 malformed/);
});
