import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import { ClusterNotAllowed, requireCluster } from "../src/cluster.js";
import { OwnerDecisionPending } from "../src/decisions.js";
import { parseProfile, profile as loadedProfile } from "../src/profile.js";

// Class C4 invariants of the real gates. guards.test.ts covers the shipped registers and the signer;
// profile-policy-audit.synthetic.test.ts covers the dry-run mirror. This file covers what they leave open.
// Synthetic only: public genesis hashes, made-up pins and register rows, stub providers. Offline.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const PIN = encodeBase58(new Uint8Array(32).fill(42));
const OTHER_PIN = encodeBase58(new Uint8Array(32).fill(7));
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const PROFILES = ["test", "localnet", "devnet"];
const ITEMS = Array.from({ length: 17 }, (_, i) => "F" + String(i + 1).padStart(2, "0"));
const QUESTIONS = Array.from({ length: 17 }, (_, i) => "Q" + String(i + 1).padStart(2, "0"));
// Must never come back in an error.
const MARKER = "synthetic-marker-value";

type Target = Parameters<typeof requireCluster>[1];
const reports = (hash: unknown) => ({ getGenesisHash: async () => hash as string });
/** True when admitted. Any refusal other than the one fixed ClusterNotAllowed fails the test. */
async function admits(provider: unknown, target: unknown, local?: unknown): Promise<boolean> {
  try {
    await requireCluster(provider as ReturnType<typeof reports>, target as Target, local as string | undefined);
    return true;
  } catch (error) {
    assert.ok(error instanceof ClusterNotAllowed, String(error));
    assert.equal(error.name, "ClusterNotAllowed");
    // One wording for every cause: no hash, target or provider message reaches a caller.
    assert.equal(error.message, "Cluster identity unavailable or disallowed");
    assert.equal(error.cause, undefined);
    return false;
  }
}

type Reply = { value: unknown } | { refused: [name: string, message: string] };
/** Runs `body` in a fresh worker whose whole environment is `settings`, so the gates load again. */
function underSettings(settings: Record<string, string>, body: string): Promise<Reply> {
  const source = `import { parentPort } from "node:worker_threads";
    const at = name => new URL(name, ${JSON.stringify(new URL("../src/", import.meta.url).href)}).href;
    let reply;
    try { reply = { value: await (async () => { ${body} })() }; }
    catch (error) { reply = { refused: [error.name, error.message] }; }
    parentPort.postMessage(reply);`;
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(source)), { env: settings, execArgv: [] });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", code => reject(new Error("worker ended without a reply, code " + code)));
  });
}
const flagSettings = (profile: string, flags: Record<string, string> = {}) => ({ BARK_FRONTIER_PROFILE: profile,
  ...Object.fromEntries(Object.entries(flags).map(([item, value]) => ["BARK_FRONTIER_" + item, value])) });
/** What flags.js answers under these settings: the enabled items and anyFlagEnabled, or its refusal to load. */
const flagsUnder = (profile: string, flags: Record<string, string> = {}) => underSettings(flagSettings(profile, flags),
  `const { flagEnabled, anyFlagEnabled } = await import(at("flags.js"));
   return { on: ${JSON.stringify(ITEMS)}.filter(item => flagEnabled(item)), any: anyFlagEnabled };`);

