import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Worker } from "node:worker_threads";
import type { FrontierQuestion } from "@bark/frontier";
import { OwnerDecisionPending, requireAssumption, requireDecision } from "../src/decisions.js";
import { profile as loadedProfile } from "../src/profile.js";

// The two decision guards against the reviewed registers in docs/frontier. These files are only read here.
// cluster-profile-flags-invariants.synthetic.test.ts edits made-up registers of three rows. This file sweeps the
// real catalogue: hostile ids, all profiles, and one broken row at a time for every question and owner answer.
type Row = Record<string, unknown>;
interface Assumption extends Row { id: string; question: string; decision: string; profiles: string[]; supersedes?: string }
const FILES = ["assumptions.json", "decisions.json", "owner/decisions.json"] as const;
const read = (name: string) => JSON.parse(readFileSync(new URL("../../../../docs/frontier/" + name, import.meta.url), "utf8"));
const catalog: Assumption[] = read(FILES[0]);
const decisions: Row[] = read(FILES[1]).decisions;
const ownerRows: Row[] = read(FILES[2]).decisions;
const ids = catalog.map(row => row.id);
const questions = decisions.map(row => String(row.question));

const pending = (question: string) => "Owner decision and independent review required for " + question;
// What `ask` below reports for a refusal: the class, name, message and whether a cause is attached.
const UNAVAILABLE = [true, "OwnerDecisionPending", "Assumption unavailable", false];
const text = (value: unknown) => typeof value === "string" && value.trim() !== "";

/**
 * Runs `body` in a fresh worker under one profile. The source policy (scripts/frontier-source-policy.mjs) allows only
 * registered literals in a direct assumption call, so ids from a list go through worker source, as in guards.test.ts.
 *
 * `load(texts)` imports a new instance of the built decisions.js. With texts, only its own `node:fs` import is replaced.
 * `ask(gates, id)` reports a descriptor or a refusal. `refusals(gates)` lists what requireDecision throws per question.
 */
function inWorker<T>(profile: string, data: Row, body: string): Promise<T> {
  const source = `import { registerHooks } from "node:module";
    import { parentPort, workerData as data } from "node:worker_threads";
    // The registers are read once, while the module loads. So one stand-in can serve every load in turn.
    const stand = "data:text/javascript," + encodeURIComponent("export function readFileSync(file) {" +
      " const name = String(file).split('/docs/frontier/')[1];" +
      " if (!Object.hasOwn(globalThis.registerTexts, name)) throw new Error('unexpected register ' + file);" +
      " return globalThis.registerTexts[name]; }");
    let loads = 0;
    async function load(texts) {
      globalThis.registerTexts = texts;
      const url = data.module + "?matrix=" + ++loads;
      const hooks = registerHooks({ resolve: (specifier, context, next) =>
        texts && specifier === "node:fs" && context.parentURL === url
          ? { url: stand, shortCircuit: true } : next(specifier, context) });
      try { return await import(url); } finally { hooks.deregister(); }
    }
    function ask(gates, id) {
      let descriptor;
      try { descriptor = gates.requireAssumption(id); }
      catch (error) { return { refused: [error instanceof gates.OwnerDecisionPending, error.name, error.message, "cause" in error] }; }
      return { descriptor, frozen: Object.isFrozen(descriptor), fresh: gates.requireAssumption(id) !== descriptor };
    }
    const refusals = gates => data.questions.map(question => {
      try { return ["returned", String(gates.requireDecision(question))]; } catch (error) { return [error.name, error.message]; }
    });
    parentPort.postMessage(await (async () => { ${body} })());`;
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(source)), { execArgv: [],
      env: { BARK_FRONTIER_PROFILE: profile }, workerData: { module: new URL("../src/decisions.js", import.meta.url).href, questions, ...data } });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", code => reject(new Error("worker ended without a reply, code " + code)));
  });
}
type Answer = { refused: unknown[] } | { descriptor: Row; frozen: boolean; fresh: boolean };
const expectedFor = (row: Assumption, profile: string) => ({ id: row.id, question: row.question, status: "assumed", value: row.assumed,
  restriction: row.restriction, source: row.source, profile });

