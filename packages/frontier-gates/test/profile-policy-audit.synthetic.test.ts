import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encodeBase58 } from "@bark/solana";
import { parseProfile, profile as loadedProfile } from "../src/profile.js";
import { flagEnabled } from "../src/flags.js";
import { OwnerDecisionPending, requireAssumption, requireDecision } from "../src/decisions.js";
import { ClusterNotAllowed, requireCluster } from "../src/cluster.js";
import { summarizeGateProfilePolicy, type GateBlocker, type GateProfilePolicyInput, type GateProfilePolicySummary }
  from "../src/profile-policy-audit.js";

// Synthetic inputs only: public genesis hashes, made-up local pins and made-up register rows.
// Nothing here signs, opens a key or reaches a network.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const PIN = encodeBase58(new Uint8Array(32).fill(42));
const OTHER_PIN = encodeBase58(new Uint8Array(32).fill(7));
// Valid base58 of the wrong width: no genesis hash, even when the local pin names it too.
const SHORT = encodeBase58(new Uint8Array(31).fill(42));
const LONG = encodeBase58(new Uint8Array(33).fill(42));
const STORE = "ASSUME-Q08-SYNTHETIC-STORE";
const DEVNET_ONLY = "DECISION-Q01-SYNTHETIC-DEVNET";

type Json = Record<string, unknown>;
function synthetic() {
  return {
    assumptions: [
      { id: STORE, question: "Q08", profiles: ["test", "localnet", "devnet"], source: "synthetic row",
        assumed: "synthetic store", restriction: "tests only", decision: "Q08" },
      { id: DEVNET_ONLY, question: "Q01", profiles: ["devnet"], source: "synthetic row",
        assumed: "devnet only", restriction: "tests only", decision: "N4" },
    ] as Json[],
    decisions: [
      { question: "Q08", status: "answered", source: "synthetic", answeredOn: "2026-12-21", fenceRelease: false },
      { question: "Q01", status: "unanswered", source: null, answeredOn: null, fenceRelease: false },
    ] as Json[],
    ownerAnswers: [
      { id: "Q08", qid: "Q08", status: "answered", source: "Charlie via T3", date: "2026-12-21" },
      { id: "N4", qid: "Q01", status: "unanswered", source: "", date: "", note: "synthetic open note" },
    ] as Json[],
  };
}
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}
const repo = new URL("../../../../", import.meta.url);
const register = (name: string) => JSON.parse(readFileSync(new URL("docs/frontier/" + name, repo), "utf8"));
const reviewed = deepFreeze({ assumptions: register("assumptions.json") as Json[],
  decisions: register("decisions.json").decisions as Json[], ownerAnswers: register("owner/decisions.json").decisions as Json[] });
const summarize = (input: GateProfilePolicyInput): GateProfilePolicySummary => summarizeGateProfilePolicy(input);

test("devnet profile reaches devnet with its assumption and flags off", () => {
  const summary = summarize({ profile: "devnet", cluster: { target: "devnet", genesisHash: DEVNET },
    assumptions: [STORE, DEVNET_ONLY], registers: synthetic(), flags: { F06: "off", F01: undefined } });
  assert.deepEqual(summary, {
    admitted: true,
    profile: { verdict: "admitted", value: "devnet", source: "explicit", reason: null },
    cluster: { target: "devnet", verdict: "admitted", reason: null },
    decisions: [],
    assumptions: [
      { id: STORE, question: "Q08", verdict: "assumed", reason: null },
      { id: DEVNET_ONLY, question: "Q01", verdict: "assumed", reason: null },
    ],
    flags: [{ item: "F01", verdict: "disabled", reason: null }, { item: "F06", verdict: "disabled", reason: null }],
    root: { verdict: "loads", reason: null },
    blockers: [],
  });
  // With nothing else requested, only the profile and the root import are judged.
  assert.deepEqual(summarize({ profile: "devnet" }), { admitted: true,
    profile: { verdict: "admitted", value: "devnet", source: "explicit", reason: null }, cluster: null,
    decisions: [], assumptions: [], flags: [], root: { verdict: "loads", reason: null }, blockers: [] });
});

