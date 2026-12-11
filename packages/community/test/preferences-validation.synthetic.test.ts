import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository } from "@bark/project";
import { PreferenceStore } from "../src/preferences.js";

const clock = () => "2026-01-01T00:00:00.000Z";
const fixture = {
  synthetic: true,
  row: {
    id: JSON.stringify(["synthetic-owner", "synthetic-target", "mute"]),
    ownerId: "synthetic-owner",
    targetId: "synthetic-target",
    kind: "mute",
    enabled: false,
  },
} as const;

test("private preference reload fails closed on corrupt domain rows, including superseded revisions", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-preference-validation-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const valid = fixture.row;
  const { enabled: _missing, ...missingEnabled } = valid;
  const malformed = [
    { ...valid, enabled: "false" },
    { ...valid, enabled: 1 },
    missingEnabled,
    { ...valid, kind: "other", id: JSON.stringify([valid.ownerId, valid.targetId, "other"]) },
    { ...valid, ownerId: "", id: JSON.stringify(["", valid.targetId, valid.kind]) },
    { ...valid, targetId: " ", id: JSON.stringify([valid.ownerId, " ", valid.kind]) },
    { ...valid, targetId: "x".repeat(257), id: JSON.stringify([valid.ownerId, "x".repeat(257), valid.kind]) },
    { ...valid, targetId: valid.ownerId, id: JSON.stringify([valid.ownerId, valid.ownerId, valid.kind]) },
    { ...valid, id: "synthetic-mismatched-id" },
    { ...valid, extra: null },
  ];
  for (const [index, row] of malformed.entries()) {
    const path = join(dir, `malformed-${index}.synthetic.jsonl`);
    const repo = new FileRepository<{ id: string }>(path, clock);
    repo.append(row, 0);
    // A valid subsequent record at the same stable ID does not erase a corrupt
    // superseded revision. Identity-specific malformed records are tested separately.
    if (row.id === valid.id) repo.append(valid, 1);
    const before = readFileSync(path);
    assert.throws(() => PreferenceStore.file(path, clock), {
      message: "Invalid private preference record",
    });
    assert.deepEqual(readFileSync(path), before);
  }
});
