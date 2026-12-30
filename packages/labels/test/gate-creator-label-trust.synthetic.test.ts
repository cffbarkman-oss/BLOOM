// The creator identity gate, end to end through FileLabelStore. Every fixture is made up, never chain data.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  CREATOR_TRUST_LIMITS,
  DEFAULT_LABEL_TTL_SECONDS,
  FileLabelStore,
  creatorLabelEvidence,
  describe as describeLabel,
  gateCreatorLabel,
  labelsFromLaunches,
  type CreatorClaimFacts,
  type CreatorEvidenceReading,
  type CreatorLabelTrust,
  type CreatorRevocation,
  type CreatorSubject,
  type CreatorVerdict,
  type LabelRecord,
  type LaunchRecord,
} from "../src/index.js";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const LOCAL_A = "L".repeat(43) + "a";
const LOCAL_B = "L".repeat(43) + "b";
const MINT = "M".repeat(44);
const OTHER_MINT = "MMMMMM" + "N".repeat(38);
const CREATOR = "C".repeat(44);
const RIVAL = "R".repeat(44);
const THIRD = "T".repeat(44);
const NOW = 1_700_000_000;
const DAY = 86_400;

const TOKEN: CreatorSubject = { network: "solana-devnet", genesisHash: DEVNET, mint: MINT };

const launch = (overrides: Partial<LaunchRecord> = {}): LaunchRecord =>
  ({ ...TOKEN, creator: CREATOR, observedAt: NOW - 100, ...overrides });

/** What Bark itself derives from a launch it saw on devnet. */
const genuine = (overrides: Partial<LaunchRecord> = {}): LabelRecord => labelsFromLaunches([launch(overrides)])[0]!;

/** A row as an importer might write it: every field is the importer's own choice. */
const imported = (overrides: Partial<LabelRecord> = {}): LabelRecord => ({
  address: RIVAL,
  label: "creator of MMMMMM...",
  kind: "creator",
  source: "launch-index:solana-devnet",
  confidence: 1,
  observedAt: NOW - 1,
  evidence: creatorLabelEvidence(TOKEN),
  ...overrides,
});

const claim = (overrides: Partial<CreatorClaimFacts> = {}): CreatorClaimFacts =>
  ({ ...TOKEN, creator: CREATOR, signedAt: NOW - 50, expiresAt: NOW + 1_000, ...overrides });
const verdict = (overrides: Partial<CreatorClaimFacts> = {}): CreatorVerdict => ({ valid: true, claim: claim(overrides) });
const revocation = (overrides: Partial<CreatorRevocation> = {}): CreatorRevocation =>
  ({ ...TOKEN, creator: CREATOR, revokedAt: NOW - 10, ...overrides });
const observed = (verdicts: readonly CreatorVerdict[], revocations: readonly CreatorRevocation[] = []): CreatorEvidenceReading =>
  ({ state: "observed", value: { verdicts, revocations } });
const NOTHING = observed([]);
const BACKED = observed([verdict()]);

function storePath(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-creator-trust-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "labels.jsonl");
}

const lines = (rows: readonly unknown[]): string => rows.map((row) => JSON.stringify(row) + "\n").join("");

/** Status and reason in one text. Checks that only "verified" ever names a creator. */
function outcome(trust: CreatorLabelTrust): string {
  assert.equal(trust.creator !== null, trust.status === "verified");
  assert.equal(trust.reason === null, trust.status === "verified");
  assert.ok(trust.status !== "conflicting" || trust.conflictCount > 0, "a conflicting status lists what conflicts");
  return trust.reason === null ? trust.status : trust.status + ": " + trust.reason;
}

const gate = (records: readonly LabelRecord[], evidence: CreatorEvidenceReading, now = NOW, ttl?: number): CreatorLabelTrust =>
  gateCreatorLabel(records, TOKEN, evidence, now, ttl);

// ---- the integration path ---------------------------------------------------------------------------

