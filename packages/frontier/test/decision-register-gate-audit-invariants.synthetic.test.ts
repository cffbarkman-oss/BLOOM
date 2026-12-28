import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { evaluateOwnerDecision, parseDecisionRegister } from "../src/decision.js";
import { summarizeFrontierDecisionGates } from "../src/decision-gate-audit.js";
import { FrontierPendingError, isAnswered } from "../src/index.js";
import type { OwnerDecision } from "../src/index.js";

const current = {
  question: "Q17", status: "answered", source: "synthetic revision",
  answeredOn: "2024-02-29", decisionId: "synthetic-v2", fenceRelease: false, note: "partial answer",
} as const;
const historical = {
  question: "N9", status: "answered", source: "synthetic archive",
  answeredOn: "1900-02-28", decisionId: "synthetic-archive", fenceRelease: false,
} as const;
const open = [
  "Q01", "Q02", "Q03", "Q04", "Q05", "Q06", "Q07", "Q08",
  "Q09", "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Q16",
  "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8",
] as const;

function register(first: unknown = { ...current }, last: unknown = { ...historical }) {
  const pending = open.map(question => ({
    question, status: "unanswered", source: null, answeredOn: null, fenceRelease: false,
  }));
  return { decisions: [first, ...pending, last] };
}

const invalid = { name: "Error", message: "Invalid owner decision register" };
const unanswered = "unanswered or unknown question";
const mismatch = "expected decision ID missing or mismatched";
const review = "independent review (G6) and implementation authorization required";

// Each fixture gets a fresh module instance. Only its own input import is replaced.
type Readers = {
  decision: typeof import("../src/decision.js");
  registry: typeof import("../src/registry.js");
};
let instance = 0;
async function withText<K extends keyof Readers>(kind: K, text: string): Promise<Readers[K]> {
  const target = import.meta.resolve(`../src/${kind}.js`) + "?synthetic=" + ++instance;
  const input = import.meta.resolve(kind === "decision" ? "../src/decisions.json" : "../../../../docs/frontier-todos.md");
  const fixture = `export function readFileSync(file, encoding) {
    if (file.href !== ${JSON.stringify(input)} || encoding !== "utf8") throw new Error("Unexpected fixture request");
    return ${JSON.stringify(text)};
  }`;
  let bound = false;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "node:fs" && context.parentURL === target) {
        bound = true;
        return { url: "data:text/javascript," + encodeURIComponent(fixture), shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  try {
    const reader = await import(target) as Readers[K];
    assert.ok(bound, "Refusing to call a reader without its synthetic input");
    return reader;
  } finally {
    hooks.deregister();
  }
}

test("parsing preserves caller order and detaches each row", () => {
  const input = register();
  const expected = structuredClone(input);
  const parsed = parseDecisionRegister(input);
  assert.deepEqual(parsed, expected);
  assert.deepEqual(parseDecisionRegister(input), expected);
  assert.deepEqual(input, expected);
  for (const [index, row] of parsed.decisions.entries()) {
    assert.notEqual(row, input.decisions[index], row.question);
  }
});

test("calendar dates reject century rollovers and timestamp coercion", () => {
  for (const answeredOn of ["1900-02-29", "2024-04-31", "2024-2-29", "2024-02-29T00:00:00Z", "2024-02-29 "]) {
    assert.throws(() => parseDecisionRegister(register({ ...current, answeredOn })), invalid, answeredOn);
  }
});

test("inherited evidence fails even with the right field count", () => {
  const { decisionId, ...rest } = current;
  const forged = Object.assign(Object.create({ decisionId }), rest, { alias: decisionId });
  assert.throws(() => parseDecisionRegister(register(forged)), invalid);
  const envelope = Object.assign(Object.create(register()), { alias: [] });
  assert.throws(() => parseDecisionRegister(envelope), invalid);
});

test("conflicting statuses for one question reject either row order", () => {
  const conflict = register({ ...current, question: "N1" });
  assert.throws(() => parseDecisionRegister(conflict), invalid);
  assert.throws(() => parseDecisionRegister({ decisions: conflict.decisions.reverse() }), invalid);
});

test("a reused ID across Q and N blocks even unrelated gates", () => {
  const collision = register(current, { ...historical, decisionId: current.decisionId });
  assert.throws(() => parseDecisionRegister(collision), invalid);
  const audit = summarizeFrontierDecisionGates(collision, ["Q99", "Q17", "N1"], { Q17: current.decisionId });
  assert.equal(audit.register, "invalid");
  assert.deepEqual(audit.unavailable, ["N1", "Q17", "Q99"]);
  assert.deepEqual(audit.blocking, ["N1", "Q17", "Q99"]);
  assert.deepEqual([audit.answered, audit.pending, audit.missing], [[], [], []]);
  assert.deepEqual(audit.gates.map(row => [row.reason, row.recordedDecisionId, row.answeredOn]), [
    ["invalid decision register", null, null],
    ["invalid decision register", null, null],
    ["invalid decision register", null, null],
  ]);
  assert.equal(audit.readyForReview, false);
  assert.equal(audit.fenceRelease, false);
});

type Question = OwnerDecision["question"];
const site = "synthetic.gate";
function expectDenial(action: () => void, question: Question, reason: string) {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof FrontierPendingError);
    assert.equal(error.site, site);
    assert.equal(error.question, question);
    assert.equal(error.item, undefined);
    assert.equal(error.message, `Owner decision ${question} pending: ${reason}`);
    return true;
  });
}

