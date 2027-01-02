import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { evaluateOwnerDecision, parseDecisionRegister, requireOwnerDecision } from "../src/decision.js";
import { FrontierPendingError, isAnswered, readFrontierRegistry } from "../src/index.js";
import type { FrontierItem, FrontierRegistryRow, OwnerDecision } from "../src/index.js";

// Synthetic metadata only: no keys, no signing and no network. This file opens no files itself.
type Question = OwnerDecision["question"];
const questions: readonly Question[] = [
  "Q01", "Q02", "Q03", "Q04", "Q05", "Q06", "Q07", "Q08", "Q09",
  "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Q16", "Q17",
  "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9",
];

const REJECTED = { name: "Error", message: "Invalid owner decision register" };
const INVALID = "invalid decision register";
const UNANSWERED = "unanswered or unknown question";
const MISMATCH = "expected decision ID missing or mismatched";
const REVIEW = "independent review (G6) and implementation authorization required";

type Row = Record<string, unknown>;
const idOf = (question: string) => "synthetic-" + question;
const answeredRow = (question: string): Row => ({
  question, status: "answered", source: "synthetic owner row", answeredOn: "2000-02-29",
  decisionId: idOf(question), fenceRelease: false,
});
const pendingRow = (question: string): Row => ({
  question, status: "unanswered", source: null, answeredOn: null, fenceRelease: false,
});
/** A complete register in which exactly the chosen questions are answered. */
const registerWhere = (chosen: (question: Question) => boolean) =>
  ({ decisions: questions.map(question => chosen(question) ? answeredRow(question) : pendingRow(question)) });
const replaceAt = (rows: readonly Row[], at: number, row: unknown) =>
  ({ decisions: rows.map((current, index) => index === at ? row as Row : current) });

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  return undefined;
}

/**
 * Call the packaged fence, which takes no register argument, and report what it threw and judged.
 * `read` replaces JSON.parse during the call, so tests supply the register in memory.
 */
function packagedFence(question: Question, site: string, pin?: string, read: (text: string) => unknown = JSON.parse) {
  const spy = mock.method(JSON, "parse", read);
  let error: unknown;
  try {
    error = thrownBy(() => requireOwnerDecision(question, site, pin));
  } finally {
    spy.mock.restore();
  }
  assert.equal(spy.mock.callCount(), 1, "the packaged fence reads its register once per call");
  return { error, judged: spy.mock.calls[0]!.result };
}

/** The reason in a denial. A fence that returned, or threw any other error, fails here. */
function reasonOf(error: unknown, question: Question, site: string): string {
  assert.ok(error instanceof FrontierPendingError, `${question} at ${site} was not denied`);
  assert.deepEqual([error.question, error.site, error.item], [question, site, undefined]);
  const prefix = `Owner decision ${question} pending: `;
  assert.ok(error.message.startsWith(prefix), error.message);
  return error.message.slice(prefix.length);
}

/** Both fences on the same register. They must give one answer, and it is always a denial. */
function denialOf(input: unknown, question: string, pin?: string, site = "synthetic.site"): string {
  const asked = question as Question;
  const evaluated = reasonOf(thrownBy(() => evaluateOwnerDecision(input, asked, site, pin)), asked, site);
  const required = reasonOf(packagedFence(asked, site, pin, () => input).error, asked, site);
  assert.equal(required, evaluated, `${question} pinned to ${pin}: the fences disagree`);
  return evaluated;
}

function registryRows(): readonly FrontierRegistryRow[] {
  const rows = readFrontierRegistry();
  assert.ok(rows.length > 0, "an empty registry would prove nothing below");
  return rows;
}
const questionsIn = (row: FrontierRegistryRow) => row.questions === "unassigned" ? [] : row.questions.split(", ");

test("no question can stand in for another, whatever its status", () => {
  const { decisions } = registerWhere(question => question.startsWith("N"));
  assert.equal(parseDecisionRegister({ decisions }).decisions.length, questions.length);
  for (const [at, dropped] of questions.entries()) {
    for (const repeated of questions) {
      if (repeated === dropped) continue;
      // The answered copy brings its own fresh ID, so only the repeated question can be at fault.
      for (const copy of [pendingRow(repeated), { ...answeredRow(repeated), decisionId: "synthetic-copy" }]) {
        assert.throws(() => parseDecisionRegister(replaceAt(decisions, at, copy)), REJECTED, `${repeated} replaces ${dropped}`);
      }
    }
  }
});