test("a stored launch label plus a verified claim identifies the creator, before and after a restart", (t) => {
  const file = storePath(t);
  const store = new FileLabelStore(file);
  assert.equal(store.add([genuine({ symbol: "SYN" })], NOW).added, 1);

  assert.equal(outcome(store.resolveCreator(TOKEN, NOTHING, NOW)), "unverified: no-evidence");
  const verified = store.resolveCreator(TOKEN, BACKED, NOW);
  assert.deepEqual(verified, {
    status: "verified",
    reason: null,
    creator: { ...TOKEN, address: CREATOR, validUntil: NOW + 1_000 },
    conflicts: [],
    conflictCount: 0,
    coverage: { status: "no-rejections", acceptedRows: 1, rejectedRows: 0, duplicateRows: 0 },
  });
  assert.deepEqual(new FileLabelStore(file).resolveCreator(TOKEN, BACKED, NOW), verified);
});

test("no imported row verifies itself, whatever it writes about itself", (t) => {
  const file = storePath(t);
  // The row copies a genuine label and adds every field that might be mistaken for a verdict.
  writeFileSync(file, lines([{
    ...imported({ address: CREATOR }), verified: true, valid: true, status: "verified", creator: CREATOR,
    claim: claim(), verdicts: [verdict()],
  }]));
  const store = new FileLabelStore(file);
  assert.equal(store.size(), 1, "the row is a valid label");
  assert.equal(outcome(store.resolveCreator(TOKEN, NOTHING, NOW)), "unverified: no-evidence");
});

test("an imported rival neither replaces the verified creator nor takes the status away", (t) => {
  const rival = imported({ observedAt: NOW + 30 });
  for (const rows of [[genuine(), rival], [rival, genuine()]]) {
    const file = storePath(t);
    writeFileSync(file, lines(rows));
    const store = new FileLabelStore(file);
    const trust = store.resolveCreator(TOKEN, BACKED, NOW);
    assert.equal(outcome(trust), "verified");
    assert.equal(trust.creator?.address, CREATOR);
    assert.deepEqual(trust.conflicts, [{
      address: RIVAL, source: "launch-index:solana-devnet", confidence: 1, observedAt: NOW + 30, network: "solana-devnet",
    }]);
    assert.equal(trust.conflictCount, 1);
    assert.deepEqual(store.all(), rows, "both labels stay in the history");
  }
});

test("a row that takes the genuine label's name first cannot keep that label out", (t) => {
  const label = genuine();
  // On main all of these share the genuine label's key, so the genuine one was refused as a conflict.
  const squatters = [
    { ...label, evidence: "mint:" + MINT },
    { ...label, evidence: "note", confidence: 0.1 },
    { ...label, kind: "bot" as const },
    { ...label, evidence: creatorLabelEvidence({ ...TOKEN, mint: OTHER_MINT }) },
  ];
  for (const squatter of squatters) {
    const file = storePath(t);
    writeFileSync(file, lines([squatter]));
    const store = new FileLabelStore(file);
    assert.deepEqual(store.add([label], NOW), { added: 1, duplicates: 0, rejected: [] });
    assert.deepEqual(store.add([label], NOW), { added: 0, duplicates: 1, rejected: [] });
    assert.equal(outcome(store.resolveCreator(TOKEN, BACKED, NOW)), "verified");
    assert.deepEqual(new FileLabelStore(file).all(), [squatter, label]);
  }
  // Only a row for the same creator and token can still take the key, and it backs the same answer.
  const file = storePath(t);
  writeFileSync(file, lines([{ ...label, confidence: 0.1 }]));
  const store = new FileLabelStore(file);
  assert.deepEqual(store.add([label], NOW).rejected.map((error) => error.code), ["conflicting-claim"]);
  assert.equal(outcome(store.resolveCreator(TOKEN, BACKED, NOW)), "verified");
});

test("an older label without a network and the new one live side by side without a conflict", (t) => {
  const store = new FileLabelStore(storePath(t));
  const old = genuine({ network: undefined, genesisHash: undefined });
  store.add([old], NOW);
  assert.equal(outcome(store.resolveCreator(TOKEN, BACKED, NOW)), "unverified: label-without-network");

  assert.equal(store.add([genuine()], NOW).added, 1);
  assert.equal(outcome(store.resolveCreator(TOKEN, BACKED, NOW)), "verified");
  const resolution = store.resolveFor(CREATOR, NOW);
  assert.deepEqual(resolution.best, old);
  assert.deepEqual(resolution.conflicts, []);
  assert.equal(describeLabel(resolution), "creator of MMMMMM... (launch-index, 100%)");
});