test("cluster guard asks the provider once per check and remembers no earlier verdict", async () => {
  // One provider that changes its answer, like an endpoint swapped behind the same URL.
  const answers = [DEVNET, MAINNET, DEVNET, TESTNET, PIN, DEVNET];
  let reads = 0;
  const provider = { getGenesisHash: async () => answers[reads++] };
  const verdicts: boolean[] = [];
  for (let i = 0; i < answers.length; i++) {
    verdicts.push(await admits(provider, "devnet", PIN));
    assert.equal(reads, i + 1);
  }
  assert.deepEqual(verdicts, [true, false, true, false, false, true]);
  // Overlapping checks keep their own answers.
  assert.deepEqual(await Promise.all([admits(reports(DEVNET), "devnet"), admits(reports(MAINNET), "devnet"),
    admits(reports(PIN), "localnet", PIN), admits(reports(PIN), "localnet", OTHER_PIN)]), [true, false, true, false]);
  // The provider is called as a method, so a class-based client keeps its `this`.
  class Client { readonly #hash = DEVNET; async getGenesisHash() { return this.#hash; } }
  assert.equal(await admits(new Client(), "devnet"), true);
});

test("no single-character change to an admitted genesis hash is admitted", async () => {
  for (const [hash, target] of [[DEVNET, "devnet"], [PIN, "localnet"]]) {
    assert.equal(await admits(reports(hash), target, PIN), true);
    const changed = new Set<string>();
    for (let at = 0; at < hash.length; at++) {
      const [before, digit, after] = [hash.slice(0, at), hash[at], hash.slice(at + 1)];
      changed.add(before + DIGITS[(DIGITS.indexOf(digit) + 1) % DIGITS.length] + after); // next base58 digit
      changed.add(before + "0" + after); // not a base58 digit
      changed.add(before + after); // dropped
      changed.add(before + digit + digit + after); // doubled
      const flipped = digit === digit.toLowerCase() ? digit.toUpperCase() : digit.toLowerCase();
      if (flipped !== digit) changed.add(before + flipped + after); // other letter case
    }
    for (const pad of [" ", "\n", "\0", "\u200b", "1"]) changed.add(pad + hash).add(hash + pad);
    changed.add(hash.toLowerCase()).add(hash.toUpperCase());
    assert.ok(!changed.has(hash));
    // Most substitutions stay well-formed 32-byte hashes, so only the exact comparison can refuse them.
    const wellFormed = [...changed].filter(value => !/[^1-9A-HJ-NP-Za-km-z]/.test(value) && decodeBase58(value).length === 32);
    assert.ok(wellFormed.length >= 40, String(wellFormed.length));
    for (const value of changed) assert.equal(await admits(reports(value), target, PIN), false, JSON.stringify(value));
    // The pin side is exact too: a near miss in the operator's value refuses the right validator.
    if (target === "localnet") for (const value of changed) assert.equal(await admits(reports(hash), target, value), false);
  }
});

test("a failing, missing or non-string provider answer gets one fixed refusal", async () => {
  const failures: unknown[] = [
    { getGenesisHash: async () => { throw new Error(MARKER); } },
    { getGenesisHash: () => { throw new Error(MARKER); } }, // throws before any promise exists
    { getGenesisHash: () => Promise.reject(MARKER) }, // rejects with a bare string
    { get getGenesisHash() { throw new Error(MARKER); } },
    { getGenesisHash: DEVNET }, {}, null, undefined,
  ];
  for (const target of ["devnet", "localnet"]) {
    for (const provider of failures) assert.equal(await admits(provider, target, PIN), false);
    // Values that compare or print like the admitted hash are still no string. The pin repeats each.
    const hash = target === "devnet" ? DEVNET : PIN;
    for (const odd of [undefined, null, 0, 1n, true, [hash], new String(hash), { toString: () => hash }, Symbol(hash)]) {
      assert.equal(await admits(reports(odd), target, odd), false);
    }
  }
  assert.equal(await admits(reports(DEVNET), "devnet"), true);
});

test("only the exact target names are targets, and a public hash is never a local pin", async () => {
  const lookalikes: unknown[] = ["mainnet-beta", "mainnet", "testnet", "Devnet", "LOCALNET", " devnet", "devnet ", "test", "",
    undefined, null, 0, ["devnet"], new String("devnet"), { toString: () => "localnet" }];
  // Each hash is paired with itself as pin, so the target name is the only thing left to refuse.
  for (const target of lookalikes) for (const hash of [DEVNET, TESTNET, MAINNET, PIN]) {
    assert.equal(await admits(reports(hash), target, hash), false, String(target));
  }
  for (const hash of [DEVNET, TESTNET, MAINNET]) assert.equal(await admits(reports(hash), "localnet", hash), false, hash);
  // A pin of the wrong width admits nothing either, even when the validator reports that same value.
  for (const width of [0, 1, 31, 33, 64]) {
    const hash = encodeBase58(new Uint8Array(width).fill(42));
    assert.equal(await admits(reports(hash), "localnet", hash), false, String(width));
  }
  // An empty or absent pin admits nothing, whatever the validator reports.
  for (const local of [undefined, null, ""]) for (const hash of [PIN, "", undefined, null]) {
    assert.equal(await admits(reports(hash), "localnet", local), false);
  }
  // Current behaviour, worth a follow-up: an all-zero hash is 32 valid bytes, so it is accepted as a pin.
  const zero = encodeBase58(new Uint8Array(32));
  assert.equal(await admits(reports(zero), "localnet", zero), true);
  assert.equal(await admits(reports(zero), "localnet", PIN), false);
});

test("devnet and localnet profiles admit only their own target", async () => {
  const axes = { targets: ["devnet", "localnet", "testnet", "mainnet-beta", "test"],
    hashes: [DEVNET, TESTNET, MAINNET, PIN, OTHER_PIN, ""], pins: [undefined, DEVNET, TESTNET, MAINNET, PIN, OTHER_PIN, ""] };
  const body = `const { requireCluster } = await import(at("cluster.js"));
    const admitted = []; let checked = 0;
    for (const target of ${JSON.stringify(axes.targets)}) for (const hash of ${JSON.stringify(axes.hashes)})
      for (const pin of [undefined, ...${JSON.stringify(axes.pins.slice(1))}]) {
        checked++;
        try { await requireCluster({ getGenesisHash: async () => hash }, target, pin); admitted.push([target, hash, pin]); }
        catch (error) { if (error.name !== "ClusterNotAllowed") throw error; }
      }
    return { checked, admitted };`;
  const checked = axes.targets.length * axes.hashes.length * axes.pins.length;
  const onDevnet = axes.pins.map(pin => ["devnet", DEVNET, pin]); // the devnet target ignores the local pin
  const onLocalnet = [PIN, OTHER_PIN].map(pin => ["localnet", pin, pin]);
  const [devnet, localnet, both] = await Promise.all(["devnet", "localnet", "test"].map(name => underSettings(flagSettings(name), body)));
  assert.deepEqual(devnet, { value: { checked, admitted: onDevnet } });
  assert.deepEqual(localnet, { value: { checked, admitted: onLocalnet } });
  assert.deepEqual(both, { value: { checked, admitted: [...onDevnet, ...onLocalnet] } });
});

test("profile names pass unchanged and every one-edit neighbour is refused", () => {
  const near = new Set<string>();
  for (const name of PROFILES) {
    for (const worker of [undefined, false, true]) assert.equal(parseProfile(name, worker), name);
    for (let at = 0; at < name.length; at++) {
      const [before, letter, after] = [name.slice(0, at), name[at], name.slice(at + 1)];
      near.add(before + after); // dropped
      near.add(before + letter + letter + after); // doubled
      near.add(before + letter.toUpperCase() + after);
      near.add(before + String.fromCharCode(letter.charCodeAt(0) + 1) + after);
      near.add(before + String.fromCharCode(letter.charCodeAt(0) + 0xfee0) + after); // full-width form
      if (after && after[0] !== letter) near.add(before + after[0] + letter + after.slice(1)); // swapped
    }
    for (const pad of [" ", "\t", "\n", "\0", "\ufeff", "\u200b", "\u0301", "\"", ","]) near.add(pad + name).add(name + pad);
    for (const other of [...PROFILES, "mainnet"]) near.add(name + other).add(name + "," + other);
  }
  for (const name of ["", "mainnet", "mainnet-beta", "testnet", "production", "local", "dev", "off", "undefined", "null"]) near.add(name);
  assert.ok(near.size > 150 && !PROFILES.some(name => near.has(name)), String(near.size));
  for (const value of near) for (const worker of [false, true]) {
    assert.throws(() => parseProfile(value, worker), { name: "OwnerDecisionPending", message: "Unsupported frontier profile" },
      JSON.stringify(value));
  }
});

test("a profile must be a string; the worker default covers only an unset one", () => {
  const unset = { name: "OwnerDecisionPending", message: "Frontier profile unset; set BARK_FRONTIER_PROFILE explicitly" };
  const unsupported = { name: "OwnerDecisionPending", message: "Unsupported frontier profile" };
  assert.throws(() => parseProfile(undefined), OwnerDecisionPending);
  for (const worker of [undefined, false]) assert.throws(() => parseProfile(undefined, worker), unset);
  assert.equal(parseProfile(undefined, true), "test");
  const odd: unknown[] = [null, 0, NaN, 0n, false, true, Symbol("test"), () => "test", ["test"], ["devnet"], {},
    new String("test"), { toString: () => "test" }, { valueOf: () => "devnet" }, new Error("test")];
  for (const value of odd) for (const worker of [false, true]) assert.throws(() => parseProfile(value, worker), unsupported);
  // The refusal never repeats the value, as that may be a misplaced secret.
  assert.throws(() => parseProfile(MARKER, true), unsupported);
});

test("each flag variable enables its own item and no other", async () => {
  // Every item gets its own five-bit code. Run k enables the items whose bit k is set, so the runs
  // in which an item is on spell its code. A variable read for the wrong item spells another code.
  const code = (item: string) => ITEMS.indexOf(item) + 1;
  const runs = await Promise.all([0, 1, 2, 3, 4].map(bit => flagsUnder("devnet",
    Object.fromEntries(ITEMS.map(item => [item, code(item) >> bit & 1 ? "devnet" : "off"])))));
  const spelled = Object.fromEntries(ITEMS.map(item => [item, 0]));
  runs.forEach((reply, bit) => {
    assert.ok("value" in reply, JSON.stringify(reply));
    const { on, any } = reply.value as { on: string[]; any: boolean };
    assert.equal(any, true);
    for (const item of on) spelled[item] += 1 << bit;
  });
  assert.deepEqual(spelled, Object.fromEntries(ITEMS.map(item => [item, code(item)])));
});

test("anyFlagEnabled is false until one known flag names the loaded profile", async () => {
  const none = { value: { on: [], any: false } };
  const only = (item: string) => ({ value: { on: [item], any: true } });
  const everyOff = Object.fromEntries(ITEMS.map(item => [item, "off"]));
  // Current behaviour, worth a follow-up: a misspelled variable is ignored silently. It enables nothing.
  const misspelled = { F00: "localnet", F18: "localnet", F1: "localnet", f01: "localnet", F001: MARKER, F01_: "1" };
  assert.deepEqual(await Promise.all([flagsUnder("localnet"), flagsUnder("localnet", everyOff), flagsUnder("localnet", misspelled),
    flagsUnder("test", { F01: "test" }), flagsUnder("localnet", { ...everyOff, F17: "localnet" })]),
  [none, none, none, only("F01"), only("F17")]);
  // An item name is matched as text, but only a real string can find an enabled item.
  assert.deepEqual(await underSettings(flagSettings("devnet", { F01: "devnet" }),
    `const { flagEnabled } = await import(at("flags.js"));
     const ask = item => { try { return flagEnabled(item); } catch (error) { return error.message; } };
     return [ask("F01"), ask("F02"), ask(["F01"]), ask("F18"), ask("BARK_FRONTIER_F01"), ask("devnet"), ask(undefined)];`),
  { value: [true, false, false, ...Array(4).fill("Unknown frontier item")] });
});

test("a flag value other than off or the loaded profile refuses the whole module", async () => {
  const refusal = (item: string) => ({ refused: ["Error", "Invalid flag for " + item] });
  // The message names the item only. MARKER stands for a secret pasted into the wrong variable.
  const values = ["", "1", "true", "on", "OFF", "off ", "Devnet", " devnet", "test", "localnet", "mainnet", MARKER];
  const replies = await Promise.all(values.map(value => flagsUnder("devnet", { F09: value })));
  replies.forEach((reply, i) => assert.deepEqual(reply, refusal("F09"), JSON.stringify(values[i])));
  // Several bad values always report the lowest item, in whatever order they were set.
  // A valid flag next to a bad one does not rescue the load. The profile is judged first.
  assert.deepEqual(await Promise.all([flagsUnder("test", { F16: "1", F04: "1", F11: "1" }),
    flagsUnder("test", { F11: "1", F04: "1", F16: "1" }), flagsUnder("test", { F01: "test", F17: "devnet" }),
    flagsUnder("mainnet", { F01: "mainnet" }), underSettings({}, `await import(at("flags.js"));`)]),
  [refusal("F04"), refusal("F04"), refusal("F17"), { refused: ["OwnerDecisionPending", "Unsupported frontier profile"] },
    { refused: ["OwnerDecisionPending", "Frontier profile unset; set BARK_FRONTIER_PROFILE explicitly"] }]);
});

type Decisions = typeof import("../src/decisions.js");
type Row = Record<string, unknown>;
interface Registers { assumptions: Row[]; decisions: Row[]; ownerAnswers: Row[] }
// The source policy allows only registered ids in a call. Every other value here is made up.
function synthetic(): Registers {
  return {
    assumptions: [
      { id: "ASSUME-Q08-ACID-STORE", question: "Q08", decision: "Q08", profiles: [...PROFILES], source: "synthetic source",
        assumed: "synthetic store", restriction: "synthetic restriction" },
      { id: "DECISION-Q02-WALLET-PILOT", question: "Q02", decision: "D-02", profiles: [...PROFILES], source: "synthetic pilot source",
        assumed: "synthetic pilot", restriction: "synthetic pilot restriction" },
      { id: "ASSUME-SETTLEMENT-OPTION-3", question: "Q01", decision: "SETTLEMENT", profiles: [...PROFILES], source: "synthetic option source",
        assumed: "synthetic option", restriction: "synthetic option restriction" },
    ],
    decisions: [
      { question: "Q08", status: "answered", source: "synthetic", answeredOn: "2026-12-22", fenceRelease: false },
      { question: "Q02", status: "unanswered", source: null, answeredOn: null, fenceRelease: false },
      { question: "Q01", status: "answered", source: "synthetic", answeredOn: "2026-12-22", fenceRelease: false },
    ],
    ownerAnswers: [
      { id: "Q08", qid: "Q08", status: "answered", source: "Charlie via T3", date: "2026-12-22" },
      { id: "D-02", qid: "Q02", status: "unanswered", source: "", date: "", note: "synthetic open note" },
      { id: "SETTLEMENT", qid: "Q01", status: "answered", source: "Charlie via T3", date: "2026-12-22" },
    ],
  };
}
let loads = 0;
/**
 * A fresh instance of the built decisions.js, reading these register texts instead of the reviewed files.
 * Only its own `node:fs` import is replaced, so it shares profile.js and errors.js with this file.
 */
async function withRegisterTexts(texts: Record<string, string>): Promise<Decisions> {
  const url = new URL("../src/decisions.js?synthetic=" + ++loads, import.meta.url).href;
  const stand = `const texts = new Map(${JSON.stringify(Object.entries(texts))});
    export function readFileSync(file) {
      const name = String(file).split("/docs/frontier/")[1];
      if (!texts.has(name)) throw new Error("unexpected register " + file);
      return texts.get(name);
    }`;
  const hooks = registerHooks({ resolve: (specifier, context, next) => specifier === "node:fs" && context.parentURL === url
    ? { url: "data:text/javascript," + encodeURIComponent(stand), shortCircuit: true } : next(specifier, context) });
  try { return await import(url) as Decisions; } finally { hooks.deregister(); }
}
const withRegisters = ({ assumptions, decisions, ownerAnswers }: Registers) => withRegisterTexts({
  "assumptions.json": JSON.stringify(assumptions), "decisions.json": JSON.stringify({ decisions }),
  "owner/decisions.json": JSON.stringify({ decisions: ownerAnswers }) });
async function edited(edit: (registers: Registers) => void): Promise<Decisions> {
  const registers = synthetic();
  edit(registers);
  return withRegisters(registers);
}
const store = (gates: Decisions) => gates.requireAssumption("ASSUME-Q08-ACID-STORE");
const pilot = (gates: Decisions) => gates.requireAssumption("DECISION-Q02-WALLET-PILOT");
const option = (gates: Decisions) => gates.requireAssumption("ASSUME-SETTLEMENT-OPTION-3");
const unavailable = (error: unknown) => {
  assert.ok(error instanceof OwnerDecisionPending, String(error));
  assert.equal(error.message, "Assumption unavailable");
  return true;
};

test("requireDecision refuses every question whatever the registers claim", async () => {
  const released = (row: Row) => Object.assign(row, { status: "answered", source: "synthetic", answeredOn: "2026-12-22", fenceRelease: true });
  const instances = await Promise.all([
    edited(registers => { registers.decisions = QUESTIONS.map(question => released({ question })); }),
    edited(registers => { registers.decisions = QUESTIONS.map(question => ({ question, status: "approved", fenceRelease: true })); }),
    withRegisters({ assumptions: [], decisions: [], ownerAnswers: [] }),
  ]);
  for (const gates of instances) for (const question of [...QUESTIONS, "N6", "Q99", ""]) {
    assert.throws(() => gates.requireDecision(question as "Q01"),
      { name: "OwnerDecisionPending", message: "Owner decision and independent review required for " + question });
  }
  // A claimed release retires the assumption instead of approving it.
  assert.throws(() => store(instances[0]), unavailable);
});

test("a resolved assumption is a frozen copy of its own row, marked as assumed", async () => {
  const gates = await withRegisters(synthetic());
  const resolved = store(gates);
  assert.deepEqual(resolved, { id: "ASSUME-Q08-ACID-STORE", question: "Q08", status: "assumed", value: "synthetic store",
    restriction: "synthetic restriction", source: "synthetic source", profile: loadedProfile });
  // An open question with a note resolves too, and neither state is ever reported as a decision.
  assert.deepEqual([pilot(gates), option(gates)].map(row => [row.question, row.value, row.status]),
    [["Q02", "synthetic pilot", "assumed"], ["Q01", "synthetic option", "assumed"]]);
  assert.throws(() => { (resolved as { status: string }).status = "approved"; }, TypeError);
  assert.throws(() => { (resolved as unknown as Row).fenceRelease = true; }, TypeError);
  // Each call builds its own object, so callers share no state.
  assert.notEqual(store(gates), resolved);
  assert.deepEqual(store(gates), resolved);
});

test("an assumption with a missing, duplicated or unconfirmed entry is refused", async () => {
  const cases: [label: string, edit: (registers: Registers) => void][] = [
    ["no assumption rows", r => { r.assumptions = []; }],
    ["assumption row removed", r => { r.assumptions.shift(); }],
    ["assumption id in another case", r => { r.assumptions[0].id = "assume-q08-acid-store"; }],
    ["assumption listed twice", r => { r.assumptions.push({ ...r.assumptions[0] }); }],
    ["blank assumption source", r => { r.assumptions[0].source = " \t"; }],
    ["blank assumed value", r => { r.assumptions[0].assumed = "\n"; }],
    ["no decision record", r => { r.decisions.shift(); }],
    ["decision record listed twice", r => { r.decisions.push({ ...r.decisions[0] }); }],
    ["contradicting second decision record", r => { r.decisions.push({ ...r.decisions[0], fenceRelease: true }); }],
    ["fence released", r => { r.decisions[0].fenceRelease = true; }],
    ["fence state missing", r => { delete r.decisions[0].fenceRelease; }],
    ["fence state falsy but not false", r => { r.decisions[0].fenceRelease = 0; }],
    ["fence state null", r => { r.decisions[0].fenceRelease = null; }],
    ["answered without a source", r => { r.decisions[0].source = null; }],
    ["answered with a blank date", r => { r.decisions[0].answeredOn = " "; }],
    ["answered with a numeric date", r => { r.decisions[0].answeredOn = 20261222; }],
    ["unanswered yet carrying a source", r => { Object.assign(r.decisions[0], { status: "unanswered", answeredOn: null }); }],
    ["unanswered yet carrying a date", r => { Object.assign(r.decisions[0], { status: "unanswered", source: null }); }],
    ["unanswered with fields left out", r => { r.decisions[0] = { question: "Q08", status: "unanswered", fenceRelease: false }; }],
    ["unknown record status", r => { r.decisions[0].status = "Answered"; }],
    ["unknown record status with empty fields", r => { Object.assign(r.decisions[0], { status: "open", source: null, answeredOn: null }); }],
    ["no owner row", r => { r.ownerAnswers.shift(); }],
    ["owner row for another question", r => { r.ownerAnswers[0].qid = "Q02"; }],
    ["owner row under another id", r => { r.ownerAnswers[0].id = "Q02"; }],
    ["owner row without a question", r => { delete r.ownerAnswers[0].qid; }],
    ["owner row listed twice", r => { r.ownerAnswers.push({ ...r.ownerAnswers[0] }); }],
    ["owner answer from an agent", r => { r.ownerAnswers[0].source = "T3"; }],
    ["owner answer without a date", r => { delete r.ownerAnswers[0].date; }],
    ["owner row unanswered without a note", r => { r.ownerAnswers[0].status = "unanswered"; }],
    ["owner row unanswered with a blank note", r => { Object.assign(r.ownerAnswers[0], { status: "unanswered", note: " " }); }],
    ["unknown owner status", r => { Object.assign(r.ownerAnswers[0], { status: "pending", note: "synthetic" }); }],
    // The next two point at complete records of another question, so only the id rule refuses.
    ["id naming another question", r => { Object.assign(r.assumptions[0], { question: "Q02", decision: "D-02" }); }],
    ["id outside the settlement exception", r => { Object.assign(r.assumptions[0], { question: "Q01", decision: "SETTLEMENT" }); }],
  ];
  assert.equal(new Set(cases.map(([label]) => label)).size, 33);
  for (const [label, edit] of cases) {
    const gates = await edited(edit);
    assert.throws(() => store(gates), unavailable, label);
  }
  // Control: without an edit the same rows resolve.
  assert.equal(store(await edited(() => {})).status, "assumed");
  // A broken entry takes down its own assumption only.
  const partial = await edited(registers => { registers.decisions.shift(); });
  assert.throws(() => store(partial), unavailable);
  assert.equal(pilot(partial).status, "assumed");
  // The settlement id is the one exception to the id rule, and only for its own question.
  const moved = await edited(registers => { Object.assign(registers.assumptions[2], { question: "Q08", decision: "Q08" }); });
  assert.throws(() => option(moved), unavailable);
});

test("an assumption resolves only under a profile its row lists", async () => {
  const scoped = (profiles: unknown) => edited(registers => { registers.assumptions[0].profiles = profiles; });
  assert.equal(store(await scoped([loadedProfile])).profile, loadedProfile);
  const others = PROFILES.filter(name => name !== loadedProfile);
  // The joined text contains the profile name, so a substring test would pass it.
  for (const profiles of [others, [], [loadedProfile.toUpperCase()], [loadedProfile + " "], [[loadedProfile]],
    PROFILES.join(" "), loadedProfile, { 0: loadedProfile }, null, undefined]) {
    const gates = await scoped(profiles);
    assert.throws(() => store(gates), unavailable, JSON.stringify(profiles));
  }
});

test("damaged register files never resolve an assumption", async () => {
  const texts = () => {
    const { assumptions, decisions, ownerAnswers } = synthetic();
    return { "assumptions.json": JSON.stringify(assumptions), "decisions.json": JSON.stringify({ decisions }),
      "owner/decisions.json": JSON.stringify({ decisions: ownerAnswers }) } as Record<string, string>;
  };
  assert.equal(store(await withRegisterTexts(texts())).status, "assumed");
  for (const name of Object.keys(texts())) {
    // Broken JSON or an unreadable file stops the module from loading.
    await assert.rejects(withRegisterTexts({ ...texts(), [name]: texts()[name].slice(0, -1) }), SyntaxError, name);
    const { [name]: _, ...rest } = texts();
    await assert.rejects(withRegisterTexts(rest), /unexpected register/, name);
    // JSON of the wrong shape loads, and then each assumption is refused like any other unavailable one.
    // assumption-register-shape.synthetic.test.ts covers the other shapes.
    for (const text of ["{}", "null", "[null]"]) {
      const misshapen = await withRegisterTexts({ ...texts(), [name]: text });
      for (const ask of [store, pilot, option]) assert.throws(() => ask(misshapen), unavailable, name + " " + text);
    }
  }
  const untyped = await edited(registers => { registers.assumptions[0].source = 8; });
  assert.throws(() => store(untyped), unavailable);
});

test("a blank restriction or owner date refuses its own assumption", async () => {
  // scripts/frontier-gates.mjs refuses an empty restriction in the reviewed file, and so does the gate.
  for (const restriction of ["", " ", undefined]) {
    const gates = await edited(registers => { registers.assumptions[0].restriction = restriction; });
    assert.throws(() => store(gates), unavailable, JSON.stringify(restriction));
    assert.equal(pilot(gates).restriction, "synthetic pilot restriction");
  }
  // An owner answer needs a date with text, as the decision register does.
  const undated = await edited(registers => { registers.ownerAnswers[0].date = " "; });
  assert.throws(() => store(undated), unavailable);
  assert.equal(option(undated).status, "assumed");
});
