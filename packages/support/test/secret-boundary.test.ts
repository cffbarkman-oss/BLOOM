import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileCaseRepository, inMemoryCaseRepository, replayCase, SecretInputError } from "../src/index.js";
import type { CaseEntry, CaseRepository } from "../src/index.js";
import { fileJournal } from "../src/repository.js";
import { baseEntry, clock, opening } from "./fixtures/case.synthetic.js";

// A header marker only, never PEM data or an actual credential.
const syntheticHeader = "-----BEGIN PRIVATE KEY-----";
const rejected = {
  ...baseEntry, id: "entry-rejected", type: "note", text: syntheticHeader,
} as const satisfies CaseEntry;
function assertRejected(repo: CaseRepository): void {
  const assertNotEchoed = (error: unknown) => {
    assert.ok(error instanceof SecretInputError);
    assert.equal(String(error).includes(syntheticHeader), false);
    assert.equal(error.cause, undefined);
    return true;
  };
  repo.append(opening, 0);
  assert.throws(() => repo.append(rejected, 1), assertNotEchoed);
  const nested: CaseEntry = { ...baseEntry, id: "entry-ref", type: "reference-linked",
    reference: { kind: "receipt", id: syntheticHeader } };
  assert.throws(() => repo.append(nested, 1), assertNotEchoed);
  assert.throws(() => repo.append({ ...rejected, id: syntheticHeader, text: "Synthetic note." }, 1), assertNotEchoed);
  assert.throws(() => replayCase([opening, rejected]), assertNotEchoed);
  assert.deepEqual(repo.history(opening.caseId), [opening]);
}

test("secret rejection precedes any memory repository write or replay", () => {
  assertRejected(inMemoryCaseRepository(clock));
});

test("file journal never persists rejected input and rejects a contaminated legacy log without echo", () => {
  const dir = mkdtempSync(join(tmpdir(), "support-secrets-"));
  try {
    const path = join(dir, "case.synthetic.jsonl");
    const repo = fileCaseRepository(path, clock);
    assertRejected(repo);
    const initial = readFileSync(path);
    assert.equal(initial.includes(Buffer.from(syntheticHeader)), false);
    assert.throws(() => repo.append(rejected, 1), SecretInputError);
    assert.deepEqual(readFileSync(path), initial);
    assert.deepEqual(fileCaseRepository(path, clock).history(opening.caseId), [opening]);

    // Simulate an imported legacy journal using only the inert header marker.
    const contaminated = join(dir, "legacy.synthetic.jsonl");
    const legacy = fileJournal<CaseEntry>(contaminated, clock);
    legacy.append(opening, 0);
    legacy.append(rejected, 1);
    assert.throws(() => fileCaseRepository(contaminated, clock), error => {
      assert.ok(error instanceof Error);
      assert.equal(String(error).includes(syntheticHeader), false);
      assert.equal(error.cause, undefined);
      return true;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
