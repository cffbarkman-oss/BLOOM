import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { checkPlannerOptions, previewConductAction, publishedConductCategories, type ConductEvidence } from "../src/conduct.js";
import { researchReport, serializeReport } from "../src/measurement.js";
import { summarizeConductProvenanceAudit, type ConductProposalCase, type ConductProvenanceAuditInput } from "../src/conduct-provenance-audit.js";
import { intents, trades, window } from "./fixtures/opening.synthetic.js";

// Synthetic fixtures only: no keys, no signing, no network, no mainnet.
const item = { synthetic: true, decisionRef: "case-A", category: "spam", action: "warn",
  kind: "direct-conduct-observation", itemRef: "observation-A", sourceRef: "origin-A" } as const;
const second = { ...item, itemRef: "observation-B", sourceRef: "origin-B" } as const;
const proposed = { decisionRef: item.decisionRef, category: item.category, action: item.action } as const;
const corroborated: ConductProposalCase = { proposed, evidence: [item, second] };
const claim = { ...intents[0], finalizedSignature: trades[0].projection.signature };
const report = researchReport(window, [trades[0]], [claim]);
type Report = typeof report;

const audit = (overrides: Partial<ConductProvenanceAuditInput> = {}) =>
  summarizeConductProvenanceAudit({ proposals: [corroborated], report, ...overrides });
const parsedReport = () => JSON.parse(serializeReport(report));
const noCounts = { previewed: 0, withheld: 0, "invalid-proposal": 0, "unpublished-category": 0, "conflicting-decision": 0 };
const blank = { decisionRef: null, category: null, action: null, label: null, preview: null };
const previewOf = (action: string, decisionRef = "case-A", profile = "test") => ({ synthetic: true, profile, decisionRef,
  category: "spam", action, appeal: { procedure: "ListingAppealModel", decisionRef } });

test("a corroborated published action under test provenance pins one consistent audit", () => {
  assert.deepEqual(audit(), {
    synthetic: true, assumption: "DECISION-Q04-CONDUCT", profile: "test", verdict: "consistent",
    planner: { status: "disabled", refused: [] },
    categories: ["phishing", "impersonation", "promotion", "harassment", "spam"],
    proposals: [{ index: 0, status: "previewed", decisionRef: "case-A", category: "spam", action: "warn",
      label: "spam, coordinated raids, appeals abuse", preview: previewOf("warn") }],
    counts: { ...noCounts, previewed: 1 },
    provenance: { report: "valid", window: "valid", reportProfile: "test" },
  });
});

test("each published category previews under its own published label", () => {
  const published = publishedConductCategories();
  assert.deepEqual(audit().categories, Object.keys(published));
  for (const [category, label] of Object.entries(published)) {
    const evidence = [item, second].map(row => ({ ...row, category })) as ConductEvidence[];
    const [row] = audit({ proposals: [{ proposed: { ...proposed, category } as typeof proposed, evidence }] }).proposals;
    assert.equal(row.status, "previewed");
    assert.equal(row.category, category);
    assert.equal(row.label, label);
    assert.equal(row.preview?.category, category);
  }
});

test("enabled or unknown planner controls refuse the audit and are named in sorted order", () => {
  const options = { zeta: false, "scheduled-opening": true, "native-fee-decay": false, "exclusive-relay": 1 };
  const reversed = Object.fromEntries(Object.entries(options).reverse());
  for (const given of [options, reversed]) {
    const summary = audit({ plannerOptions: given as never });
    assert.deepEqual(summary.planner, { status: "refused", refused: ["exclusive-relay", "scheduled-opening", "zeta"] });
    assert.equal(summary.verdict, "refused");
  }
  for (const given of [JSON.parse('{"__proto__": false}'), { constructor: false }, { "restricted-admission": "false" }]) {
    assert.deepEqual(audit({ plannerOptions: given }).planner.refused, Object.keys(given));
  }
  const disabled = { "scheduled-opening": false, "native-fee-decay": false, "restricted-admission": false, "exclusive-relay": false };
  for (const given of [undefined, {}, disabled]) {
    const summary = audit({ plannerOptions: given });
    assert.deepEqual(summary.planner, { status: "disabled", refused: [] });
    assert.equal(summary.verdict, "consistent");
  }
});

test("malformed planner options never pass as disabled", () => {
  // checkPlannerOptions alone lets these through, because they carry no own entries.
  assert.doesNotThrow(() => checkPlannerOptions(5 as never));
  assert.doesNotThrow(() => checkPlannerOptions([] as never));
  for (const given of [null, 5, "", "scheduled-opening", [], [false], true]) {
    const summary = audit({ plannerOptions: given as never });
    assert.deepEqual(summary.planner, { status: "malformed", refused: [] });
    assert.equal(summary.verdict, "refused");
  }
});