test("one damaged row rejects the register from any position", () => {
  const without = (row: Row, key: string) => Object.fromEntries(Object.entries(row).filter(([name]) => name !== key));
  for (const row of [pendingRow, answeredRow]) {
    const { decisions } = registerWhere(() => row === answeredRow);
    for (const [at, question] of questions.entries()) {
      const good = row(question);
      const damaged: readonly [string, unknown][] = [
        ...Object.keys(good).map((key): [string, unknown] => [`${key} missing`, without(good, key)]),
        ["extra field", { ...good, approved: true }],
        ["released", { ...good, fenceRelease: true }],
        ["rejected", { ...good, status: "rejected" }],
        ["lower-case question", { ...good, question: question.toLowerCase() }],
        ["not a record", [good]], ["absent", undefined],
      ];
      for (const [label, value] of damaged) {
        assert.throws(() => parseDecisionRegister(replaceAt(decisions, at, value)), REJECTED, `${question}: ${label}`);
      }
    }
  }
});

test("parsed records ignore field order and own their rows", () => {
  const input = registerWhere(question => question.startsWith("Q"));
  input.decisions[2] = { ...pendingRow("Q03"), note: "synthetic open part" };
  const before = structuredClone(input);
  for (const part of [...input.decisions, input.decisions, input]) Object.freeze(part);
  const first = parseDecisionRegister(input);
  const bytes = JSON.stringify(first);
  const second = parseDecisionRegister(input);
  assert.equal(JSON.stringify(second), bytes);
  const reordered = input.decisions.map(row => Object.fromEntries(Object.entries(row).reverse()));
  assert.notEqual(JSON.stringify(reordered), JSON.stringify(input.decisions));
  assert.equal(JSON.stringify(parseDecisionRegister({ decisions: reordered })), bytes);
  // A parsed register is itself valid input and comes back unchanged.
  assert.equal(JSON.stringify(parseDecisionRegister(first)), bytes);
  // Spoiling one result reaches neither the caller's input nor another result.
  for (const row of first.decisions) Object.assign(row, { status: "answered", decisionId: "forged" });
  (first.decisions as OwnerDecision[]).length = 0;
  assert.equal(JSON.stringify(second), bytes);
  assert.deepEqual(input, before);
});

test("lookalike decision IDs stay distinct and never open each other's fence", () => {
  // Current behaviour: IDs compare by exact code units. Nothing is normalised or folded, so a
  // zero-width space or another Unicode form makes a different ID.
  const ids = ["synthetic-\u00e9", "synthetic-e\u0301", "SYNTHETIC-\u00c9", "synthetic-\u200b\u00e9", "synthetic\u2010\u00e9"];
  const { decisions } = registerWhere(() => true);
  const input = { decisions: decisions.map((row, at) => at < ids.length ? { ...row, decisionId: ids[at] } : row) };
  assert.equal(new Set(ids).size, ids.length);
  const kept = parseDecisionRegister(input).decisions.filter(isAnswered).slice(0, ids.length);
  assert.deepEqual(kept.map(row => row.decisionId), ids);
  for (const [at, own] of ids.entries()) {
    // The exact same ID on any other row is a duplicate, so the register is refused.
    const reused = replaceAt(input.decisions, questions.length - 1, { ...input.decisions.at(-1)!, decisionId: own });
    assert.equal(denialOf(reused, questions[at]!, own), INVALID, `row ${at}`);
    for (const pin of ids) assert.equal(denialOf(input, questions[at]!, pin), pin === own ? REVIEW : MISMATCH, `row ${at}`);
  }
});