test("requireDecision names the exact question for every reviewed register row", () => {
  // Owner answer ids refuse too. Other text is repeated as given: it is not trimmed, folded or looked up.
  const lookalikes = ["", " Q03", "Q03 ", "q03", "Q3", "Q01,Q02", "toString", "__proto__", "constructor"];
  const asked = [...new Set([...questions, ...ownerRows.map(row => String(row.id)), ...catalog.map(row => row.question), ...lookalikes])];
  const thrown = asked.map(question => {
    let error: unknown;
    assert.throws(() => requireDecision(question as FrontierQuestion), caught => { error = caught; return true; }, question);
    assert.ok(error instanceof OwnerDecisionPending && error instanceof Error, question);
    assert.deepEqual([error.name, error.message, "cause" in error], ["OwnerDecisionPending", pending(question), false]);
    return error;
  });
  // One error per call, each with its own wording, so a log line identifies the open question.
  assert.equal(new Set(thrown).size, asked.length);
  assert.equal(new Set(thrown.map(error => error.message)).size, asked.length);
});

test("requireAssumption refuses empty, unknown, prototype-key and padded ids", async () => {
  const unknown = ["", "unregistered", "*", "ASSUME-", "DECISION-Q01-", "ASSUME-Q99-ACID-STORE", "undefined", "null", "0", "length"];
  const prototypeKeys = [Object.prototype, Array.prototype, String.prototype, Function.prototype]
    .flatMap(prototype => Object.getOwnPropertyNames(prototype));
  for (const key of ["toString", "__proto__", "constructor", "hasOwnProperty", "valueOf"]) assert.ok(prototypeKeys.includes(key), key);
  // Replaced ids stay in the catalogue as `supersedes`. They must never resolve again.
  const superseded = catalog.flatMap(row => row.supersedes ?? []);
  assert.ok(superseded.length > 0);
  const pads = [" ", "  ", "\t", "\n", "\r\n", "\0", "\v", "\u00a0", "\u2028", "\u200b", "\ufeff"];
  const near = ids.flatMap(id => [
    ...pads.flatMap(pad => [pad + id, id + pad, pad + id + pad]),
    ...Array.from(id, (letter, at) => id.slice(0, at) + id.slice(at + 1)), // one character dropped
    ...Array.from(id, (letter, at) => id.slice(0, at) + letter + id.slice(at)), // one character doubled
    ...Array.from(id, (letter, at) => id.slice(0, at) + String.fromCharCode(letter.charCodeAt(0) + 0xfee0) + id.slice(at + 1)), // full-width
    // One lower-case letter. After the prefix, only the exact comparison can refuse it.
    ...Array.from(id, (letter, at) => id.slice(0, at) + letter.toLowerCase() + id.slice(at + 1)).filter(value => value !== id),
    id.toLowerCase(), id.replaceAll("-", "_"), id + "," + id, "\"" + id + "\"",
  ]);
  const fields = catalog.flatMap(row => [row.question, row.decision, String(row.assumed), String(row.source)]);
  const boxed: unknown[] = [undefined, null, 0, NaN, 0n, false, true, {}, [], ...ids.flatMap(id => [[id], { id }, new Set([id])])];
  const strings = [...pads, ...unknown, ...prototypeKeys, ...superseded, ...near, ...fields];
  assert.ok(!strings.some(value => ids.includes(value)));

  const { answers, odd, before, after } = await inWorker<{ answers: Answer[]; odd: Answer[]; before: Answer[]; after: Answer[] }>(
    "test", { ids, hostile: [...strings, ...boxed] },
    `const gates = await load();
     const before = data.ids.map(id => ask(gates, id));
     const answers = data.hostile.map(id => ask(gates, id));
     // These print or compare like a registered id. Most cannot be cloned into workerData, so they are made here.
     const odd = data.ids.flatMap(id => [Symbol(id), () => id, new String(id), { toString: () => id }, { [Symbol.toPrimitive]: () => id }])
       .map(id => ask(gates, id));
     return { before, answers, odd, after: data.ids.map(id => ask(gates, id)) };`);
  assert.equal(answers.length, strings.length + boxed.length);
  answers.forEach((answer, at) => assert.deepEqual(answer, { refused: UNAVAILABLE }, "hostile id " + JSON.stringify(strings[at] ?? at)));
  assert.equal(odd.length, ids.length * 5);
  for (const answer of odd) assert.deepEqual(answer, { refused: UNAVAILABLE });
  // Control: the untouched ids resolve in that same instance, before and after thousands of refusals.
  assert.deepEqual(before, catalog.map(row => ({ descriptor: expectedFor(row, "test"), frozen: true, fresh: true })));
  assert.deepEqual(after, before);
});