test("unpublished categories are refused before preview, whatever their evidence says", () => {
  const lookalike = { toString: () => "spam" };
  // The preview itself accepts this lookalike object, since hasOwn coerces it to a key.
  const lookalikeEvidence = [item, second].map(row => ({ ...row, category: lookalike })) as unknown as ConductEvidence[];
  assert.notEqual(previewConductAction({ ...proposed, category: lookalike } as never, lookalikeEvidence), null);
  for (const category of ["rugpull", "Spam", " spam", "__proto__", "toString", "constructor", "hasOwnProperty",
    "", 1, null, undefined, lookalike]) {
    const evidence = [item, second].map(row => ({ ...row, category })) as unknown as ConductEvidence[];
    const verifications = evidence.map(row => ({ ...row, reviewerRef: "reviewer-A" }));
    const summary = audit({ proposals: [{ proposed: { ...proposed, category } as never, evidence, verifications }] });
    assert.deepEqual(summary.proposals, [{ index: 0, status: "unpublished-category", decisionRef: "case-A",
      category: null, action: "warn", label: null, preview: null }]);
    assert.deepEqual(summary.counts, { ...noCounts, "unpublished-category": 1 });
    assert.equal(summary.verdict, "refused");
  }
});

test("malformed proposals are refused and echo no unchecked field", () => {
  const evidence = [item, second];
  const bad = [null, undefined, 5, "case-A", {}, { proposed: null, evidence }, { proposed: "case-A", evidence },
    { proposed: { ...proposed, decisionRef: "" }, evidence }, { proposed: { ...proposed, decisionRef: " case-A" }, evidence },
    { proposed: { ...proposed, decisionRef: 7 }, evidence }, { proposed: { ...proposed, action: "ban" }, evidence },
    { proposed: { ...proposed, action: undefined }, evidence }, { proposed, evidence: null }, { proposed, evidence: "ab" },
    { proposed, evidence: { 0: item, 1: second, length: 2 } }, { proposed, evidence, verifications: {} },
    { proposed, evidence, verifications: null }];
  for (const row of bad) {
    const summary = audit({ proposals: [row as never] });
    assert.deepEqual(summary.proposals, [{ index: 0, status: "invalid-proposal", ...blank }]);
    assert.equal(summary.verdict, "refused");
  }
});

test("uncorroborated evidence withholds a preview while the verdict stays consistent", () => {
  const verified = { ...item, reviewerRef: "reviewer-A" };
  const signals = ["trade-speed", "wallet-size", "early-buy"].map((kind, i) =>
    ({ ...item, kind, itemRef: "signal-" + i, sourceRef: "origin-" + i })) as unknown as ConductEvidence[];
  const cases: ConductProposalCase[] = [
    { proposed, evidence: [item] },
    { proposed, evidence: [item, { ...item, sourceRef: "origin-B" }, second] },
    { proposed, evidence: [item], verifications: [verified] },
    { proposed, evidence: [item], verifications: [{ ...verified, reviewerRef: item.sourceRef }] },
    { proposed, evidence: signals },
    { proposed, evidence: [item, null, 5] as unknown as ConductEvidence[] },
    { proposed, evidence: [] },
  ];
  const summary = audit({ proposals: cases });
  assert.deepEqual(summary.proposals.map(row => row.status),
    ["withheld", "withheld", "previewed", "withheld", "withheld", "withheld", "withheld"]);
  assert.deepEqual(summary.proposals[2].preview, previewOf("warn"));
  for (const row of summary.proposals.filter(row => row.status === "withheld")) {
    assert.deepEqual(row, { index: row.index, status: "withheld", decisionRef: "case-A", category: "spam", action: "warn",
      label: "spam, coordinated raids, appeals abuse", preview: null });
  }
  assert.deepEqual(summary.counts, { ...noCounts, previewed: 1, withheld: 6 });
  assert.equal(summary.verdict, "consistent");
});

