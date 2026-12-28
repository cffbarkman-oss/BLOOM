import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { summarizeGateProfilePolicy, type GateAssumptionReason } from "../src/profile-policy-audit.js";

// requireAssumption and its audit mirror against registers that break the reviewed rules of scripts/frontier-gates.mjs.
// decisions-assumption-matrix.synthetic.test.ts breaks the states of well-formed rows. This file breaks types, visible
// text and the JSON shape of the files. All rows are made up, except where a test reads the shipped registers.
type Row = Record<string, unknown>;
type Name = "assumptions" | "decisions" | "ownerAnswers";
type Registers = Record<Name, Row[]>;
const FILES: Record<Name, string> = { assumptions: "assumptions.json", decisions: "decisions.json", ownerAnswers: "owner/decisions.json" };
const NAMES = Object.keys(FILES) as Name[];
const PROFILES = ["test", "localnet", "devnet"];
const STORE = "ASSUME-Q08-ACID-STORE";
const PILOT = "DECISION-Q02-WALLET-PILOT";
const OPTION = "ASSUME-SETTLEMENT-OPTION-3";
const IDS = [STORE, PILOT, OPTION];

// One row per owner state: an answered record, an open one, and the settlement id with its prefix rule.
function synthetic(): Registers {
  return {
    assumptions: [
      { id: STORE, question: "Q08", decision: "Q08", profiles: [...PROFILES], source: "store source",
        assumed: "store", restriction: "store only" },
      { id: PILOT, question: "Q02", decision: "D-02", profiles: ["test", "localnet"], source: "pilot source",
        assumed: "pilot", restriction: "pilot only" },
      { id: OPTION, question: "Q01", decision: "SETTLEMENT", profiles: ["test"], source: "option source",
        assumed: "option", restriction: "option only" },
    ],
    decisions: [
      { question: "Q08", status: "answered", source: "synthetic", answeredOn: "2026-12-28", fenceRelease: false },
      { question: "Q02", status: "unanswered", source: null, answeredOn: null, fenceRelease: false },
      { question: "Q01", status: "answered", source: "synthetic", answeredOn: "2026-12-28", fenceRelease: false },
    ],
    ownerAnswers: [
      { id: "Q08", qid: "Q08", status: "answered", source: "Charlie via T3", date: "2026-12-28" },
      { id: "D-02", qid: "Q02", status: "unanswered", source: "", date: "", note: "synthetic open note" },
      { id: "SETTLEMENT", qid: "Q01", status: "answered", source: "Charlie via T3", date: "2026-12-28" },
    ],
  };
}

/** The text of each register file. */
type Texts = Record<string, string>;
// JSON leaves out a key that is set to undefined, so undefined stands for a missing field.
const textsOf = (registers: Registers): Texts => Object.fromEntries(NAMES.map(name =>
  [FILES[name], JSON.stringify(name === "assumptions" ? registers[name] : { decisions: registers[name] })]));
/** The synthetic texts after one edit of the rows. */
function edited(edit: (registers: Registers) => void): Texts {
  const registers = synthetic();
  edit(registers);
  return textsOf(registers);
}

const UNAVAILABLE = "OwnerDecisionPending: Assumption unavailable";
/**
 * What requireAssumption gives for each id over each set of texts: its descriptor, or the refusal as text.
 * Runs the built decisions.js in one worker under `profile`, loaded once per set. Only its own `node:fs` import is
 * replaced. The source policy allows only registered literals in a direct call. So the calls sit in worker source.
 */