test("the public result holds no evidence text, label text or extra evidence fields", (t) => {
  const file = storePath(t);
  writeFileSync(file, lines([
    genuine(),
    { ...imported({ address: CREATOR, label: "PRIVATE-label", source: "PRIVATE-source" }), note: "PRIVATE-row" },
    { ...imported({ label: "PRIVATE-rival-label" }), note: "PRIVATE-row" },
    imported({ source: "private-review", evidence: "https://review.invalid/PRIVATE-case" }),
  ]));
  const evidence: CreatorEvidenceReading = observed(
    [{ valid: true, claim: { ...claim(), signature: "PRIVATE-signature", website: "PRIVATE-site" } as CreatorClaimFacts }],
    [{ ...revocation({ creator: THIRD }), reviewer: "PRIVATE-reviewer" } as CreatorRevocation],
  );
  const trust = new FileLabelStore(file).resolveCreator(TOKEN, evidence, NOW);
  assert.equal(outcome(trust), "verified");
  assert.equal(trust.conflictCount, 1, "the row with other evidence is not about this token");
  const text = JSON.stringify(trust);
  assert.doesNotMatch(text, /PRIVATE|review|creator of|mint:/);

  assert.ok([trust, trust.creator, trust.conflicts, trust.conflicts[0], trust.coverage].every((part) => Object.isFrozen(part)));
});

test("rejected rows show up as partial coverage beside the answer", (t) => {
  const file = storePath(t);
  writeFileSync(file, lines([imported({ source: "" })]) + "{\"torn\":");
  const store = new FileLabelStore(file);
  const empty = store.resolveCreator(TOKEN, BACKED, NOW);
  assert.equal(outcome(empty), "unlabelled: no-label");
  assert.deepEqual(empty.coverage, { status: "partial", acceptedRows: 0, rejectedRows: 2, duplicateRows: 0 });

  store.add([genuine()], NOW);
  const trust = store.resolveCreator(TOKEN, BACKED, NOW);
  assert.equal(outcome(trust), "verified");
  assert.equal(trust.coverage.status, "partial");
});

test("an unreadable label file throws instead of answering", (t) => {
  const file = storePath(t);
  const store = new FileLabelStore(file);
  store.add([genuine()], NOW);
  rmSync(file);
  mkdirSync(file);
  assert.throws(() => store.resolveCreator(TOKEN, BACKED, NOW), { code: "EISDIR" });
});

// ---- conflicting --------------------------------------------------------------------------------------

test("conflicting labels are reported as conflicting and identify nobody", () => {
  const both = [genuine(), imported({ confidence: 0.4 })];
  const disagree = gate(both, NOTHING);
  assert.equal(outcome(disagree), "conflicting: labels-disagree");
  assert.deepEqual(disagree.conflicts.map((label) => label.address), [CREATOR, RIVAL]);

  const contradicted = gate([imported()], BACKED);
  assert.equal(outcome(contradicted), "conflicting: labels-contradict-evidence");
  assert.deepEqual(contradicted.conflicts.map((label) => label.address), [RIVAL]);

  const evidence = gate([genuine()], observed([verdict(), verdict({ creator: RIVAL })]));
  assert.equal(outcome(evidence), "conflicting: evidence-disagrees");
  assert.deepEqual(evidence.conflicts.map((label) => label.address), [CREATOR]);
});

test("a rival label without a network still counts as a conflict", () => {
  const vague = imported({ evidence: "mint:" + MINT, source: "import" });
  assert.equal(outcome(gate([genuine(), vague], NOTHING)), "conflicting: labels-disagree");
  const trust = gate([genuine(), vague], BACKED);
  assert.equal(outcome(trust), "verified");
  assert.deepEqual(trust.conflicts.map((label) => label.network), [null]);
  // Without a label on this network that agrees, the rival decides the status.
  const old = genuine({ network: undefined, genesisHash: undefined });
  assert.equal(outcome(gate([old, vague], BACKED)), "conflicting: labels-contradict-evidence");
});