test("localnet profile reaches only its own local pin", () => {
  const at = (genesisHash: unknown, localGenesis?: unknown) =>
    summarize({ profile: "localnet", cluster: { target: "localnet", genesisHash, localGenesis } });
  assert.deepEqual(at(PIN, PIN), { admitted: true,
    profile: { verdict: "admitted", value: "localnet", source: "explicit", reason: null },
    cluster: { target: "localnet", verdict: "admitted", reason: null },
    decisions: [], assumptions: [], flags: [], root: { verdict: "loads", reason: null }, blockers: [] });
  const refused = (reason: string) => ({ target: "localnet", verdict: "refused", reason });
  assert.deepEqual(at(PIN, OTHER_PIN).cluster, refused("genesis-mismatch"));
  assert.deepEqual(at(PIN).cluster, refused("genesis-mismatch"));
  assert.deepEqual(at(OTHER_PIN, PIN).cluster, refused("genesis-mismatch"));
  // A public cluster is never a local pin, even when the operator names it as one.
  assert.deepEqual(at(DEVNET, DEVNET).cluster, refused("public-cluster-pin"));
  assert.deepEqual(at(TESTNET, TESTNET).cluster, refused("public-cluster-pin"));
  assert.deepEqual(at(MAINNET, MAINNET).cluster, refused("mainnet-genesis"));
  assert.deepEqual(at(undefined, PIN).cluster, refused("genesis-unavailable"));
  assert.deepEqual(at(null, PIN).cluster, refused("genesis-unavailable"));
  for (const odd of [SHORT, LONG, 42, "", "0" + PIN.slice(1)]) assert.deepEqual(at(odd, odd).cluster, refused("genesis-malformed"));
  assert.deepEqual(at(PIN, PIN).blockers, []);
  assert.deepEqual(at(PIN, OTHER_PIN).blockers, [{ check: "cluster", subject: "localnet", reason: "genesis-mismatch" }]);
});

test("mainnet genesis is refused for every profile and target", () => {
  let checked = 0;
  for (const profile of ["test", "localnet", "devnet"]) {
    for (const target of ["devnet", "localnet"]) {
      for (const localGenesis of [undefined, MAINNET, PIN]) {
        const summary = summarize({ profile, cluster: { target, genesisHash: MAINNET, localGenesis } });
        assert.deepEqual(summary.cluster, { target, verdict: "refused", reason: "mainnet-genesis" });
        assert.deepEqual(summary.blockers, [{ check: "cluster", subject: target, reason: "mainnet-genesis" }]);
        assert.equal(summary.admitted, false);
        checked++;
      }
    }
  }
  assert.equal(checked, 18);
  // A target outside devnet and localnet is refused before its hash is read.
  for (const target of ["mainnet-beta", "mainnet", "testnet", "Devnet", "", undefined, null, 1]) {
    assert.deepEqual(summarize({ profile: "test", cluster: { target, genesisHash: DEVNET } }).cluster,
      { target: null, verdict: "refused", reason: "unknown-target" }, String(target));
  }
});

test("cluster verdicts agree with requireCluster under the loaded profile", async () => {
  const hashes: unknown[] = [DEVNET, TESTNET, MAINNET, PIN, OTHER_PIN, undefined, null, 42, "", "1".repeat(45),
    SHORT, LONG, "0" + PIN.slice(1), PIN + "1"];
  const locals: unknown[] = [undefined, PIN, OTHER_PIN, DEVNET, TESTNET, MAINNET, SHORT, LONG];
  const targets: unknown[] = ["devnet", "localnet", "testnet", "mainnet-beta", undefined];
  let admitted = 0;
  let compared = 0;
  for (const target of targets) for (const hash of hashes) for (const local of locals) {
    const real = await requireCluster({ getGenesisHash: async () => hash as string }, target as "devnet", local as string)
      .then(() => true, (error: unknown) => { assert.ok(error instanceof ClusterNotAllowed); return false; });
    const verdict = summarize({ profile: loadedProfile, cluster: { target, genesisHash: hash, localGenesis: local } }).cluster;
    assert.equal(verdict?.verdict === "admitted", real, [target, hash, local].map(String).join(" "));
    if (real) admitted++;
    compared++;
  }
  // devnet admits one hash with any of the eight pins; localnet admits each private pin against itself.
  assert.equal(compared, 560);
  assert.equal(admitted, { test: 10, devnet: 8, localnet: 2 }[loadedProfile]);
  // A failing provider reads as an unavailable hash on both sides.
  await assert.rejects(requireCluster({ getGenesisHash: async () => { throw new Error("rpc down"); } }, "devnet"),
    ClusterNotAllowed);
  assert.equal(summarize({ profile: loadedProfile, cluster: { target: "devnet", genesisHash: undefined } }).cluster?.reason,
    "genesis-unavailable");
});

