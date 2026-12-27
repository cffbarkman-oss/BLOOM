// Support spec S-2 and S-3 (docs/bark/engineering/support/SPEC.md sections 1.4, 2.2 and 6):
// an AI actor writes notes only, and only a human support agent or reviewer may resolve.
// Money cases stay behind the F10/F15 gate, and only a reviewer may resolve them once it opens.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileCaseRepository, inMemoryCaseRepository, replayCase } from "../src/index.js";
import type { ActorKind, CaseEntry, CaseRole } from "../src/index.js";
import { fileJournal } from "../src/repository.js";
import { mayResolve, validateEntry } from "../src/validate.js";
import { baseEntry, clock, evidence, opening, receipt, reconciliation, resolution } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

const ROLES: readonly CaseRole[] = ["requester", "support-agent", "reviewer", "system"];
const KINDS: readonly (ActorKind | undefined)[] = [undefined, "human", "ai"];
const REFUSED = /Invalid support record/;

function authored(entry: CaseEntry, role: CaseRole, kind: ActorKind | undefined, id = entry.id): CaseEntry {
  const { actorKind: _drop, ...rest } = entry;
  return { ...rest, id, role, ...(kind === undefined ? {} : { actorKind: kind }) } as CaseEntry;
}

// One valid sample per entry type. The Record key type makes the compiler demand every type,
// so a new entry type cannot be added without deciding here whether an AI may write it.
const samples: Record<CaseEntry["type"], readonly CaseEntry[]> = {
  "opened": [opening],
  "note": [{ ...baseEntry, id: "note-1", type: "note", text: "Reviewed." }],
  "response-recorded": [{ ...baseEntry, id: "reply-1", type: "response-recorded", text: "Review started." }],
  "financial-impact-recorded": [{ ...baseEntry, id: "impact-1", type: "financial-impact-recorded", financialImpact: "not-money-related" }],
  "reference-linked": [{ ...baseEntry, id: "link-1", type: "reference-linked", reference: { kind: "evidence", id: "evidence-1" } }],
  "reconciliation-recorded": [{ ...baseEntry, id: "recon-1", type: "reconciliation-recorded",
    observation: { reconciliationId: reconciliation.id, state: "observed", verdict: "matched" } }],
  "status-changed": [
    ...(["open", "in-progress", "waiting-on-user"] as const).map(status =>
      ({ ...baseEntry, id: "status-" + status, type: "status-changed", status }) as const),
    resolution,
  ],
  "correction-recorded": [{ ...baseEntry, id: "correction-1", type: "correction-recorded",
    correction: { id: "correct-1", kind: "record-correction", target: receipt, evidence: [evidence], reason: "Recorded." } }],
  "compensation-recorded": [{ ...baseEntry, id: "compensation-1", type: "compensation-recorded",
    compensation: { id: "compensate-1", paymentInstructionId: paymentFixture.proposed.id, evidence: [evidence], reason: "Recorded." } }],
  "payment-instruction-recorded": [paymentFixture.proposed, paymentFixture.approved, paymentFixture.executed]
    .map((instruction, i) => ({ ...baseEntry, id: "payment-" + i, type: "payment-instruction-recorded", instruction }) as const),
  "compliance-review-required": [{ ...baseEntry, id: "flag-1", type: "compliance-review-required" }],
  "notification-intended": [{ ...baseEntry, id: "notify-1", type: "notification-intended",
    notification: { recipientId: "account-demo", templateId: "template-demo" } }],
};

/** A not-money case whose only reconciliation link is matched, so a permitted resolver succeeds. */
function resolvableCase(): CaseEntry[] {
  return [
    { ...opening, financialImpact: "not-money-related" },
    { ...baseEntry, id: "entry-matched", type: "reconciliation-recorded",
      observation: { reconciliationId: reconciliation.id, state: "observed", verdict: "matched" } },
  ];
}