test("every catalogue row resolves to a frozen copy of itself under its listed profiles", async () => {
  const profiles = ["test", "localnet", "devnet"];
  const runs = await Promise.all(profiles.map(profile => inWorker<{ answers: Answer[]; refused: string[][] }>(profile, { ids },
    "const gates = await load(); return { answers: data.ids.map(id => ask(gates, id)), refused: refusals(gates) };")));
  runs.forEach(({ answers, refused }, at) => {
    assert.deepEqual(answers, catalog.map(row => row.profiles.includes(profiles[at])
      ? { descriptor: expectedFor(row, profiles[at]), frozen: true, fresh: true } : { refused: UNAVAILABLE }), profiles[at]);
    // No profile turns a recorded answer into an approval.
    assert.deepEqual(refused, questions.map(question => ["OwnerDecisionPending", pending(question)]), profiles[at]);
  });
});

test("a caller cannot change a descriptor or read a fence release from it", () => {
  const resolve = [() => requireAssumption("DECISION-Q01-CURVE-R"), () => requireAssumption("ASSUME-Q05-DENY-EFFECTFUL"),
    () => requireAssumption("ASSUME-SETTLEMENT-OPTION-3")];
  const expected = [["DECISION-Q01-CURVE-R", "Q01"], ["ASSUME-Q05-DENY-EFFECTFUL", "Q05"], ["ASSUME-SETTLEMENT-OPTION-3", "Q01"]];
  resolve.forEach((call, at) => {
    const descriptor = call();
    const [id, question] = expected[at];
    assert.deepEqual([descriptor.id, descriptor.question, descriptor.status], [id, question, "assumed"]);
    const row = catalog.find(entry => entry.id === id);
    assert.ok(row);
    const copy = expectedFor(row, loadedProfile);
    assert.deepEqual(descriptor, copy);
    // Only strings, so freezing the top level freezes all of it.
    for (const value of Object.values(descriptor)) assert.equal(typeof value, "string");
    const target = descriptor as unknown as Row;
    for (const key of Object.keys(copy)) {
      assert.throws(() => { target[key] = "approved"; }, TypeError, key);
      assert.throws(() => { delete target[key]; }, TypeError, key);
      assert.throws(() => Object.defineProperty(target, key, { value: "approved" }), TypeError, key);
    }
    assert.throws(() => { target.fenceRelease = true; }, TypeError);
    assert.throws(() => Object.setPrototypeOf(target, { fenceRelease: true }), TypeError);
    assert.equal("fenceRelease" in descriptor, false);
    assert.deepEqual(descriptor, copy);
    assert.deepEqual(call(), copy);
    // Holding the assumption does not answer its question.
    assert.throws(() => requireDecision(descriptor.question), { name: "OwnerDecisionPending", message: pending(question) });
  });
});