test("profile admission matrix names which profile reaches which target", () => {
  const matrix = ["test", "localnet", "devnet"].map(profile => ["devnet", "localnet"].map(target => {
    const cluster = summarize({ profile,
      cluster: { target, genesisHash: target === "devnet" ? DEVNET : PIN, localGenesis: PIN } }).cluster;
    return cluster?.verdict === "admitted" ? "admitted" : cluster?.reason;
  }));
  assert.deepEqual(matrix, [
    ["admitted", "admitted"],
    ["profile-not-admitted", "admitted"],
    ["admitted", "profile-not-admitted"],
  ]);
  // The testnet hash never reaches devnet, under any profile.
  for (const profile of ["test", "devnet"]) {
    assert.equal(summarize({ profile, cluster: { target: "devnet", genesisHash: TESTNET } }).cluster?.reason, "genesis-mismatch");
  }
});

test("malformed or unset profile strings refuse every section", () => {
  const rest = { cluster: { target: "devnet", genesisHash: DEVNET }, decisions: ["Q08"], assumptions: [STORE],
    registers: synthetic(), flags: { F06: "devnet" } };
  const expected = (reason: string) => ({
    admitted: false,
    profile: { verdict: "refused", value: null, source: null, reason },
    cluster: { target: "devnet", verdict: "refused", reason: "profile-refused" },
    decisions: [{ question: "Q08", verdict: "refused", reason: "profile-refused" }],
    assumptions: [{ id: STORE, question: null, verdict: "refused", reason: "profile-refused" }],
    flags: [{ item: "F06", verdict: "refused", reason: "profile-refused" }],
    root: { verdict: "refused", reason: "profile-refused" },
    blockers: [
      { check: "profile", subject: null, reason },
      { check: "cluster", subject: "devnet", reason: "profile-refused" },
      { check: "decision", subject: "Q08", reason: "profile-refused" },
      { check: "assumption", subject: STORE, reason: "profile-refused" },
      { check: "flag", subject: "F06", reason: "profile-refused" },
      { check: "root", subject: null, reason: "profile-refused" },
    ],
  });
  assert.deepEqual(summarize({ ...rest, profile: undefined }), expected("unset"));
  const malformed: unknown[] = ["", "Test", "DEVNET", " devnet", "devnet ", "mainnet", "mainnet-beta", "testnet",
    "production", "unset", "test\0", "lo\u0441alnet", null, 1, true, ["test"], { toString: () => "test" }];
  for (const profile of malformed) assert.deepEqual(summarize({ ...rest, profile }), expected("unsupported"), String(profile));
  // The worker stand-in admits only an unset value, and only for the exact boolean.
  assert.deepEqual(summarize({ profile: undefined, nodeTestWorker: true }).profile,
    { verdict: "admitted", value: "test", source: "node-test-worker", reason: null });
  assert.deepEqual(summarize({ profile: "devnet", nodeTestWorker: true }).profile,
    { verdict: "admitted", value: "devnet", source: "explicit", reason: null });
  assert.equal(summarize({ profile: "mainnet", nodeTestWorker: true }).profile.reason, "unsupported");
  for (const worker of [1, "true", {}, false] as unknown as boolean[]) {
    assert.equal(summarize({ profile: undefined, nodeTestWorker: worker }).profile.reason, "unset");
  }
});