test("the conflict list is capped with the strongest first, and the count stays exact", () => {
  const rivals = Array.from({ length: 50 }, (_, at) => imported({ confidence: at / 100, source: "import-" + at }));
  const trust = gate([genuine(), ...rivals], BACKED);
  assert.equal(outcome(trust), "verified");
  assert.equal(trust.conflictCount, 50);
  assert.equal(CREATOR_TRUST_LIMITS.listedConflicts, 20);
  assert.deepEqual(trust.conflicts.map((label) => label.source), Array.from({ length: 20 }, (_, at) => "import-" + (49 - at)));
});

// ---- revoked and expired --------------------------------------------------------------------------------

test("a revocation ends the identity, keeps the history and outlives old claim copies", (t) => {
  const file = storePath(t);
  const store = new FileLabelStore(file);
  store.add([genuine()], NOW);
  const before = readFileSync(file, "utf8");
  assert.equal(outcome(store.resolveCreator(TOKEN, BACKED, NOW)), "verified");

  const withdrawn = observed([verdict(), verdict({ expiresAt: NOW + 9_000 })], [revocation()]);
  assert.equal(outcome(store.resolveCreator(TOKEN, withdrawn, NOW)), "revoked: evidence-revoked");
  assert.equal(outcome(new FileLabelStore(file).resolveCreator(TOKEN, withdrawn, NOW)), "revoked: evidence-revoked");
  assert.equal(outcome(store.resolveCreator(TOKEN, observed([], [revocation()]), NOW)), "revoked: evidence-revoked");
  assert.equal(readFileSync(file, "utf8"), before);
  assert.deepEqual(store.all(), [genuine()]);
});

test("a revocation covers claims signed up to its second; a later claim stands", () => {
  const at = (signedAt: number): string => outcome(gate([genuine()], observed([verdict({ signedAt })], [revocation()])));
  assert.equal(at(NOW - 10), "revoked: evidence-revoked");
  assert.equal(at(NOW - 9), "verified");
  // The latest of several revocations counts, in either order.
  const two = [revocation({ revokedAt: NOW - 30 }), revocation({ revokedAt: NOW - 5 })];
  for (const revocations of [two, [...two].reverse()]) {
    assert.equal(outcome(gate([genuine()], observed([verdict({ signedAt: NOW - 9 })], revocations))), "revoked: evidence-revoked");
  }
});

test("a revocation for another creator, mint or network changes nothing here", () => {
  const others = [
    revocation({ creator: RIVAL }), revocation({ mint: OTHER_MINT }),
    revocation({ network: "solana-localnet", genesisHash: LOCAL_A }),
  ];
  assert.equal(outcome(gate([genuine()], observed([verdict()], others))), "verified");
});

test("a corrected creator is verified once the wrong claim is revoked", () => {
  const labels = [genuine({ creator: RIVAL }), genuine()];
  const claims = [verdict({ creator: RIVAL }), verdict()];
  assert.equal(outcome(gate(labels, observed(claims))), "conflicting: evidence-disagrees");
  const trust = gate(labels, observed(claims, [revocation({ creator: RIVAL })]));
  assert.equal(outcome(trust), "verified");
  assert.equal(trust.creator?.address, CREATOR);
  assert.deepEqual(trust.conflicts.map((label) => label.address), [RIVAL]);
});

test("the identity ends exactly when the claim expires", () => {
  const evidence = observed([verdict({ expiresAt: NOW + 5 })]);
  assert.equal(gate([genuine()], evidence).creator?.validUntil, NOW + 5);
  assert.equal(outcome(gate([genuine()], evidence, NOW + 4)), "verified");
  assert.equal(outcome(gate([genuine()], evidence, NOW + 5)), "expired: evidence-expired");
  // A second claim that runs longer carries the identity on.
  const longer = observed([verdict({ expiresAt: NOW + 5 }), verdict({ expiresAt: NOW + 50 })]);
  assert.equal(gate([genuine()], longer).creator?.validUntil, NOW + 50);
  assert.equal(outcome(gate([genuine()], longer, NOW + 5)), "verified");
});