test("an answer moves only its own fence", () => {
  for (const subject of questions) {
    // Two registers per question: it alone is answered, then it alone is open.
    for (const alone of [true, false]) {
      const input = registerWhere(question => (question === subject) === alone);
      const { decisions } = parseDecisionRegister(input);
      assert.deepEqual(decisions.filter(isAnswered).map(row => row.question),
        questions.filter(question => (question === subject) === alone));
      for (const record of decisions) {
        const { question } = record;
        const foreign = idOf(question === subject ? questions.find(other => other !== subject)! : subject);
        const reasons = [undefined, foreign, idOf(question)].map(pin => denialOf(input, question, pin));
        assert.deepEqual(reasons, isAnswered(record) ? [MISMATCH, MISMATCH, REVIEW] : [UNANSWERED, UNANSWERED, UNANSWERED],
          `${question}, only ${subject} ${alone ? "answered" : "open"}`);
      }
    }
  }
});

test("a rejected answer is no state of its own and closes every fence", () => {
  // The register knows only "answered" and "unanswered". A row marked "rejected" is refused with
  // the whole register, so all correctly pinned neighbours are denied as well.
  const { decisions } = registerWhere(() => true);
  for (const question of questions) assert.equal(denialOf({ decisions }, question, idOf(question)), REVIEW);
  for (const [at, question] of questions.entries()) {
    const rejected = { ...decisions[at]!, status: "rejected" };
    assert.equal(isAnswered(rejected as unknown as OwnerDecision), false);
    const input = replaceAt(decisions, at, rejected);
    for (const other of questions) assert.equal(denialOf(input, other, idOf(other)), INVALID, `${other} beside ${question}`);
  }
});

test("a status-only answer satisfies isAnswered but no fence", () => {
  // The record type leaves `decisionId` optional for legacy rows. The register still demands it.
  const legacy: OwnerDecision = {
    question: "Q08", status: "answered", source: "synthetic owner row", answeredOn: "2000-02-29", fenceRelease: false,
  };
  assert.equal(isAnswered(legacy), true);
  const input = replaceAt(registerWhere(() => true).decisions, questions.indexOf("Q08"), legacy);
  assert.throws(() => parseDecisionRegister(input), REJECTED);
  for (const pin of [undefined, "", "undefined", idOf("Q08")]) assert.equal(denialOf(input, "Q08", pin), INVALID);
});

test("the order of the register rows never changes a denial", () => {
  const { decisions } = registerWhere(question => questions.indexOf(question) % 2 === 0);
  const denials = (rows: readonly Row[]) => questions.map(question => denialOf({ decisions: rows }, question, idOf(question)));
  const expected = questions.map((_, at) => at % 2 === 0 ? REVIEW : UNANSWERED);
  for (let shift = 0; shift < decisions.length; shift += 1) {
    const rotated = [...decisions.slice(shift), ...decisions.slice(0, shift)];
    assert.deepEqual(denials(rotated), expected, `rotated by ${shift}`);
    assert.deepEqual(denials(rotated.reverse()), expected, `rotated by ${shift}, then reversed`);
  }
});

test("a future date or padded source is accepted but still waits for review", () => {
  // Current behaviour, kept visible for a follow-up: `answeredOn` has no upper bound, and `source`
  // may carry outer spaces although `decisionId` and `note` may not. Neither one releases anything.
  const row = { ...answeredRow("N7"), answeredOn: "9999-12-31", source: " synthetic owner row\n" };
  const at = questions.indexOf("N7");
  const input = replaceAt(registerWhere(() => false).decisions, at, row);
  assert.deepEqual(parseDecisionRegister(input).decisions[at], row);
  assert.equal(denialOf(input, "N7", idOf("N7")), REVIEW);
  for (const padded of [{ decisionId: " " + idOf("N7") }, { note: "synthetic note " }]) {
    assert.throws(() => parseDecisionRegister(replaceAt(input.decisions, at, { ...row, ...padded })), REJECTED);
  }
});

test("the packaged register gives the same denials through both fences", () => {
  // No expected answers are written down here, so recording a new owner answer keeps this green.
  const { judged } = packagedFence("Q01", "synthetic.packaged");
  const { decisions } = parseDecisionRegister(judged);
  assert.deepEqual(decisions.map(row => row.question).sort(), [...questions].sort());
  for (const record of decisions) {
    const recorded = isAnswered(record) ? record.decisionId : undefined;
    const neighbour = decisions.filter(isAnswered).find(row => row.question !== record.question)?.decisionId;
    assert.ok(neighbour, "the packaged register records at least two answers");
    for (const [pin, whenAnswered] of [[undefined, MISMATCH], [neighbour, MISMATCH], [recorded, REVIEW]] as const) {
      const site = "synthetic.packaged." + record.question;
      const real = reasonOf(packagedFence(record.question, site, pin).error, record.question, site);
      assert.equal(real, isAnswered(record) ? whenAnswered : UNANSWERED, record.question);
      assert.equal(real, denialOf(judged, record.question, pin, site), record.question);
    }
  }
});