test("one decision reference read two ways refuses each proposal using it", () => {
  const block = { ...corroborated, proposed: { ...proposed, action: "block" },
    evidence: [item, second].map(row => ({ ...row, action: "block" })) } as ConductProposalCase;
  const phishing = { ...corroborated, proposed: { ...proposed, category: "phishing" },
    evidence: [item, second].map(row => ({ ...row, category: "phishing" })) } as ConductProposalCase;
  const otherCase = { ...corroborated, proposed: { ...proposed, decisionRef: "case-B" },
    evidence: [item, second].map(row => ({ ...row, decisionRef: "case-B" })) } as ConductProposalCase;
  const ban = { proposed: { ...proposed, action: "ban" }, evidence: [item, second] } as unknown as ConductProposalCase;
  const rugpull = { proposed: { ...proposed, category: "rugpull" }, evidence: [] } as unknown as ConductProposalCase;
  const statuses = (proposals: ConductProposalCase[]) => audit({ proposals }).proposals.map(row => row.status);
  assert.deepEqual(statuses([corroborated, block]), ["conflicting-decision", "conflicting-decision"]);
  assert.deepEqual(statuses([phishing, corroborated]), ["conflicting-decision", "conflicting-decision"]);
  assert.deepEqual(statuses([corroborated, rugpull]), ["conflicting-decision", "unpublished-category"]);
  assert.deepEqual(statuses([corroborated, ban]), ["previewed", "invalid-proposal"]);
  assert.deepEqual(statuses([corroborated, otherCase, corroborated]), ["previewed", "previewed", "previewed"]);
  const contested = audit({ proposals: [corroborated, block] });
  assert.equal(contested.verdict, "refused");
  assert.deepEqual(contested.proposals[1], { index: 1, status: "conflicting-decision", decisionRef: "case-A",
    category: "spam", action: "block", label: "spam, coordinated raids, appeals abuse", preview: null });
  assert.equal(audit({ proposals: [corroborated, otherCase] }).verdict, "consistent");
});

test("broken window provenance refuses the audit at both checks", () => {
  const broken: unknown[] = [];
  for (const key of Object.keys(parsedReport().window.provenance)) {
    const changed = parsedReport();
    delete changed.window.provenance[key];
    broken.push(changed);
  }
  for (const [key, value] of [["profile", "devnet"], ["lane", "exclusive-relay"], ["genesisHash", "fixture-genesis"],
    ["cluster", "devnet"], ["synthetic", false], ["environment", "devnet"]] as const) {
    const changed = parsedReport();
    changed.window.provenance[key] = value;
    broken.push(changed);
  }
  for (const chain of ["devnet", "mainnet-beta", undefined]) {
    const changed = parsedReport();
    changed.window.chain = chain;
    broken.push(changed);
  }
  const detached = parsedReport();
  delete detached.window;
  broken.push(detached, null, undefined, {}, "report");
  for (const changed of broken) {
    const summary = audit({ report: changed as Report });
    assert.deepEqual(summary.provenance, { report: "invalid", window: "invalid", reportProfile: null });
    assert.equal(summary.verdict, "refused");
    assert.equal(summary.proposals[0].status, "previewed");
  }
  assert.deepEqual(audit({ report: parsedReport() }).provenance, { report: "valid", window: "valid", reportProfile: "test" });
});

test("stray evidence provenance or a damaged report refuses just the report", () => {
  const stray = parsedReport();
  stray.comparisons[0].pairs[0].provenance.lane = "fanout";
  const relabelled = parsedReport();
  relabelled.opening.provenance.profile = "devnet";
  const missing = { ...parsedReport(), baseline: undefined };
  const lane = { ...parsedReport(), baselineLane: "exclusive-relay" };
  const devnet = { ...parsedReport(), devnet: { status: "observed" } };
  for (const changed of [stray, relabelled, missing, lane, devnet]) {
    const summary = audit({ report: changed });
    assert.deepEqual(summary.provenance, { report: "invalid", window: "valid", reportProfile: null });
    assert.equal(summary.verdict, "refused");
  }
});