test("profile verdicts agree with parseProfile on seeded mutations", () => {
  let lcg = 0x5a17;
  const draw = () => (lcg = (Math.imul(lcg, 1664525) + 1013904223) >>> 0);
  const bases = ["test", "localnet", "devnet"];
  let admitted = 0;
  let compared = 0;
  for (let i = 0; i < 2000; i++) {
    const base = bases[draw() % 3];
    const at = draw() % (base.length + 1);
    const inserted = base.slice(0, at) + String.fromCharCode(draw() >>> 16) + base.slice(at);
    const cut = draw() % base.length;
    for (const value of [base, inserted, base.slice(0, cut) + base.slice(cut + 1), undefined]) {
      for (const worker of [false, true]) {
        let expected: string | null = null;
        try { expected = parseProfile(value, worker); } catch (error) { assert.ok(error instanceof OwnerDecisionPending); }
        const verdict = summarize({ profile: value, nodeTestWorker: worker }).profile;
        assert.deepEqual([verdict.verdict, verdict.value], [expected === null ? "refused" : "admitted", expected]);
        if (expected !== null) admitted++;
        compared++;
      }
    }
  }
  // One edit never turns lengths 4, 6 or 8 into another of them. Only the bases and the worker default pass.
  assert.equal(compared, 16000);
  assert.equal(admitted, 6000);
});

