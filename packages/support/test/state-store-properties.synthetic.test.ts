import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import { InMemoryRepository } from "@bark/project";
import { inMemoryCaseRepository, fileCaseRepository, replayCase } from "../src/index.js";
import type { CaseEntry, CaseRepository, CaseStatus } from "../src/index.js";
import { CaseJournal, fileJournal, memoryJournal } from "../src/repository.js";
import { baseEntry, clock, opening, receipt, evidence } from "./fixtures/case.synthetic.js";

const start = { ...opening, financialImpact: "not-money-related", references: [receipt] } as const;
const generatedEntry = (index: number, change: Partial<CaseEntry> = {}): CaseEntry =>
  ({ ...baseEntry, id: "sample-" + index, type: "note",
    ...(!change.type || change.type === "note" || change.type === "response-recorded" ? { text: "Reviewed." } : {}),
    at: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(), ...change }) as CaseEntry;

test("case replay matches a generated local status and append model", () => {
  const kind = fc.constantFrom("open", "in-progress", "waiting-on-user", "resolved", "note", "response",
    "reference", "correction", "flag", "intent", "classification");
  fc.assert(fc.property(fc.array(kind, { minLength: 1, maxLength: 20 }), actions => {
    const history: CaseEntry[] = [start];
    let status: CaseStatus = "open";
    let refs = 1, corrections = 0, notifications = 0;
    let flag = false;
    let resolved: Extract<CaseEntry, { status: "resolved" }>["resolution"] | undefined;
    for (const [i, action] of actions.entries()) {
      const index = i + 1;
      let next: CaseEntry;
      switch (action) {
        case "open":
        case "in-progress":
        case "waiting-on-user":
          next = generatedEntry(index, { type: "status-changed", status: action });
          status = action;
          resolved = undefined;
          break;
        case "resolved": {
          const resolution = { summary: "Recorded outcome " + i, evidence: [evidence] };
          next = generatedEntry(index, { type: "status-changed", status: "resolved", resolution });
          if (status === "resolved") {
            assert.throws(() => replayCase([...history, next]), /Reopen before replacing/);
            continue;
          }
          status = "resolved";
          resolved = resolution;
          break;
        }
        case "note":
          next = generatedEntry(index);
          break;
        case "response":
          next = generatedEntry(index, { type: "response-recorded" });
          break;
        case "reference":
          next = generatedEntry(index, { type: "reference-linked", reference: { kind: "evidence", id: "ref-" + i } });
          refs++;
          break;
        case "correction":
          next = generatedEntry(index, { type: "correction-recorded",
            correction: { id: "correction-" + i, kind: "record-correction", target: receipt, reason: "Record fix.", evidence: [evidence] } });
          corrections++;
          break;
        case "flag":
          next = generatedEntry(index, { type: "compliance-review-required" });
          flag = true;
          break;
        case "intent":
          next = generatedEntry(index, { type: "notification-intended",
            notification: { recipientId: "account-demo", templateId: "update-demo" } });
          notifications++;
          break;
        case "classification":
          next = generatedEntry(index, { type: "financial-impact-recorded", financialImpact: "not-money-related" });
          break;
      }
      history.push(next);
      const before = structuredClone(history);
      const result = replayCase(history);
      assert.equal(result.status, status);
      assert.equal(result.version, history.length);
      assert.equal(result.updatedAt, next.at);
      assert.equal(result.references.length, refs);
      assert.equal(result.corrections.length, corrections);
      assert.equal(result.intendedNotifications.length, notifications);
      assert.deepEqual(result.flags, flag ? ["compliance-review-required"] : []);
      assert.deepEqual(result.status === "resolved" ? result.resolution : undefined, resolved);
      assert.deepEqual(history, before);
      assert.deepEqual(result, replayCase(history));
    }
  }), { seed: 501020, numRuns: 200 });
});

test("case replay rejects duplicate entry/reference identities and chronology defects", () => {
  fc.assert(fc.property(fc.integer({ min: 2, max: 86400 }), fc.nat(), (later, suffix) => {
    const note = generatedEntry(later, { id: "note-" + suffix });
    const prefix = [start, note];
    assert.throws(() => replayCase([...prefix, { ...note }]), /Duplicate case entry/);
    assert.throws(() => replayCase([...prefix, generatedEntry(later - 1)]), /backwards/);
    assert.throws(() => replayCase([start, { ...note, caseId: "other-case" }]), /another case/);
    assert.throws(() => replayCase([{ ...start, references: [receipt, receipt] }]), /Duplicate case reference/);
    const linked = { ...baseEntry, at: note.at, id: "linked-" + suffix, type: "reference-linked", reference: receipt } as const;
    assert.throws(() => replayCase([...prefix, linked]), /Duplicate case reference/);
    assert.throws(() => replayCase([]), /Case history is empty/);
  }), { seed: 501021, numRuns: 200 });
});

