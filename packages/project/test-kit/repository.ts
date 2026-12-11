/** Development-only contract for the versioned repository port. No driver. */
import assert from "node:assert/strict";
import type { Repository } from "../src/repository.js";

export interface SyntheticRepositoryRecord {
  readonly synthetic: true;
  readonly id: string;
  readonly facts: { units: bigint; decimalText: string; observation: { status: "unknown" | "unavailable" } };
}

/** Factories must open an isolated empty namespace. Durable implementations
 * supply a fresh-handle reopen callback for that same namespace. */
export interface ProjectRepositoryAdapter {
  open(clock: () => string): Repository<SyntheticRepositoryRecord>;
  reopen?(clock: () => string): Repository<SyntheticRepositoryRecord>;
}

const initialTime = "2026-01-02T00:00:00Z";
const laterTime = "2026-01-01T00:00:00.001Z";
const units = 10n ** 80n + 1n;
function record(id: string, status: "unknown" | "unavailable"): SyntheticRepositoryRecord {
  return { synthetic: true, id, facts: { units, decimalText: units.toString(), observation: { status } } };
}

export function projectRepositoryContract(adapter: ProjectRepositoryAdapter): void {
  let now = initialTime;
  const clock = () => now;
  let repo = adapter.open(clock);
  const a = record("synthetic-z:雪", "unknown");
  const b = record("synthetic-a", "unavailable");
  assert.deepEqual(repo.all(), []);
  assert.deepEqual(repo.history(a.id), []);
  assert.equal(repo.get(a.id), undefined);
  assert.throws(() => repo.append(a, 1), { name: "VersionConflictError" });

  const expectedA = { id: a.id, version: 1, revisionId: JSON.stringify([a.id, 1]),
    recordedAt: initialTime, value: structuredClone(a) };
  const first = repo.append(a, 0);
  assert.deepEqual(first, expectedA);
  const expectedB = { id: b.id, version: 1, revisionId: JSON.stringify([b.id, 1]),
    recordedAt: initialTime, value: structuredClone(b) };
  assert.deepEqual(repo.append(b, 0), expectedB);

  // These mutations are only caller-side; the stored records must be detached.
  a.facts.units = 0n;
  first.value.facts.observation.status = "unavailable";
  repo.get(expectedA.id)!.value.facts.decimalText = "0";
  repo.all()[1].value.facts.units = -1n;
  assert.deepEqual(repo.history(expectedA.id), [expectedA]);
  assert.deepEqual(repo.all(), [expectedA, expectedB]);

  repo = adapter.reopen?.(clock) ?? repo;
  assert.deepEqual(repo.all(), [expectedA, expectedB]);
  assert.throws(() => repo.append(expectedA.value, 0), { name: "VersionConflictError" });
  assert.throws(() => repo.append(a, 2), { name: "VersionConflictError" });
  assert.throws(() => repo.append({ ...a, facts: { ...a.facts, invalid: undefined } } as SyntheticRepositoryRecord, 1));
  assert.deepEqual(repo.all(), [expectedA, expectedB]);

  now = laterTime; // clocks do not define insertion order
  const nextInput = record(expectedA.id, "unavailable");
  const expectedNext = { id: a.id, version: 2, revisionId: JSON.stringify([a.id, 2]),
    recordedAt: laterTime, value: nextInput };
  assert.deepEqual(repo.append(nextInput, 1), expectedNext);
  repo.history(a.id)[0].value.facts.observation.status = "unavailable";
  assert.deepEqual(repo.history(a.id), [expectedA, expectedNext]);
  assert.deepEqual(repo.all(), [expectedNext, expectedB]);
  repo = adapter.reopen?.(clock) ?? repo;
  assert.deepEqual(repo.get(a.id), expectedNext);
  assert.deepEqual(repo.history(a.id), [expectedA, expectedNext]);
  assert.deepEqual(repo.all(), [expectedNext, expectedB]);
}