test("the reviewed registers hold one unreleased row and one recorded owner answer per assumption", () => {
  assert.ok(catalog.length > 0);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(questions).size, questions.length);
  for (const row of decisions) assert.equal(row.fenceRelease, false, String(row.question));
  const day = /^\d{4}-\d{2}-\d{2}$/;
  for (const { id, question, decision } of catalog) {
    const [record, ...repeated] = decisions.filter(row => row.question === question);
    assert.ok(record && repeated.length === 0, id);
    if (record.status === "answered") {
      assert.ok(text(record.source) && day.test(String(record.answeredOn)) && String(record.decisionId).endsWith("-" + question), id);
    } else {
      assert.deepEqual([record.status, record.source, record.answeredOn, "decisionId" in record], ["unanswered", null, null, false], id);
      assert.ok(text(record.note), id);
    }
    const [answer, ...others] = ownerRows.filter(row => row.id === decision && row.qid === question);
    assert.ok(answer && others.length === 0, id);
    if (answer.status === "answered") assert.ok(answer.source === "Charlie via T3" && day.test(String(answer.date).slice(0, 10)), id);
    else assert.ok(answer.status === "unanswered" && text(answer.note), id);
  }
});

// A case replaces one register row by `rows`. JSON leaves out a key that is set to undefined.
interface Case { label: string; decisions: Row[]; ownerRows: Row[]; refused: string[] }
/** Checks each case in one worker: exactly `refused` is unavailable, the rest resolves, no question is decided. */
async function check(cases: Case[]) {
  assert.equal(new Set(cases.map(({ label }) => label)).size, cases.length);
  const texts = cases.map(entry => ({ [FILES[0]]: JSON.stringify(catalog), [FILES[1]]: JSON.stringify({ decisions: entry.decisions }),
    [FILES[2]]: JSON.stringify({ decisions: entry.ownerRows }) }));
  const replies = await inWorker<{ answers: Answer[]; refused: string[][] }[]>("test", { ids, texts },
    `const replies = [];
     for (const texts of data.texts) {
       const gates = await load(texts);
       replies.push({ answers: data.ids.map(id => ask(gates, id)), refused: refusals(gates) });
     }
     return replies;`);
  assert.equal(replies.length, cases.length);
  replies.forEach(({ answers, refused }, at) => {
    assert.deepEqual(answers, catalog.map(row => cases[at].refused.includes(row.id) ? { refused: UNAVAILABLE }
      : { descriptor: expectedFor(row, "test"), frozen: true, fresh: true }), cases[at].label);
    assert.deepEqual(refused, questions.map(question => ["OwnerDecisionPending", pending(question)]), cases[at].label);
  });
}