test("an AI actor is refused for every entry type except note, under every role", () => {
  let refusals = 0;
  for (const [type, entries] of Object.entries(samples)) {
    for (const sample of entries) {
      for (const role of ROLES) {
        // The response-recorded and resolution role rules apply to people too, so the human
        // control only runs where a human in that role would be accepted.
        const humanAccepted = (type !== "response-recorded" || role === "support-agent") &&
          !(type === "status-changed" && sample.type === "status-changed" && sample.status === "resolved" &&
            role !== "support-agent" && role !== "reviewer");
        if (humanAccepted) {
          assert.doesNotThrow(() => validateEntry(authored(sample, role, "human")), `${type} human ${role}`);
          assert.doesNotThrow(() => validateEntry(authored(sample, role, undefined)), `${type} unmarked ${role}`);
        }
        const ai = authored(sample, role, "ai");
        if (type === "note" && role !== "requester") {
          assert.doesNotThrow(() => validateEntry(ai), `note ai ${role}`);
        } else {
          assert.throws(() => validateEntry(ai), REFUSED, `${type} ai ${role}`);
          refusals++;
        }
      }
    }
  }
  // 16 samples of 11 non-note types under 4 roles, plus one requester-posing AI note.
  assert.equal(Object.keys(samples).length, 12);
  assert.equal(refusals, 16 * 4 + 1);
});

test("AI refusals leave the persisted case history untouched, and an AI note replays with its marking", () => {
  const repo = inMemoryCaseRepository(clock);
  const [open, matched] = resolvableCase();
  repo.append(open, 0);
  repo.append(matched, 1);
  const before = repo.history(opening.caseId);
  const attempts: CaseEntry[] = [
    authored(resolution, "support-agent", "ai", "ai-resolve"),
    authored(resolution, "reviewer", "ai", "ai-resolve-reviewer"),
    authored(samples["response-recorded"][0], "support-agent", "ai", "ai-reply"),
    authored(samples["financial-impact-recorded"][0], "support-agent", "ai", "ai-reclassify"),
    authored(samples["status-changed"][0], "support-agent", "ai", "ai-reopen"),
    authored(samples["correction-recorded"][0], "support-agent", "ai", "ai-correct"),
  ];
  for (const attempt of attempts) assert.throws(() => repo.append(attempt, 2), REFUSED, attempt.id);
  assert.deepEqual(repo.history(opening.caseId), before);
  assert.equal(repo.get(opening.caseId)?.status, "open");

  const note = authored(samples.note[0], "support-agent", "ai", "ai-note");
  const record = repo.append(note, 2);
  assert.equal(record.status, "open");
  assert.equal(record.version, 3);
  assert.deepEqual(repo.history(opening.caseId).at(-1), note);
  // The note carries no authority: a human must still resolve the case.
  assert.equal(repo.append(authored(resolution, "support-agent", "human"), 3).status, "resolved");
});

test("resolution of a not-money case is accepted only from a human support agent or a reviewer", () => {
  for (const role of ROLES) {
    for (const kind of KINDS) {
      const attempt = authored(resolution, role, kind);
      const history = resolvableCase();
      const permitted = kind !== "ai" && (role === "support-agent" || role === "reviewer");
      assert.equal(mayResolve(attempt, false), permitted, `${role} ${kind}`);
      const repo = inMemoryCaseRepository(clock);
      history.forEach((entry, i) => repo.append(entry, i));
      if (permitted) {
        assert.equal(repo.append(attempt, 2).status, "resolved", `${role} ${kind}`);
        assert.equal(replayCase([...history, attempt]).status, "resolved");
      } else {
        assert.throws(() => repo.append(attempt, 2), REFUSED, `${role} ${kind}`);
        assert.throws(() => replayCase([...history, attempt]), REFUSED);
        assert.equal(repo.history(opening.caseId).length, 2);
      }
    }
  }
});