test("assumption verdicts agree with requireAssumption over the reviewed registers", () => {
  // scripts/frontier-source-policy.mjs admits only literal, registered ids in requireAssumption calls.
  // These cover each kind of row: a plain answer, an N4 owner row, the unanswered Q03 record,
  // a D-19 owner row and the settlement prefix rule.
  const direct: [string, () => { question: string; value: string }][] = [
    ["DECISION-Q01-CURVE-R", () => requireAssumption("DECISION-Q01-CURVE-R")],
    ["DECISION-Q01-FUNDED-LAUNCH", () => requireAssumption("DECISION-Q01-FUNDED-LAUNCH")],
    ["ASSUME-Q03-ZERO-FEE-PLANNING", () => requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING")],
    ["ASSUME-Q08-ACID-STORE", () => requireAssumption("ASSUME-Q08-ACID-STORE")],
    ["ASSUME-Q09-NO-CALIBRATION-SOURCE", () => requireAssumption("ASSUME-Q09-NO-CALIBRATION-SOURCE")],
    ["ASSUME-SETTLEMENT-OPTION-3", () => requireAssumption("ASSUME-SETTLEMENT-OPTION-3")],
  ];
  const summary = summarize({ profile: loadedProfile, assumptions: direct.map(([id]) => id), registers: reviewed });
  direct.forEach(([id, call], i) => {
    const real = call();
    assert.deepEqual(summary.assumptions[i], { id, question: real.question, verdict: "assumed", reason: null });
    assert.equal(reviewed.assumptions.find(row => row.id === id)?.assumed, real.value);
  });
  // guards.test.ts already proves in a child that every registered id resolves under `test`.
  const registered = reviewed.assumptions.map(row => row.id as string);
  assert.ok(registered.length >= direct.length);
  const all = summarize({ profile: "test", assumptions: registered, registers: reviewed }).assumptions;
  assert.deepEqual(all.map(verdict => [verdict.id, verdict.verdict]), registered.map(id => [id, "assumed"]));
  // Near misses of a registered id are no row at all, as in decisions.ts.
  const unknown = ["ASSUME-Q08-ACID-STOR", "ASSUME-Q08-ACID-STORE ", "assume-q08-acid-store", "", "ASSUME-Q99-NONE"];
  assert.deepEqual(summarize({ profile: loadedProfile, assumptions: unknown, registers: reviewed }).assumptions,
    unknown.map(id => ({ id, question: null, verdict: "refused", reason: "not-registered" })));
});

test("missing and malformed assumptions refuse with their own reason", () => {
  type Registers = ReturnType<typeof synthetic>;
  const verdictFor = (change: (registers: Registers) => void, id: unknown = STORE) => {
    const registers = synthetic();
    change(registers);
    return summarize({ profile: "test", assumptions: [id], registers }).assumptions[0];
  };
  const refused = (reason: string, question: string | null = "Q08", id: string | null = STORE) =>
    ({ id, question, verdict: "refused", reason });
  const store = (registers: Registers) => registers.assumptions[0];
  // The unchanged fixture is the control: it resolves.
  assert.deepEqual(verdictFor(() => {}), { id: STORE, question: "Q08", verdict: "assumed", reason: null });
  assert.deepEqual(verdictFor(() => {}, "ASSUME-Q08-MISSING"), refused("not-registered", null, "ASSUME-Q08-MISSING"));
  assert.deepEqual(verdictFor(() => {}, 8), refused("not-registered", null, null));
  assert.deepEqual(verdictFor(r => { r.assumptions.push({ ...store(r) }); }), refused("duplicate-id", null));
  assert.deepEqual(verdictFor(r => { store(r).question = 8; }), refused("incomplete-row", null));
  assert.deepEqual(verdictFor(r => { store(r).source = "  "; }), refused("incomplete-row"));
  assert.deepEqual(verdictFor(r => { delete store(r).assumed; }), refused("incomplete-row"));
  assert.deepEqual(verdictFor(r => { store(r).profiles = "test localnet devnet"; }), refused("incomplete-row"));
  assert.deepEqual(verdictFor(r => { store(r).profiles = ["devnet"]; }), refused("profile-not-in-scope"));
  assert.deepEqual(verdictFor(r => { r.decisions.shift(); }), refused("decision-record-missing"));
  assert.deepEqual(verdictFor(r => { r.decisions.push({ ...r.decisions[0] }); }), refused("decision-record-duplicate"));
  for (const release of [true, undefined, "false", 0, null]) {
    assert.deepEqual(verdictFor(r => { r.decisions[0].fenceRelease = release; }), refused("fence-released"), String(release));
  }
  assert.deepEqual(verdictFor(r => { r.decisions[0].answeredOn = " "; }), refused("decision-record-incomplete"));
  assert.deepEqual(verdictFor(r => { r.decisions[0].status = "open"; }), refused("decision-record-incomplete"));
  assert.deepEqual(verdictFor(r => { r.decisions[0].status = "unanswered"; }), refused("decision-record-incomplete"));
  assert.deepEqual(verdictFor(r => { r.ownerAnswers.shift(); }), refused("owner-answer-missing"));
  assert.deepEqual(verdictFor(r => { r.ownerAnswers[0].qid = "Q07"; }), refused("owner-answer-missing"));
  assert.deepEqual(verdictFor(r => { r.ownerAnswers.push({ ...r.ownerAnswers[0] }); }), refused("owner-answer-duplicate"));
  assert.deepEqual(verdictFor(r => { r.ownerAnswers[0].source = "T3"; }), refused("owner-answer-unrecorded"));
  assert.deepEqual(verdictFor(r => { r.ownerAnswers[0].date = ""; }), refused("owner-answer-unrecorded"));
  assert.deepEqual(verdictFor(r => { Object.assign(r.ownerAnswers[0], { status: "unanswered", note: " " }); }),
    refused("owner-answer-unrecorded"));
  // An id must name its own question, as requireAssumption demands.
  const renamed = "ASSUME-Q07-SYNTHETIC-STORE";
  assert.deepEqual(verdictFor(r => { store(r).id = renamed; }, renamed), refused("id-prefix-mismatch", "Q08", renamed));
  assert.deepEqual(summarize({ profile: "test", assumptions: [STORE] }).assumptions[0], refused("registers-unavailable", null));
  for (const change of [(r: Registers) => { (r as Json).assumptions = { 0: store(r) }; },
    (r: Registers) => { r.decisions.push(null as unknown as Json); },
    (r: Registers) => { r.ownerAnswers.push("Q08" as unknown as Json); }]) {
    assert.deepEqual(verdictFor(change), refused("registers-malformed", null));
  }
});

test("assumption scope follows the explicit profile, not the loaded one", () => {
  const scoped = (profile: string) => summarize({ profile, assumptions: [DEVNET_ONLY, STORE], registers: synthetic() });
  assert.deepEqual(scoped("devnet").assumptions.map(verdict => verdict.verdict), ["assumed", "assumed"]);
  for (const profile of ["test", "localnet"]) {
    const summary = scoped(profile);
    assert.deepEqual(summary.assumptions, [
      { id: DEVNET_ONLY, question: "Q01", verdict: "refused", reason: "profile-not-in-scope" },
      { id: STORE, question: "Q08", verdict: "assumed", reason: null },
    ]);
    assert.deepEqual(summary.blockers, [{ check: "assumption", subject: DEVNET_ONLY, reason: "profile-not-in-scope" }]);
  }
});

test("required owner decisions stay pending and unknown questions are refused", () => {
  const questions = Array.from({ length: 17 }, (_, i) => "Q" + String(i + 1).padStart(2, "0"));
  for (const question of questions) assert.throws(() => requireDecision(question as "Q01"), OwnerDecisionPending);
  const summary = summarize({ profile: "devnet", decisions: [...questions, "Q00", "Q18", "N4", "q01", 1] });
  assert.deepEqual(summary.decisions, [
    ...questions.map(question => ({ question, verdict: "pending", reason: "owner-decision-pending" })),
    ...["Q00", "Q18", "N4", "q01", null].map(question => ({ question, verdict: "refused", reason: "unknown-question" })),
  ]);
  assert.equal(summary.admitted, false);
  assert.deepEqual(summary.blockers.map(blocker => blocker.check), Array(22).fill("decision"));
  // One pending decision holds an otherwise admitted devnet run.
  const held = summarize({ profile: "devnet", cluster: { target: "devnet", genesisHash: DEVNET }, decisions: ["Q03"] });
  assert.deepEqual([held.admitted, held.blockers],
    [false, [{ check: "decision", subject: "Q03", reason: "owner-decision-pending" }]]);
});

test("flag map follows flags.ts, and enabled flags hold the root import", () => {
  const run = (profile: string, flags: Record<string, unknown>) => {
    const summary = summarize({ profile, flags });
    return [summary.flags.map(flag => [flag.item, flag.verdict, flag.reason]), summary.root, summary.admitted];
  };
  const loads = { verdict: "loads", reason: null };
  assert.deepEqual(run("devnet", { F17: undefined, F01: "off" }), [[["F01", "disabled", null], ["F17", "disabled", null]], loads, true]);
  assert.deepEqual(run("devnet", { F06: "devnet" }),
    [[["F06", "enabled", null]], { verdict: "refused", reason: "owner-decision-pending" }, false]);
  // Another profile's name is not "on"; flags.ts throws at load.
  assert.deepEqual(run("test", { F06: "devnet" }),
    [[["F06", "refused", "invalid-value"]], { verdict: "refused", reason: "invalid-flag" }, false]);
  for (const value of ["1", "on", "true", "", "OFF", " off", "test ", true, 1, null, {}]) {
    assert.deepEqual(run("test", { F02: value }),
      [[["F02", "refused", "invalid-value"]], { verdict: "refused", reason: "invalid-flag" }, false], String(value));
  }
  // An invalid flag outranks an enabled one: the module never loads.
  assert.deepEqual(run("localnet", { F02: "devnet", F01: "localnet" })[1], { verdict: "refused", reason: "invalid-flag" });
  // Unknown keys are refused here but leave the root import as flags.ts would.
  assert.deepEqual(run("test", { f01: "test", F18: "test", F1: "test", F00: "off" }), [[
    ["F00", "refused", "unknown-item"], ["F1", "refused", "unknown-item"],
    ["F18", "refused", "unknown-item"], ["f01", "refused", "unknown-item"]], loads, false]);
  assert.deepEqual(run("test", { Z: "off", F17: "off", F02: "test" }), [[["F02", "enabled", null], ["F17", "disabled", null],
    ["Z", "refused", "unknown-item"]], { verdict: "refused", reason: "owner-decision-pending" }, false]);
});

test("flag item names agree with flagEnabled", () => {
  const names = [...Array.from({ length: 20 }, (_, i) => "F" + String(i).padStart(2, "0")),
    "F1", "F001", "f01", " F01", "F01 ", "F01\n", "F", "", "FF01", "F1O", "F\u0661\u0662"];
  let known = 0;
  for (const name of names) {
    let real = true;
    try { flagEnabled(name); } catch { real = false; }
    const verdict = summarize({ profile: loadedProfile, flags: { [name]: "off" } }).flags;
    assert.deepEqual(verdict, [{ item: name, verdict: real ? "disabled" : "refused", reason: real ? null : "unknown-item" }],
      JSON.stringify(name));
    if (real) known++;
  }
  assert.equal(known, 17);
});

test("admitted means every section passed and blockers keep section order", () => {
  let lcg = 0x0b1d;
  const draw = (n: number) => (lcg = (Math.imul(lcg, 1664525) + 1013904223) >>> 0) % n;
  const profiles = [undefined, "test", "localnet", "devnet", "mainnet", ""];
  const clusters = [undefined, { target: "devnet", genesisHash: DEVNET }, { target: "localnet", genesisHash: PIN, localGenesis: PIN },
    { target: "devnet", genesisHash: MAINNET }, { target: "localnet", genesisHash: DEVNET, localGenesis: DEVNET },
    { target: "testnet", genesisHash: TESTNET }];
  const flagValues = [undefined, "off", "test", "devnet", "1"];
  const order = ["profile", "cluster", "decision", "assumption", "flag", "root"];
  const seen = { admitted: 0, held: 0 };
  for (let i = 0; i < 600; i++) {
    const flags: Record<string, unknown> = {};
    if (draw(2)) flags.F06 = flagValues[draw(flagValues.length)];
    if (draw(4) === 0) flags.F99 = "off";
    const summary = summarize({ profile: profiles[draw(profiles.length)], nodeTestWorker: draw(2) === 1,
      cluster: clusters[draw(clusters.length)], decisions: draw(3) === 0 ? ["Q05"] : [],
      assumptions: [STORE, DEVNET_ONLY, "ASSUME-Q08-MISSING"].filter(() => draw(3) === 0), registers: synthetic(), flags });
    const passed = summary.profile.verdict === "admitted" && (summary.cluster === null || summary.cluster.verdict === "admitted")
      && summary.decisions.length === 0 && summary.assumptions.every(a => a.verdict === "assumed")
      && summary.flags.every(f => f.verdict === "disabled") && summary.root.verdict === "loads";
    assert.equal(summary.admitted, passed);
    assert.equal(summary.admitted, summary.blockers.length === 0);
    const ranks = summary.blockers.map((blocker: GateBlocker) => order.indexOf(blocker.check));
    assert.ok(ranks.every((rank, at) => rank >= 0 && (at === 0 || rank >= ranks[at - 1])), JSON.stringify(summary.blockers));
    seen[summary.admitted ? "admitted" : "held"]++;
  }
  assert.ok(seen.admitted >= 10 && seen.held >= 10, JSON.stringify(seen));
});

test("summary is deterministic and leaves frozen input untouched", () => {
  const input = deepFreeze({ profile: "localnet", cluster: { target: "localnet", genesisHash: PIN, localGenesis: OTHER_PIN },
    decisions: ["Q01"], assumptions: [STORE, "ASSUME-Q08-MISSING"], registers: synthetic(),
    flags: { Z: "off", F09: "localnet", F02: "off" } });
  const first = summarize(input);
  const second = summarize(input);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.deepEqual(first.flags.map(flag => flag.item), ["F02", "F09", "Z"]);
  // Flag key insertion order does not change the result.
  assert.deepEqual(summarize({ ...input, flags: { F02: "off", F09: "localnet", Z: "off" } }), first);
  assert.deepEqual(first.blockers, [
    { check: "cluster", subject: "localnet", reason: "genesis-mismatch" },
    { check: "decision", subject: "Q01", reason: "owner-decision-pending" },
    { check: "assumption", subject: "ASSUME-Q08-MISSING", reason: "not-registered" },
    { check: "flag", subject: "Z", reason: "unknown-item" },
    { check: "root", subject: null, reason: "owner-decision-pending" },
  ]);
});