function gate(profile: string, sets: readonly Texts[], ids: readonly unknown[] = IDS): Promise<(Row | string)[][]> {
  const source = `import { registerHooks } from "node:module";
    import { parentPort, workerData } from "node:worker_threads";
    const stand = "data:text/javascript," + encodeURIComponent("export function readFileSync(file) {" +
      " const name = String(file).split('/docs/frontier/')[1];" +
      " if (!Object.hasOwn(globalThis.registerTexts, name)) throw new Error('unexpected register ' + file);" +
      " return globalThis.registerTexts[name]; }");
    const attempt = run => { try { return run(); } catch (error) { return error.name + ": " + error.message; } };
    const replies = [];
    for (const [at, texts] of workerData.sets.entries()) {
      globalThis.registerTexts = texts;
      const url = workerData.module + "?shape=" + at;
      const hooks = registerHooks({ resolve: (specifier, context, next) => specifier === "node:fs" && context.parentURL === url
        ? { url: stand, shortCircuit: true } : next(specifier, context) });
      const gates = await import(url).catch(error => "load " + error.name).finally(() => hooks.deregister());
      replies.push(workerData.ids.map(id => typeof gates === "string" ? gates : attempt(() => gates.requireAssumption(id))));
    }
    parentPort.postMessage(replies);`;
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(source)), { execArgv: [],
      env: { BARK_FRONTIER_PROFILE: profile }, workerData: { module: new URL("../src/decisions.js", import.meta.url).href, sets, ids } });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", code => reject(new Error("worker ended without a reply, code " + code)));
  });
}
/** The mirror's verdicts over the same texts. */
function audit(profile: string, texts: Texts, ids: readonly unknown[] = IDS) {
  const [assumptions, decisions, ownerAnswers] = NAMES.map(name => JSON.parse(texts[FILES[name]]));
  return summarizeGateProfilePolicy({ profile, assumptions: ids,
    registers: { assumptions, decisions: decisions?.decisions, ownerAnswers: ownerAnswers?.decisions } }).assumptions;
}
const descriptor = (row: Row, profile: string) => ({ id: row.id, question: row.question, status: "assumed", value: row.assumed,
  restriction: row.restriction, source: row.source, profile });
const show = (value: unknown) => JSON.stringify(value) ?? "missing";

// No entry is a string with visible text. The last three are blank to String.prototype.trim.
const BLANK: unknown[] = [undefined, null, 0, 1, 20261228, true, false, [], ["2026-12-28"], {}, { text: "text" },
  "", " \t\r\n", "\u00a0\u2003\ufeff"];

test("a blank or misshapen restriction, source or assumed value refuses its own assumption", async () => {
  const cases = ["restriction", "source", "assumed"].flatMap(field => BLANK.map(value =>
    ({ label: field + " " + show(value), texts: edited(registers => { registers.assumptions[0][field] = value; }) })));
  const [pilot, option] = synthetic().assumptions.slice(1).map(row => descriptor(row, "test"));
  const replies = await gate("test", cases.map(({ texts }) => texts));
  assert.equal(replies.length, 42);
  replies.forEach((reply, at) => {
    // The other two rows are sound, so they keep resolving.
    assert.deepEqual(reply, [UNAVAILABLE, pilot, option], cases[at].label);
    assert.deepEqual(audit("test", cases[at].texts).map(verdict => verdict.reason), ["incomplete-row", null, null], cases[at].label);
  });
  // Text with blanks around it counts. The caller gets it unchanged.
  const padded = edited(registers => { Object.assign(registers.assumptions[0], { restriction: " a ", source: "\tb", assumed: "c\n" }); });
  assert.deepEqual((await gate("test", [padded], [STORE]))[0],
    [{ id: STORE, question: "Q08", status: "assumed", value: "c\n", restriction: " a ", source: "\tb", profile: "test" }]);
});

test("an answered owner row needs a date with text, an open one needs none", async () => {
  const answered = BLANK.map(date => ({ label: "answered " + show(date),
    texts: edited(registers => { registers.ownerAnswers[0].date = date; }), reason: "owner-answer-unrecorded" }));
  // The open row states no answer. Its note is what counts, whatever its date holds.
  const open = BLANK.map(date => ({ label: "open " + show(date),
    texts: edited(registers => { registers.ownerAnswers[1].date = date; }), reason: null }));
  const cases = [...answered, ...open];
  const rows = synthetic().assumptions.map(row => descriptor(row, "test"));
  const replies = await gate("test", cases.map(({ texts }) => texts));
  assert.equal(replies.length, 28);
  replies.forEach((reply, at) => {
    const { label, reason, texts } = cases[at];
    assert.deepEqual(reply, [reason === null ? rows[0] : UNAVAILABLE, rows[1], rows[2]], label);
    assert.deepEqual(audit("test", texts).map(verdict => verdict.reason), [reason, null, null], label);
  });
});