test("the money-case resolver rule admits a human reviewer and nobody else", () => {
  for (const role of ROLES) {
    for (const kind of KINDS) {
      assert.equal(mayResolve({ role, ...(kind === undefined ? {} : { actorKind: kind }) }, true),
        role === "reviewer" && kind !== "ai", `${role} ${kind}`);
    }
  }
  // Unknown values from an untyped host fail closed for money and other cases alike.
  for (const moneyCase of [false, true]) {
    for (const actorKind of ["AI", "Human", "", "agent"]) {
      assert.equal(mayResolve({ role: "reviewer", actorKind } as unknown as { role: CaseRole }, moneyCase), false);
    }
    for (const role of ["admin", "Reviewer", "", "support_agent"]) {
      assert.equal(mayResolve({ role } as unknown as { role: CaseRole }, moneyCase), false);
    }
  }
});

test("money cases still refuse every resolver, and the role guard runs before the F10/F15 money gate", () => {
  const matched = resolvableCase()[1];
  const shapes: Record<string, CaseEntry[]> = {
    "opened as money": [opening, matched],
    "reclassified to money": [
      { ...opening, financialImpact: "not-money-related" }, matched,
      { ...baseEntry, id: "impact-money", type: "financial-impact-recorded", financialImpact: "money-related" },
    ],
    // Relabelling a money case as not-money keeps its money history (hasMoneyHistory).
    "relabelled after money": [
      opening, matched,
      { ...baseEntry, id: "impact-relabel", type: "financial-impact-recorded", financialImpact: "not-money-related" },
    ],
    "payment snapshot on a not-money case": [
      { ...opening, financialImpact: "not-money-related" }, matched,
      { ...baseEntry, id: "payment-snapshot", type: "payment-instruction-recorded", instruction: paymentFixture.approved },
    ],
  };
  for (const [name, history] of Object.entries(shapes)) {
    replayCase(history);
    for (const role of ROLES) {
      for (const kind of KINDS) {
        const attempt = authored(resolution, role, kind);
        // If F10/F15 ever opens case.ts, a support agent must still be refused here (S-3).
        const expected = mayResolve(attempt, false) ? /unresolved: frontier-pending \(F10\/F15\)/ : REFUSED;
        assert.throws(() => replayCase([...history, attempt]), expected, `${name} ${role} ${kind}`);
      }
    }
  }
});

test("a malformed actor kind is refused on every entry type", () => {
  const bad: unknown[] = ["AI", "Human", "", "agent", null, undefined, 0, true, ["ai"], { kind: "ai" }];
  for (const entries of Object.values(samples)) {
    for (const sample of entries) {
      for (const actorKind of bad) {
        assert.throws(() => validateEntry({ ...sample, actorKind } as unknown as CaseEntry), REFUSED, String(actorKind));
      }
      // An accessor could report "human" to the check and another value to a later reader, so it is refused.
      const accessor = Object.defineProperty({ ...sample }, "actorKind", { enumerable: true, get: () => "human" });
      assert.throws(() => validateEntry(accessor), REFUSED);
    }
  }
});

test("a stored journal with an AI reply or a requester resolution refuses to open, bytes intact", () => {
  const dir = mkdtempSync(join(tmpdir(), "support-resolution-guard-"));
  try {
    const tampered: Record<string, CaseEntry> = {
      "ai-reply": authored(samples["response-recorded"][0], "support-agent", "ai"),
      "requester-resolution": authored(resolution, "requester", undefined),
      "system-resolution": authored(resolution, "system", "human"),
    };
    for (const [name, entry] of Object.entries(tampered)) {
      const path = join(dir, name + ".synthetic.jsonl");
      const journal = fileJournal<CaseEntry>(path, clock);
      resolvableCase().forEach((item, i) => journal.append(item, i));
      journal.append(entry, 2);
      const bytes = readFileSync(path);
      assert.throws(() => fileCaseRepository(path, clock), /Unable to open support journal/, name);
      assert.deepEqual(readFileSync(path), bytes);
    }
    // Control: the same history resolved by a human support agent opens and replays normally.
    const path = join(dir, "control.synthetic.jsonl");
    const journal = fileJournal<CaseEntry>(path, clock);
    [...resolvableCase(), authored(resolution, "support-agent", "human")].forEach((item, i) => journal.append(item, i));
    assert.equal(fileCaseRepository(path, clock).get(opening.caseId)?.status, "resolved");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