test("a label past its TTL stops identifying the creator although the claim still runs", () => {
  const evidence = observed([verdict({ expiresAt: NOW + 300 * DAY })]);
  const seen = NOW - 100;
  assert.equal(DEFAULT_LABEL_TTL_SECONDS, 30 * DAY);
  assert.equal(gate([genuine()], evidence).creator?.validUntil, seen + 30 * DAY + 1);
  assert.equal(outcome(gate([genuine()], evidence, seen + 30 * DAY)), "verified");
  assert.equal(outcome(gate([genuine()], evidence, seen + 30 * DAY + 1)), "expired: label-expired");
  assert.equal(outcome(gate([genuine()], evidence, NOW, 99)), "expired: label-expired");
  assert.equal(outcome(gate([genuine()], evidence, NOW, 100)), "verified");
  assert.equal(outcome(gate([genuine(), genuine({ observedAt: NOW - 1 })], evidence, NOW, 99)), "verified", "the newest one counts");
  // A fresh rival does not refresh the label, and it is still reported.
  const stale = gate([genuine(), imported()], evidence, NOW, 99);
  assert.equal(outcome(stale), "expired: label-expired");
  assert.deepEqual(stale.conflicts.map((label) => label.address), [RIVAL]);
});

test("the verifier's own refusals are never evidence, and an aged claim reads as expired", () => {
  const refused = (reason: string): CreatorVerdict => ({ valid: false, reason });
  assert.equal(outcome(gate([genuine()], observed([refused("expired")]))), "expired: evidence-expired");
  assert.equal(outcome(gate([genuine()], observed([refused("bad-signature")]))), "unverified: no-evidence");
  assert.equal(outcome(gate([genuine()], observed([refused("expired"), verdict()]))), "verified");
  const smuggled = { valid: false, reason: "bad-signature", claim: claim() };
  assert.equal(outcome(gate([genuine()], observed([smuggled]))), "unverified: no-evidence");
});

test("expired or future evidence about an unlabelled creator does not describe the label", () => {
  const rival = [imported()];
  assert.equal(outcome(gate(rival, observed([verdict({ expiresAt: NOW })]))), "unverified: no-evidence");
  assert.equal(outcome(gate(rival, observed([], [revocation()]))), "unverified: no-evidence");
  assert.equal(outcome(gate(rival, observed([verdict({ signedAt: NOW + 61 })]))), "unverified: no-evidence");
});

test("a claim signed over a minute ahead of the clock is not valid yet", () => {
  assert.equal(outcome(gate([genuine()], observed([verdict({ signedAt: NOW + 60 })]))), "verified");
  assert.equal(outcome(gate([genuine()], observed([verdict({ signedAt: NOW + 61 })]))), "unverified: evidence-not-yet-valid");
});

// ---- same network, same token -----------------------------------------------------------------------------

test("evidence and labels count only for the same network, genesis hash and mint", () => {
  const local = (genesisHash: string, mint = MINT): CreatorSubject => ({ network: "solana-localnet", genesisHash, mint });
  const tokens = [TOKEN, local(LOCAL_A), local(LOCAL_B), local(LOCAL_A, OTHER_MINT), { ...TOKEN, mint: OTHER_MINT }];
  for (const [shown, subject] of tokens.entries()) {
    for (const [labelled, labelToken] of tokens.entries()) {
      for (const [proven, claimToken] of tokens.entries()) {
        const trust = gateCreatorLabel([genuine(labelToken)], subject, observed([verdict(claimToken)]), NOW);
        const expected = shown !== labelled ? "unlabelled: no-label" : shown !== proven ? "unverified: no-evidence" : "verified";
        assert.equal(outcome(trust), expected, [shown, labelled, proven].join("/"));
        if (trust.creator !== null) assert.deepEqual(trust.creator, { ...subject, address: CREATOR, validUntil: NOW + 1_000 });
      }
    }
  }
});