const auditUrl = new URL("../src/conduct-provenance-audit.js", import.meta.url).href;
const measurementUrl = new URL("../src/measurement.js", import.meta.url).href;
const fixtureUrl = new URL("./fixtures/opening.synthetic.js", import.meta.url).href;
const childScript = `
  import { summarizeConductProvenanceAudit } from ${JSON.stringify(auditUrl)};
  import { researchReport, serializeReport } from ${JSON.stringify(measurementUrl)};
  import { intents, trades, window } from ${JSON.stringify(fixtureUrl)};
  const claim = { ...intents[0], finalizedSignature: trades[0].projection.signature };
  const report = researchReport(window, [trades[0]], [claim]);
  const proposals = [{ proposed: ${JSON.stringify(proposed)}, evidence: ${JSON.stringify([item, second])} }];
  const foreign = JSON.parse(process.argv[1] ?? "null");
  console.log(JSON.stringify({
    summary: summarizeConductProvenanceAudit({ plannerOptions: { "exclusive-relay": false }, proposals, report }),
    foreign: foreign && summarizeConductProvenanceAudit({ proposals, report: foreign }).provenance,
    serialized: serializeReport(report),
  }));
`;
function inChild(profile: string | undefined, foreign?: string) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", childScript, ...(foreign ? [foreign] : [])],
    { env: profile === undefined ? {} : { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8" });
}

test("devnet and localnet audits admit their own provenance and refuse a foreign window", () => {
  const local = parsedReport();
  for (const profile of ["devnet", "localnet"]) {
    const run = inChild(profile, serializeReport(report));
    assert.equal(run.status, 0, run.stderr);
    const { summary, foreign, serialized } = JSON.parse(run.stdout);
    assert.deepEqual(summary, {
      synthetic: true, assumption: "DECISION-Q04-CONDUCT", profile, verdict: "consistent",
      planner: { status: "disabled", refused: [] },
      categories: ["phishing", "impersonation", "promotion", "harassment", "spam"],
      proposals: [{ index: 0, status: "previewed", decisionRef: "case-A", category: "spam", action: "warn",
        label: "spam, coordinated raids, appeals abuse", preview: previewOf("warn", "case-A", profile) }],
      counts: { ...noCounts, previewed: 1 },
      provenance: { report: "valid", window: "valid", reportProfile: profile },
    });
    // A report from the test profile keeps valid provenance but fails this audit's window.
    assert.deepEqual(foreign, { report: "valid", window: "invalid", reportProfile: "test" });
    const here = audit({ report: JSON.parse(serialized) });
    assert.deepEqual(here.provenance, { report: "valid", window: "invalid", reportProfile: profile });
    assert.equal(here.verdict, "refused");
    assert.notDeepEqual(JSON.parse(serialized).window.provenance, local.window.provenance);
  }
});

test("outside the three research profiles the audit module refuses to load", () => {
  for (const profile of ["production", "mainnet", "mainnet-beta", "TEST", "", undefined]) {
    const run = inChild(profile);
    assert.equal(run.status, 1, String(profile));
    assert.match(run.stderr, /OwnerDecisionPending/);
    assert.equal(run.stdout, "");
  }
});

test("the summary is frozen and repeatable and leaves its inputs untouched", () => {
  const options = { "native-fee-decay": false, zeta: true };
  const proposals = [corroborated, { proposed, evidence: [item] }, { proposed: { ...proposed, decisionRef: "case-C", category: "rugpull" }, evidence: [] }];
  const input = { plannerOptions: options, proposals, report } as unknown as ConductProvenanceAuditInput;
  const before = structuredClone(input);
  const first = summarizeConductProvenanceAudit(input);
  assert.deepEqual(summarizeConductProvenanceAudit(input), first);
  assert.deepEqual(input, before);
  for (const value of [first, first.planner, first.planner.refused, first.categories, first.proposals, first.proposals[0],
    first.proposals[0].preview, first.proposals[0].preview?.appeal, first.counts, first.provenance]) {
    assert.equal(Object.isFrozen(value), true);
  }
  for (const value of [options, proposals, proposals[0], proposals[0].proposed, proposals[1].evidence]) {
    assert.equal(Object.isFrozen(value), false);
  }
  assert.deepEqual(first.proposals.map(row => [row.index, row.status]),
    [[0, "previewed"], [1, "withheld"], [2, "unpublished-category"]]);
  assert.deepEqual(first.planner, { status: "refused", refused: ["zeta"] });
  assert.throws(() => { (first.proposals as unknown as unknown[]).push(null); }, TypeError);
});

test("a missing input, a missing proposal list or a hostile report getter throws", () => {
  for (const input of [null, undefined, 5, "audit", {}, { proposals: null, report }, { proposals: { length: 0 }, report },
    { proposals: "case-A", report }]) {
    assert.throws(() => summarizeConductProvenanceAudit(input as never), { name: "TypeError", message: "Invalid conduct provenance audit input" });
  }
  // Only a TypeError counts as a failed provenance check. Anything else is not a verdict.
  const hostile = Object.defineProperty({}, "synthetic", { get() { throw new RangeError("hostile getter"); } });
  assert.throws(() => audit({ report: hostile as Report }), { name: "RangeError", message: "hostile getter" });
  const empty = audit({ proposals: [] });
  assert.deepEqual(empty.proposals, []);
  assert.deepEqual(empty.counts, noCounts);
  assert.equal(empty.verdict, "consistent");
});