async function checkFences(input: unknown, cases: readonly [Question, string, string][]) {
  // Keep the dynamic fixture's fence visible to the static call inventory.
  const { requireOwnerDecision }: Readers["decision"] = await withText("decision", JSON.stringify(input));
  for (const [question, pin, reason] of cases) {
    expectDenial(() => evaluateOwnerDecision(input, question, site, pin), question, reason);
    expectDenial(() => requireOwnerDecision(question, site, pin), question, reason);
  }
}

test("pending and unknown questions cannot borrow a live pin", async () => {
  const input = register();
  const pending = parseDecisionRegister(input).decisions.find(row => row.question === "N1");
  assert.ok(pending);
  assert.equal(isAnswered(pending), false);
  await checkFences(input, [
    ["N1", current.decisionId, unanswered],
    ["Q99" as Question, current.decisionId, unanswered],
    ["" as Question, current.decisionId, unanswered],
  ]);
});

test("expired and unsupported statuses invalidate the entire register", async () => {
  for (const status of ["expired", "pending", "ANSWERED", ""]) {
    const row = { ...current, status };
    assert.equal(isAnswered(row as OwnerDecision), false, status);
    const input = register(row);
    assert.throws(() => parseDecisionRegister(input), invalid, status);
    await checkFences(input, [["N9", historical.decisionId, "invalid decision register"]]);
  }
});

test("status alone cannot authorize malformed IDs or expiry extensions", async () => {
  // isAnswered only inspects status. The schema has no expiry field.
  for (const row of [
    { ...current, decisionId: "" },
    { ...current, decisionId: " \t" },
    { ...current, decisionId: " synthetic-v2" },
    { ...current, decisionId: "synthetic-v2\u00a0" },
    { ...current, expiresOn: "2024-03-01" },
  ]) {
    assert.equal(isAnswered(row), true);
    const input = register(row);
    assert.throws(() => parseDecisionRegister(input), invalid);
    await checkFences(input, [["Q17", row.decisionId, "invalid decision register"]]);
  }
});

test("both fences reject superseded, blank and foreign pins", async () => {
  await checkFences(register(), [
    ["Q17", "synthetic-v1", mismatch],
    ["Q17", "", mismatch],
    ["Q17", " \t", mismatch],
    ["Q17", historical.decisionId, mismatch],
    ["Q17", "synthetic-unknown", mismatch],
    ["Q17", current.decisionId + " ", mismatch],
  ]);
});

test("a revised answer requires repinning and still denies release", async () => {
  const previous = { ...current, decisionId: "synthetic-v1", answeredOn: "2024-02-28" };
  const oldPins = { Q17: previous.decisionId, N9: historical.decisionId };
  const required = ["Q17", "N9"];
  // answeredOn is historical evidence. There is no age cutoff.
  const before = summarizeFrontierDecisionGates(register(previous), required, oldPins);
  assert.equal(before.readyForReview, true);
  assert.equal(before.fenceRelease, false);
  const stale = summarizeFrontierDecisionGates(register(), required, oldPins);
  assert.deepEqual(stale.answered, ["N9", "Q17"]);
  assert.deepEqual(stale.blocking, ["Q17"]);
  assert.equal(stale.readyForReview, false);
  assert.deepEqual(stale.gates[1], {
    gateId: "Q17", status: "answered", blocking: true, reason: mismatch,
    expectedDecisionId: previous.decisionId, recordedDecisionId: current.decisionId, answeredOn: current.answeredOn,
  });
  const updated = summarizeFrontierDecisionGates(register(), required, { ...oldPins, Q17: current.decisionId });
  assert.deepEqual(updated.blocking, []);
  assert.equal(updated.readyForReview, true);
  assert.equal(updated.fenceRelease, false);
  await checkFences(register(), [["Q17", current.decisionId, review], ["N9", historical.decisionId, review]]);
});