test("a released, incomplete or repeated decision row refuses its own assumptions and no others", async () => {
  const cases = [...new Set(catalog.map(row => row.question))].flatMap(question => {
    const answered = { question, status: "answered", source: "synthetic source", answeredOn: "2026-12-26", fenceRelease: false };
    const open = { question, status: "unanswered", source: null, answeredOn: null, fenceRelease: false };
    const kept: [string, Row[]][] = [["answered", [answered]], ["unanswered", [open]]];
    const broken: [string, Row[]][] = [
      ...[true, undefined, null, 0, 1, "", "false", "true", [], {}].flatMap((fenceRelease): [string, Row[]][] => {
        const label = "fenceRelease " + (JSON.stringify(fenceRelease) ?? "missing");
        return [["answered, " + label, [{ ...answered, fenceRelease }]], ["unanswered, " + label, [{ ...open, fenceRelease }]]];
      }),
      ...[undefined, null, true, "", "Answered", "approved", "released"].map((status): [string, Row[]] =>
        ["status " + (JSON.stringify(status) ?? "missing"), [{ ...answered, status }]]),
      // Each status check needs its own rows, because the other fields decide which one is reached.
      ...[undefined, null, true, "", "Unanswered", "open", "released"].map((status): [string, Row[]] =>
        ["empty fields, status " + (JSON.stringify(status) ?? "missing"), [{ ...open, status }]]),
      ["answered without a source", [{ ...answered, source: null }]],
      ["answered with a blank source", [{ ...answered, source: " \t" }]],
      ["answered without a date", [{ ...answered, answeredOn: null }]],
      ["answered with a blank date", [{ ...answered, answeredOn: "\n" }]],
      ["answered under the old date field", [{ ...answered, answeredOn: undefined, date: "2026-12-26" }]],
      ["unanswered with a source", [{ ...open, source: "synthetic source" }]],
      ["unanswered with a date", [{ ...open, answeredOn: "2026-12-26" }]],
      ["unanswered with both fields missing", [{ question, status: "unanswered", fenceRelease: false }]],
      ["row removed", []],
      ["row repeated", [answered, answered]],
      ["released row after a held one", [answered, { ...answered, fenceRelease: true }]],
      ["released row before a held one", [{ ...answered, fenceRelease: true }, answered]],
    ];
    const own = catalog.filter(row => row.question === question).map(row => row.id);
    const build = (refused: string[]) => ([label, rows]: [string, Row[]]): Case => ({ label: question + ": " + label, refused, ownerRows,
      decisions: decisions.flatMap(row => row.question === question ? rows : [row]) });
    return [...kept.map(build([])), ...broken.map(build(own))];
  });
  // Releasing the whole register at once retires every assumption and still decides nothing.
  cases.push({ label: "every row released", refused: ids, ownerRows, decisions: decisions.map(row => ({ ...row, fenceRelease: true })) });
  await check(cases);
});

test("an unrecorded, misattributed or repeated owner answer refuses exactly the assumptions citing it", async () => {
  const cited = new Map(catalog.map(({ decision, question }) => [decision + " for " + question, { decision, question }]));
  await check([...cited].flatMap(([name, { decision, question }]) => {
    const answered = { id: decision, qid: question, status: "answered", source: "Charlie via T3", date: "2026-12-26T12:00+01:00" };
    const open = { id: decision, qid: question, status: "unanswered", note: "synthetic open note" };
    const kept: [string, Row[]][] = [["answered", [answered]], ["unanswered with a note", [open]]];
    const broken: [string, Row[]][] = [
      ...[undefined, null, "", "agent", "T3", "charlie via t3", "Charlie via T3 ", ["Charlie via T3"]].map((source): [string, Row[]] =>
        ["source " + (JSON.stringify(source) ?? "missing"), [{ ...answered, source }]]),
      ...[undefined, null, ""].map((date): [string, Row[]] => ["date " + (JSON.stringify(date) ?? "missing"), [{ ...answered, date }]]),
      ...[undefined, null, true, "Answered", "approved", "pending"].map((status): [string, Row[]] =>
        ["status " + (JSON.stringify(status) ?? "missing"), [{ ...answered, status, note: "synthetic open note" }]]),
      ...[undefined, null, "", " \n", true, ["note"]].map((note): [string, Row[]] =>
        ["note " + (JSON.stringify(note) ?? "missing"), [{ ...open, note }]]),
      ["answer to another question", [{ ...answered, qid: "Q17" }]],
      ["answer without a question", [{ ...answered, qid: undefined }]],
      ["answer under another id", [{ ...answered, id: "unlisted" }]],
      ["row removed", []],
      ["row repeated", [answered, answered]],
      ["open row beside an answered one", [answered, open]],
    ];
    const own = catalog.filter(row => row.decision === decision && row.question === question).map(row => row.id);
    const build = (refused: string[]) => ([label, rows]: [string, Row[]]): Case => ({ label: name + ": " + label, refused, decisions,
      ownerRows: ownerRows.flatMap(row => row.id === decision && row.qid === question ? rows : [row]) });
    return [...kept.map(build([])), ...broken.map(build(own))];
  }));
});