test("a register of the wrong JSON shape refuses every id and throws no TypeError", async () => {
  // Every id is asked, and with it values that a broken row could hold or lack.
  const ids = [...IDS, "ASSUME-Q08-NONE", "", undefined, null, 8];
  const cases = NAMES.flatMap(name => {
    const rows = synthetic()[name];
    const wrap = (value: unknown) => name === "assumptions" ? value : { decisions: value };
    // Lists that are no list, then a sound list with one element that is no object. That row may sit anywhere.
    const lists: unknown[] = [undefined, null, 0, true, "", "text", {}, { length: 1, 0: rows[0] }, { rows }, [rows],
      ...[null, 0, 8, true, false, "", STORE, [], rows].flatMap(odd =>
        [[odd, ...rows], [...rows, odd], [rows[0], odd, rows[1], rows[2]], [odd]])];
    // Files whose top level is wrong. A bare list is right for the assumptions alone.
    const files: unknown[] = [null, 0, true, "", "text", {}, name === "assumptions" ? { decisions: rows } : rows, { assumptions: rows }];
    return [...lists.map(wrap).filter(value => value !== undefined), ...files].map(value =>
      ({ label: name + " " + show(value).slice(0, 160), texts: { ...textsOf(synthetic()), [FILES[name]]: JSON.stringify(value) } }));
  });
  assert.equal(cases.length, 161);
  const [replies, [control]] = await Promise.all([gate("test", cases.map(({ texts }) => texts), ids),
    gate("test", [textsOf(synthetic())], ids)]);
  assert.equal(replies.length, cases.length);
  replies.forEach((reply, at) => {
    const { label, texts } = cases[at];
    assert.deepEqual(reply, ids.map(() => UNAVAILABLE), label);
    assert.deepEqual(audit("test", texts, ids).map(verdict => verdict.reason), ids.map(() => "registers-malformed"), label);
  });
  // Control: the sound registers resolve the three rows and refuse the rest.
  assert.deepEqual(control, [...synthetic().assumptions.map(row => descriptor(row, "test")), ...Array(5).fill(UNAVAILABLE)]);
});

test("a name missing or unknown on both sides matches nothing", async () => {
  // Each edit changes the same name in an assumption and in the rows it should cite, so they still agree.
  const cases: [label: string, edit: (registers: Registers) => void, id: unknown, reason: GateAssumptionReason][] = [
    ["owner decision", r => { delete r.assumptions[0].decision; delete r.ownerAnswers[0].id; }, STORE, "incomplete-row"],
    ["null owner decision", r => { r.assumptions[0].decision = null; r.ownerAnswers[0].id = null; }, STORE, "incomplete-row"],
    ["question", r => {
      delete r.assumptions[0].question;
      delete r.decisions[0].question;
      delete r.ownerAnswers[0].qid;
    }, STORE, "incomplete-row"],
    ["question past Q17", r => {
      Object.assign(r.assumptions[0], { id: "ASSUME-Q18-STORE", question: "Q18" });
      r.decisions[0].question = r.ownerAnswers[0].qid = "Q18";
    }, "ASSUME-Q18-STORE", "unknown-question"],
    ["assumption id", r => { delete r.assumptions[0].id; }, undefined, "not-registered"],
    ["null assumption id", r => { r.assumptions[0].id = null; }, null, "not-registered"],
    ["numeric assumption id", r => { r.assumptions[0].id = 8; }, 8, "not-registered"],
    // No assumption row is found here. The owner row without an id must not match.
    ["unknown id beside a nameless owner row", r => { delete r.ownerAnswers[0].id; }, "ASSUME-Q08-NONE", "not-registered"],
  ];
  // One worker asks each id over each edit. Column `at` holds the id of case `at`. The last one is the control.
  const texts = cases.map(([, edit]) => edited(edit));
  const replies = await gate("test", texts, [...cases.map(([, , id]) => id), PILOT]);
  assert.equal(replies.length, 8);
  cases.forEach(([label, , id, reason], at) => {
    assert.deepEqual([replies[at][at], replies[at].at(-1)], [UNAVAILABLE, descriptor(synthetic().assumptions[1], "test")], label);
    assert.deepEqual(audit("test", texts[at], [id, PILOT]).map(verdict => verdict.reason), [reason, null], label);
  });
});