test("registry rows have unique sites and one description per item", () => {
  const rows = registryRows();
  const sites = rows.map(row => row.site);
  assert.deepEqual(sites.filter((site, at) => sites.indexOf(site) !== at), [], "repeated sites");
  for (const row of rows) {
    assert.match(row.site, /^(?:apps|packages|scripts)\/[^\s>]+ > \S/);
    assert.match(row.item, /^F(?:[1-9]|1[0-7])$/, row.site);
    // F11 and F15 have question cells that vary by file. Titles and designs never vary.
    const first = rows.find(other => other.item === row.item)!;
    assert.deepEqual([row.title, row.design], [first.title, first.design], row.site);
  }
});

test("each registry read is equal but separately owned", () => {
  const spoiled = registryRows();
  const kept = structuredClone(spoiled);
  for (const row of spoiled) Object.assign(row, { item: "F1", questions: "unassigned" });
  (spoiled as FrontierRegistryRow[]).length = 1;
  assert.deepEqual(readFrontierRegistry(), kept);
});

test("registry questions are known, unrepeated and in order", () => {
  const known = parseDecisionRegister(registerWhere(() => false)).decisions.map(row => row.question as string);
  for (const row of registryRows()) {
    const listed = questionsIn(row);
    assert.deepEqual(listed.filter(question => !known.includes(question)), [], row.site);
    assert.deepEqual(listed, [...new Set(listed)].sort(), row.site);
  }
});

test("a registry site stays blocked by each of its questions separately", () => {
  let shared = 0;
  for (const row of registryRows()) {
    const listed = questionsIn(row);
    if (listed.length > 1) shared += 1;
    const complete = registerWhere(question => listed.includes(question));
    for (const question of listed) {
      // Every other owner answer in the register cannot make up for this one.
      const open = registerWhere(other => other !== question);
      assert.equal(denialOf(open, question, idOf(question), row.site), UNANSWERED, row.site);
      assert.equal(denialOf(complete, question, undefined, row.site), MISMATCH, row.site);
      // With all of its questions answered and pinned, the site still waits for review.
      assert.equal(denialOf(complete, question, idOf(question), row.site), REVIEW, row.site);
    }
  }
  assert.ok(shared > 0, "some site has to depend on more than one question");
});

test("registry text never passes for an answered question", () => {
  // Every question is answered here, yet a whole cell, an item or a site is no question.
  const input = registerWhere(() => true);
  const rows = registryRows();
  const cells = rows.map(row => row.questions).filter(cell => !questions.includes(cell as Question));
  const fixed = ["unassigned", "Q01, Q03", "", "Q18", "N10", "__proto__", "constructor"];
  for (const text of new Set([...fixed, ...cells, ...rows.map(row => row.item), rows[0]!.site])) {
    for (const pin of [undefined, idOf(text), idOf("Q01")]) assert.equal(denialOf(input, text, pin), UNANSWERED, text);
  }
});

test("an item's default question is one its registry rows list", () => {
  const defaults = new Set<string>();
  let unassigned = 0;
  for (const row of registryRows()) {
    if (row.questions === "unassigned") unassigned += 1;
    const { question } = new FrontierPendingError(row.item as FrontierItem, row.site);
    if (question === undefined) {
      // F15 has no default because its questions depend on the site. Other items without one have none.
      assert.ok(row.item === "F15" || row.questions === "unassigned", row.site);
    } else {
      assert.ok(questionsIn(row).includes(question), `${row.site}: ${row.item} defaults to ${question}`);
      defaults.add(question);
    }
  }
  assert.ok(defaults.size > 1, "the check has to compare several different defaults");
  // "unassigned" means no numbered question, not safe, so the reader must not hide such a row.
  assert.ok(unassigned > 0, "the reader has to report the sites without a numbered question");
});