function publicContract(repo: CaseRepository, samples: readonly number[]): void {
  assert.equal(repo.get(start.caseId), undefined);
  assert.deepEqual(repo.history(start.caseId), []);
  assert.deepEqual(repo.all(), []);
  repo.append(start, 0);
  const expected: CaseEntry[] = [start];
  for (const [i, sample] of samples.entries()) {
    const entry = { ...generatedEntry(i + 1), text: "Note-" + sample } as Extract<CaseEntry, { type: "note" }>;
    assert.deepEqual(repo.append(entry, expected.length), replayCase([...expected, entry]));
    expected.push(structuredClone(entry));
    (entry as { text: string }).text = "Not stored.";
    const history = repo.history(start.caseId);
    (history.at(-1)! as { text: string }).text = "Detached.";
    assert.throws(() => repo.append(entry, expected.length - 1), /version conflict/);
    assert.deepEqual(repo.history(start.caseId), expected);
    assert.deepEqual(repo.get(start.caseId), replayCase(expected));
  }
  const other = { ...start, caseId: "other-case" };
  repo.append(other, 0);
  assert.deepEqual(repo.all(), [replayCase(expected), replayCase([other])]);
}

test("generated public memory repository appends isolate snapshots and enforce optimistic versions", () => {
  fc.assert(fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 5 }), samples => {
    publicContract(inMemoryCaseRepository(clock), samples);
  }), { seed: 501022, numRuns: 200 });
});

test("generated file repository reopens exactly and refuses damaged journals", () => {
  fc.assert(fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 5 }), samples => {
    const dir = mkdtempSync(join(tmpdir(), "support-property-"));
    try {
      const path = join(dir, "case.synthetic.jsonl");
      const repo = fileCaseRepository(path, clock);
      publicContract(repo, samples);
      const bytes = readFileSync(path);
      const reopened = fileCaseRepository(path, clock);
      assert.deepEqual(reopened.all(), repo.all());
      assert.deepEqual(reopened.history(start.caseId), repo.history(start.caseId));
      assert.deepEqual(readFileSync(path), bytes);
      for (const malformed of [bytes.subarray(0, bytes.length - 1), Buffer.concat([bytes, Buffer.from("{\n")])]) {
        writeFileSync(path, malformed);
        assert.throws(() => fileCaseRepository(path, clock), error => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, "Unable to open support journal");
          assert.equal(error.cause, undefined);
          return true;
        });
        assert.deepEqual(readFileSync(path), malformed);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }), { seed: 501023, numRuns: 200 });
});

interface Entry {
  readonly caseId: string;
  readonly id: string;
  readonly synthetic: true;
  note: string;
}
function journalContract(journal: CaseJournal<Entry>, samples: readonly number[]): void {
  const expected: Entry[] = [];
  const caseId = "case-synthetic";
  for (const [i, sample] of samples.entries()) {
    const entry: Entry = { synthetic: true, id: "entry-" + i, caseId, note: "Note-" + sample };
    journal.append(entry, i);
    expected.push({ ...entry });
    entry.note = "Mutated";
    assert.throws(() => journal.append(entry, i), /Version conflict/);
    journal.history(caseId)[i].note = "Detached";
    assert.deepEqual(journal.history(caseId), expected);
  }
  assert.deepEqual(journal.caseIds(), [caseId]);
}

test("generated internal journal contract holds in memory and single-owner file storage", () => {
  fc.assert(fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 5 }), samples => {
    const dir = mkdtempSync(join(tmpdir(), "support-journal-property-"));
    try {
      const path = join(dir, "journal.synthetic.jsonl");
      const memory = memoryJournal<Entry>(clock);
      const file = fileJournal<Entry>(path, clock);
      journalContract(memory, samples);
      journalContract(file, samples);
      const reopened = fileJournal<Entry>(path, clock);
      assert.deepEqual(reopened.caseIds(), memory.caseIds());
      assert.deepEqual(reopened.history("case-synthetic"), memory.history("case-synthetic"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }), { seed: 501024, numRuns: 200 });
});

test("case journal refuses inconsistent supplied repository metadata", () => {
  fc.assert(fc.property(fc.nat(), suffix => {
    const records = new InMemoryRepository<{ id: string; entry: Entry }>(clock);
    records.append({ id: "case-demo", entry: { synthetic: true, caseId: "other-" + suffix, id: "entry-demo", note: "Reviewed." } }, 0);
    const journal = new CaseJournal<Entry>(records);
    assert.throws(() => journal.history("case-demo"), /Invalid case journal/);
  }), { seed: 501026, numRuns: 200 });
});

test("competing appends to one support repository owner permit one optimistic winner", async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 2, max: 6 }), async count => {
    const dir = mkdtempSync(join(tmpdir(), "support-competing-"));
    try {
      const path = join(dir, "competition.synthetic.jsonl");
      // The file repository is explicitly single-owner; competing caller tasks
      // share that owner, not unsupported independent file handles.
      for (const repo of [inMemoryCaseRepository(clock), fileCaseRepository(path, clock)]) {
        repo.append(start, 0);
        const results = await Promise.allSettled(Array.from({ length: count }, (_, i) =>
          Promise.resolve().then(() => repo.append(generatedEntry(i + 1), 1))));
        assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
        assert.equal(results.filter(item => item.status === "rejected").length, count - 1);
        assert.equal(repo.history(start.caseId).length, 2);
        assert.deepEqual(repo.get(start.caseId), replayCase(repo.history(start.caseId)));
      }
      assert.equal(fileCaseRepository(path, clock).history(start.caseId).length, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }), { seed: 501025, numRuns: 200 });
});