test("a mainnet, testnet or mislabelled network never gets a verified creator", () => {
  const subjects = [
    ["solana-mainnet", MAINNET], ["mainnet-beta", MAINNET], ["solana-testnet", TESTNET], ["", DEVNET],
    ["solana-devnet", MAINNET], ["solana-devnet", LOCAL_A],
    ["solana-localnet", MAINNET], ["solana-localnet", DEVNET], ["solana-localnet", TESTNET], ["solana-localnet", "short"],
  ].map(([network, genesisHash]) => ({ network, genesisHash, mint: MINT }) as CreatorSubject);
  for (const subject of subjects) {
    const evidenceText = "mint:" + MINT + "@" + subject.network + ":" + subject.genesisHash;
    const trust = gateCreatorLabel([imported({ evidence: evidenceText })], subject, observed([verdict(subject)]), NOW);
    assert.equal(outcome(trust), "unverified: unsupported-network", evidenceText);
    assert.throws(() => creatorLabelEvidence(subject), RangeError);
    assert.throws(() => labelsFromLaunches([launch(subject)]), RangeError);
  }
});

test("a label counts only if it is a valid creator label that names exactly this token", () => {
  const bound = creatorLabelEvidence(TOKEN);
  assert.equal(bound, "mint:" + MINT + "@solana-devnet:" + DEVNET);
  const skipped: unknown[] = [
    null, undefined, 7, "label", [],
    { ...genuine(), kind: "team" }, { ...genuine(), kind: "behavior" },
    ...[undefined, "", MINT, " " + bound, bound + " ", bound.toUpperCase(), bound + "x", "tx:" + bound].map((evidence) => ({ ...genuine(), evidence })),
    { ...genuine(), confidence: Number.NaN }, { ...genuine(), confidence: 2 }, { ...genuine(), address: "short" },
    { ...genuine(), source: " " }, { ...genuine(), label: "" }, { ...genuine(), observedAt: NOW + 61 },
  ];
  for (const row of skipped) {
    assert.equal(outcome(gate([row as LabelRecord], BACKED)), "unlabelled: no-label", JSON.stringify(row));
  }
  assert.equal(outcome(gate([...skipped as LabelRecord[], genuine()], BACKED)), "verified");
});

// ---- evidence that cannot be used ---------------------------------------------------------------------------

test("unread evidence gives unknown, and known conflicts stay listed", () => {
  for (const state of ["unknown", "unavailable"] as const) {
    assert.equal(outcome(gate([genuine()], { state })), "unknown: evidence-unavailable");
    // A value beside the state was not observed, so it does not count.
    assert.equal(outcome(gate([genuine()], { ...BACKED, state } as CreatorEvidenceReading)), "unknown: evidence-unavailable");
    const both = gate([genuine(), imported()], { state });
    assert.equal(outcome(both), "unknown: evidence-unavailable");
    assert.equal(both.conflictCount, 2);
  }
});

test("one malformed part makes all the evidence unusable, even beside a good claim", () => {
  const good = verdict();
  const withClaim = (overrides: object): unknown => ({ valid: true, claim: { ...claim(), ...overrides } });
  const unusable: Array<[string, unknown]> = [
    ["no reading", undefined], ["null", null], ["no state", {}], ["other state", { ...BACKED, state: "live" }],
    ["no value", { state: "observed" }],
    ["no revocation list", { state: "observed", value: { verdicts: [good] } }],
    ["no verdict list", { state: "observed", value: { revocations: [] } }],
    ["array-like", { state: "observed", value: { verdicts: { 0: good, length: 1 }, revocations: [] } }],
    ["raw claim", observed([good, claim() as unknown as CreatorVerdict])],
    ["truthy verdict", observed([good, { ...good, valid: 1 } as unknown as CreatorVerdict])],
    ["empty verdict", observed([good, null as unknown as CreatorVerdict])],
    ["hole", observed(Object.assign(new Array<CreatorVerdict>(2), { 0: good }))],
    ["hole filled by a prototype", observed(Object.setPrototypeOf(new Array<CreatorVerdict>(1), [good]) as CreatorVerdict[])],
    ["throwing getter", observed([good, { valid: true, get claim(): CreatorClaimFacts { throw new Error("gone"); } }])],
    ...([
      { creator: undefined }, { creator: "short" }, { creator: [CREATOR] }, { mint: undefined }, { network: 5 }, { genesisHash: null },
      { signedAt: String(NOW) }, { signedAt: 1.5 }, { signedAt: -1 }, { expiresAt: undefined }, { expiresAt: Number.POSITIVE_INFINITY },
      { expiresAt: Number.NaN }, { expiresAt: NOW - 50 },
    ].map((overrides): [string, unknown] => ["claim " + Object.keys(overrides)[0], observed([good, withClaim(overrides) as CreatorVerdict])])),
    ...([
      { creator: undefined }, { revokedAt: undefined }, { revokedAt: Number.NaN }, { mint: "" }, { network: undefined },
    ].map((overrides): [string, unknown] =>
      ["revocation " + Object.keys(overrides)[0], observed([good], [{ ...revocation(), ...overrides } as CreatorRevocation])])),
  ];
  for (const [name, evidence] of unusable) {
    assert.equal(outcome(gate([genuine()], evidence as CreatorEvidenceReading)), "unknown: evidence-unusable", name);
  }
});