test("mixed audits ignore register, requirement and pin ordering", () => {
  const input = register();
  const required = ["Q2", "N9", "Q17", "N1", "N10", "Q17", "N10", "n9"];
  const pins = { Q17: "synthetic-v1", N9: historical.decisionId };
  const audit = summarizeFrontierDecisionGates(input, required, pins);
  assert.equal(audit.register, "valid");
  assert.deepEqual(audit.gates.map(row => [row.gateId, row.status, row.blocking, row.reason]), [
    ["N1", "pending", true, unanswered],
    ["N10", "missing", true, unanswered],
    ["N9", "answered", false, review],
    ["Q17", "answered", true, mismatch],
    ["Q2", "missing", true, unanswered],
    ["n9", "missing", true, unanswered],
  ]);
  assert.deepEqual(audit.answered, ["N9", "Q17"]);
  assert.deepEqual(audit.pending, ["N1"]);
  assert.deepEqual(audit.missing, ["N10", "Q2", "n9"]);
  assert.deepEqual(audit.unavailable, []);
  assert.deepEqual(audit.blocking, ["N1", "N10", "Q17", "Q2", "n9"]);
  assert.equal(audit.readyForReview, false);
  assert.equal(audit.fenceRelease, false);
  assert.deepEqual(summarizeFrontierDecisionGates({ decisions: input.decisions.reverse() },
    required.reverse(), { N9: pins.N9, Q17: pins.Q17 }), audit);
});

const header = "# Synthetic registry\n\n| Source | Symbol | FRONTIER-WORK item | Question(s) |\n| --- | --- | --- | --- |\n";
const first = "| [z.ts](../z.ts) | Outer &gt; &lt;T&gt; &#124; &#96;x&#96; &amp;lt; #2 | [F17: Review](review.md) | Q17, N9 |";
const second = "| [b.ts](../b.ts) | run | [F1: Start](start.md) | Q01 |";

test("registry preserves row order and reverses symbol escaping exactly once", async () => {
  const { readFrontierRegistry } = await withText("registry", header + first + "\n" + second);
  assert.deepEqual(readFrontierRegistry(), [
    { site: "z.ts > Outer > <T> | `x` &lt; #2", item: "F17", title: "Review", design: "review.md", questions: "Q17, N9" },
    { site: "b.ts > run", item: "F1", title: "Start", design: "start.md", questions: "Q01" },
  ]);
});

test("a valid row cannot compensate for a damaged registry header", async () => {
  const { readFrontierRegistry } = await withText("registry", header.replace("Question(s)", "Questions") + first);
  assert.throws(readFrontierRegistry, { name: "Error", message: "Invalid frontier registry header" });
});

test("a mismatched source link invalidates all preceding rows", async () => {
  const forged = second.replace("../b.ts", "../other.ts");
  const { readFrontierRegistry } = await withText("registry", header + first + "\n" + forged);
  assert.throws(readFrontierRegistry, { name: "Error", message: "Invalid frontier registry row" });
});

test("registry rejects noncanonical items and broken columns", async () => {
  for (const bad of [
    second.replace("F1:", "F0:"),
    second.replace("F1:", "F01:"),
    second.replace("F1:", "F18:"),
    second.replace("run", "run | extra"),
    second.replace("start.md", ""),
    second.replace("Q01", ""),
  ]) {
    const { readFrontierRegistry } = await withText("registry", header + bad);
    assert.throws(readFrontierRegistry, { name: "Error", message: "Invalid frontier registry row" }, bad);
  }
});

test("registry treats questions as text and preserves repeated sites", async () => {
  // The reader checks row syntax only. Duplicate sites and unknown questions survive.
  const row = second.replace("Q01", "Q99");
  const { readFrontierRegistry } = await withText("registry", header + second + "\n" + row);
  assert.deepEqual(readFrontierRegistry().map(entry => [entry.site, entry.questions]), [
    ["b.ts > run", "Q01"], ["b.ts > run", "Q99"],
  ]);
});

test("an unlinked source cell is silently omitted", async () => {
  // Only lines starting with "| [" reach row validation today.
  const unlinked = second.replace("[b.ts](../b.ts)", "b.ts");
  const { readFrontierRegistry } = await withText("registry", header + unlinked);
  assert.deepEqual(readFrontierRegistry(), []);
});