test("requireAssumption and its audit mirror agree on every register edit under every profile", async () => {
  const fields: Record<Name, string[]> = {
    assumptions: ["id", "question", "decision", "profiles", "source", "assumed", "restriction"],
    decisions: ["question", "status", "source", "answeredOn", "fenceRelease"],
    ownerAnswers: ["id", "qid", "status", "source", "date", "note"],
  };
  // Sound values of other fields and rows are among these. So some edits keep a row valid or point it elsewhere.
  const values: unknown[] = [undefined, null, "", " ", "text", 8, false, ["test"], ["test", "mainnet"], {},
    "Q02", "Q18", PILOT, "D-02", "answered", "unanswered"];
  const cases = [{ label: "unchanged", texts: textsOf(synthetic()) }, ...NAMES.flatMap(name => synthetic()[name].flatMap((_, at) => [
    ...fields[name].flatMap(field => values.map(value => ({ label: [name, at, field, show(value)].join(" "),
      texts: edited(registers => { registers[name][at][field] = value; }) }))),
    { label: name + " " + at + " removed", texts: edited(registers => { registers[name].splice(at, 1); }) },
    { label: name + " " + at + " repeated", texts: edited(registers => { registers[name].push({ ...registers[name][at] }); }) },
  ])),
  // An assumption that cites the complete records of the next row. Only its id still names the old question.
  ...[0, 1, 2].map(at => ({ label: "assumptions " + at + " moved", texts: edited(({ assumptions }) => {
    const { question, decision } = synthetic().assumptions[(at + 1) % 3];
    Object.assign(assumptions[at], { question, decision });
  }) }))];
  assert.equal(cases.length, 1 + 3 * (18 * values.length + 3 * 2) + 3);
  const runs = await Promise.all(PROFILES.map(profile => gate(profile, cases.map(({ texts }) => texts))));
  const reasons = new Set<string>();
  PROFILES.forEach((profile, run) => {
    let resolved = 0;
    cases.forEach(({ label: edit, texts }, at) => audit(profile, texts).forEach(({ id, verdict, reason }, i) => {
      const label = [profile, id, reason, "after", edit].join(" ");
      if (verdict === "assumed") {
        const row = (JSON.parse(texts[FILES.assumptions]) as Row[]).find(entry => entry.id === id);
        assert.ok(row, label);
        assert.deepEqual(runs[run][at][i], descriptor(row, profile), label);
        resolved++;
      } else {
        assert.equal(runs[run][at][i], UNAVAILABLE, label);
        reasons.add(String(reason));
      }
    }));
    // Most edits touch one assumption. The others in scope still resolve.
    const scoped = synthetic().assumptions.filter(row => (row.profiles as string[]).includes(profile)).length;
    assert.ok(resolved > cases.length * scoped / 2 && resolved < cases.length * scoped, profile + " " + resolved);
  });
  // Together the edits reach every refusal that a list of keyed rows allows.
  const expected: GateAssumptionReason[] = ["not-registered", "duplicate-id", "incomplete-row", "unknown-question", "profile-not-in-scope",
    "decision-record-missing", "decision-record-duplicate", "fence-released", "decision-record-incomplete",
    "owner-answer-missing", "owner-answer-duplicate", "owner-answer-unrecorded", "id-prefix-mismatch"];
  assert.deepEqual([...reasons].sort(), [...expected].sort());
});

test("every shipped assumption meets the register rules and resolves unchanged", async () => {
  const texts = Object.fromEntries(NAMES.map(name =>
    [FILES[name], readFileSync(new URL("../../../../docs/frontier/" + FILES[name], import.meta.url), "utf8")]));
  const catalog = JSON.parse(texts[FILES.assumptions]) as Row[];
  const ids = catalog.map(row => row.id);
  assert.ok(ids.length > 0);
  const runs = await Promise.all(PROFILES.map(profile => gate(profile, [texts], ids)));
  PROFILES.forEach((profile, run) => {
    const scoped = catalog.map(row => (row.profiles as string[]).includes(profile));
    assert.deepEqual(runs[run], [catalog.map((row, at) => scoped[at] ? descriptor(row, profile) : UNAVAILABLE)], profile);
    assert.deepEqual(audit(profile, texts, ids).map(verdict => verdict.verdict),
      scoped.map(inScope => inScope ? "assumed" : "refused"), profile);
  });
});