test("an evidence list over the limit is refused, never cut short", () => {
  const limit = CREATOR_TRUST_LIMITS.evidenceEntries;
  const full = Array.from({ length: limit }, () => verdict());
  assert.equal(outcome(gate([genuine()], observed(full))), "verified");
  assert.equal(outcome(gate([genuine()], observed([...full, verdict({ creator: RIVAL })]))), "unknown: evidence-unusable");
  const withdrawals = Array.from({ length: limit + 1 }, () => revocation({ creator: RIVAL }));
  assert.equal(outcome(gate([genuine()], observed([verdict()], withdrawals))), "unknown: evidence-unusable");
});

// ---- inputs -------------------------------------------------------------------------------------------------

test("the order of labels or evidence never changes the answer", () => {
  const permutations = <T>(items: readonly T[]): T[][] => items.length < 2 ? [[...items]]
    : items.flatMap((item, at) => permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
  const labels = [genuine(), genuine({ observedAt: NOW - 5 }), imported(), imported({ address: THIRD, evidence: "mint:" + MINT })];
  const claims = [verdict(), verdict({ expiresAt: NOW + 7 }), verdict({ creator: RIVAL })];
  for (const [revocations, expected] of [
    [[revocation({ creator: RIVAL })], "verified"],
    [[], "conflicting: evidence-disagrees"],
    [[revocation({ creator: RIVAL }), revocation()], "revoked: evidence-revoked"],
  ] as const) {
    const first = gate(labels, observed(claims, revocations));
    assert.equal(outcome(first), expected);
    for (const order of permutations(labels)) {
      for (const evidence of permutations(claims)) {
        assert.deepEqual(gate(order, observed(evidence, [...revocations].reverse())), first);
      }
    }
  }
});

test("every field is read once, so a second read cannot change the answer", () => {
  /** The first read of a field gives the real value, every later read the other one. */
  const shifting = <T extends object>(first: T, later: Partial<T>): T => {
    const seen = new Set<PropertyKey>();
    return new Proxy(first, {
      get(target, field) {
        const again = seen.has(field) && Object.hasOwn(later, field);
        seen.add(field);
        return Reflect.get(again ? later : target, field) as unknown;
      },
    });
  };
  const elsewhere = { network: "solana-localnet" as const, genesisHash: LOCAL_A, mint: OTHER_MINT };
  const trust = gateCreatorLabel(
    [shifting(genuine(), { address: RIVAL, kind: "bot", evidence: "x", observedAt: 0, confidence: 5, source: "" })],
    shifting(TOKEN, elsewhere),
    observed(
      [shifting(verdict() as { valid: true; claim: CreatorClaimFacts }, { valid: false as unknown as true, claim: claim({ creator: RIVAL }) }),
        { valid: true, claim: shifting(claim(), { ...elsewhere, creator: RIVAL, signedAt: 0, expiresAt: 1 }) }],
      [shifting(revocation({ creator: RIVAL }), { creator: CREATOR, revokedAt: NOW })],
    ),
    NOW,
  );
  assert.equal(outcome(trust), "verified");
  assert.deepEqual(trust.creator, { ...TOKEN, address: CREATOR, validUntil: NOW + 1_000 });
  assert.equal(trust.conflictCount, 0);
});

test("the caller's labels and evidence stay unmodified and out of the public result", () => {
  const rows = [Object.freeze(imported()), Object.freeze(genuine())];
  const evidence = observed(Object.freeze([verdict()]), Object.freeze([revocation({ creator: THIRD })]));
  const snapshot = structuredClone([rows, evidence]);
  const trust = gate(Object.freeze(rows), evidence);
  assert.deepEqual([rows, evidence], snapshot);
  assert.notEqual(trust.conflicts[0], rows[0]);
});

test("wrong arguments throw before any label is read", (t) => {
  const store = new FileLabelStore(storePath(t));
  const call = (subject: unknown, now: unknown, ttl?: unknown) => () =>
    store.resolveCreator(subject as CreatorSubject, BACKED, now as number, ttl as number);
  for (const subject of [null, undefined, MINT, {}, { ...TOKEN, mint: "short" }, { ...TOKEN, mint: [MINT] }, { ...TOKEN, network: undefined }, { ...TOKEN, genesisHash: 1 }]) {
    assert.throws(call(subject, NOW), TypeError);
  }
  for (const now of [undefined, String(NOW), null]) assert.throws(call(TOKEN, now), TypeError);
  for (const now of [Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(call(TOKEN, now), RangeError);
  assert.throws(call(TOKEN, NOW, "1"), TypeError);
  for (const ttl of [-1, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(call(TOKEN, NOW, ttl), RangeError);
  assert.throws(() => gateCreatorLabel({ length: 0 } as unknown as LabelRecord[], TOKEN, BACKED, NOW), TypeError);
});

// ---- labelsFromLaunches ---------------------------------------------------------------------------------------

test("a launch with a network names it in source and evidence; one without is unchanged", () => {
  const base = { address: CREATOR, label: "creator of MMMMMM... (SYN)", kind: "creator", confidence: 1, observedAt: NOW - 100 };
  assert.deepEqual(labelsFromLaunches([
    launch({ symbol: "SYN" }),
    launch({ symbol: "SYN", network: "solana-localnet", genesisHash: LOCAL_A }),
    { mint: MINT, symbol: "SYN", creator: CREATOR, observedAt: NOW - 100 },
    launch({ symbol: "SYN", network: null, genesisHash: null } as unknown as Partial<LaunchRecord>),
  ]), [
    { ...base, source: "launch-index:solana-devnet", evidence: "mint:" + MINT + "@solana-devnet:" + DEVNET },
    { ...base, source: "launch-index:solana-localnet", evidence: "mint:" + MINT + "@solana-localnet:" + LOCAL_A },
    { ...base, source: "launch-index", evidence: "mint:" + MINT },
    { ...base, source: "launch-index", evidence: "mint:" + MINT },
  ]);
});

test("half a network binding or a malformed mint throws instead of losing the network", () => {
  assert.throws(() => labelsFromLaunches([launch({ genesisHash: undefined })]), /network and genesisHash must be given together/);
  assert.throws(() => labelsFromLaunches([launch({ network: undefined })]), /network and genesisHash must be given together/);
  assert.throws(() => labelsFromLaunches([launch({ mint: "short" })]), TypeError);
});

test("two mints with one label text are two claims once their network is known", (t) => {
  const store = new FileLabelStore(storePath(t));
  const twins = [genuine(), genuine({ mint: OTHER_MINT })];
  assert.equal(twins[0]!.label, twins[1]!.label);
  assert.deepEqual(store.add(twins, NOW), { added: 2, duplicates: 0, rejected: [] });
  const evidence = observed([verdict(), verdict({ mint: OTHER_MINT })]);
  for (const mint of [MINT, OTHER_MINT]) {
    assert.equal(outcome(store.resolveCreator({ ...TOKEN, mint }, evidence, NOW)), "verified");
  }
});
