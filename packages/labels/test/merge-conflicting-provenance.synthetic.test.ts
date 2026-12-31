// Labels whose provenance conflicts or was withdrawn. Every fixture is made up, never chain data.
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import { createLogger } from "@bark/telemetry";
import {
  FileLabelStore,
  creatorLabelEvidence,
  describe as describeLabel,
  explainEntityLabels,
  labelsFromLaunches,
  mergeEntityLabels,
  mergeLabelProvenance,
  type CreatorEvidenceReading,
  type CreatorSubject,
  type LabelProvenance,
  type LabelRecord,
  type LabelStanding,
  type MergedLabelProvenance,
  type ProvenancedLabel,
  type WalletProvenance,
} from "../src/index.js";

const W1 = "W".repeat(32);
const W2 = "X".repeat(32);
const NOW = 10_000;
const TTL = 1_000;
const SEED = 20261231;
const CLOCK = { now: NOW, ttlSeconds: TTL };
const WEAK: LabelStanding[] = ["stale", "partial", "unknown"];

function claim(fields: Partial<ProvenancedLabel> = {}): ProvenancedLabel {
  return { address: W1, label: "desk", kind: "exchange", source: "s-a", confidence: 0.8, observedAt: NOW - 100, ...fields };
}

/** The same row without its standing, as every list of plain claims shows it. */
function plain({ standing: _, ...record }: ProvenancedLabel): LabelRecord {
  return record;
}

const provenance = (rows: ProvenancedLabel[]): MergedLabelProvenance => mergeLabelProvenance(rows, CLOCK);

function onlyWallet(result: MergedLabelProvenance): WalletProvenance {
  assert.equal(result.wallets.length, 1);
  return result.wallets[0]!;
}

function onlyLabel(wallet: WalletProvenance): LabelProvenance {
  assert.equal(wallet.labels.length, 1);
  return wallet.labels[0]!;
}

/** Each conflict: its reason, then its claims as "source: text, standing". */
function conflictsOf(wallet: WalletProvenance): Array<[string, string[]]> {
  return wallet.conflicts.map(({ reason, claims }) =>
    [reason, claims.map(({ claim: held, standing }) => held.source + ": " + held.label + ", " + standing)]);
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

function storePath(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-provenance-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "labels.synthetic.jsonl");
}

/** A store whose diagnostics stay out of the test output. */
const openStore = (file: string): FileLabelStore =>
  new FileLabelStore(file, { logger: createLogger("label-store", { sink: () => {} }) });

const lines = (rows: unknown[]): string => rows.map((row) => JSON.stringify(row) + "\n").join("");

/** Paths inside a value whose objects are not frozen. */
function thawedPaths(value: unknown, path = "$"): string[] {
  if (typeof value !== "object" || value === null) return [];
  return [
    ...(Object.isFrozen(value) ? [] : [path]),
    ...Object.entries(value).flatMap(([name, inner]) => thawedPaths(inner, path + "." + name)),
  ];
}

// ---- acceptance: merge order ----------------------------------------------------------------------

test("contradicting claims give the same stored conflict in either order, after a restart too", (t) => {
  const strong = claim({ confidence: 0.8 });
  const weak = claim({ confidence: 0.6, evidence: "note:synthetic" });
  const answers = [[strong, weak], [weak, strong]].map(([first, second]) => {
    const file = storePath(t);
    const store = openStore(file);
    assert.deepEqual(store.add([first!], NOW), { added: 1, duplicates: 0, rejected: [] });
    const { added, rejected } = store.add([second!], NOW);
    assert.deepEqual([added, rejected.map((error) => error.code)], [0, ["conflicting-claim"]]);

    const resolution = store.resolveFor(W1, NOW, TTL);
    assert.deepEqual(openStore(file).resolveFor(W1, NOW, TTL), resolution);
    return { file, resolution, accepted: store.all(), size: store.size() };
  });

  const [{ resolution, accepted, size }, reversed] = answers as [typeof answers[0], typeof answers[0]];
  assert.deepEqual(reversed.resolution, resolution);
  assert.deepEqual([reversed.accepted, reversed.size], [accepted, size]);
  assert.deepEqual(resolution, {
    best: strong,
    conflicts: [weak],
    stale: false,
    considered: [strong, weak],
    coverage: { status: "partial", acceptedRows: 1, rejectedRows: 1, duplicateRows: 0 },
  });
  assert.equal(describeLabel(resolution), "desk (s-a, 80%) - 1 conflicting");
  assert.deepEqual([accepted, size], [[strong], 1]);
  const [stored, storedReversed] = answers.map(({ file }) => openStore(file).provenanceFor(W1, NOW, TTL));
  assert.deepEqual(storedReversed, stored);
  assert.deepEqual(conflictsOf(stored!), [["same-observation-differs", ["s-a: desk, unknown", "s-a: desk, unknown"]]]);
});

test("every merge order gives the same labels, standings and conflicts", () => {
  const rows = [
    claim({ standing: "verified" }),
    claim({ source: "s-b", standing: "revoked", observedAt: NOW - 50 }),
    claim({ label: "other desk", source: "s-c", confidence: 0.7 }),
    claim({ label: "third desk", source: "s-c", confidence: 0.65, standing: "partial" }),
    claim({ label: "third desk", source: "s-c", confidence: 0.6 }),
  ];
  const baseline = provenance(rows);
  assert.deepEqual(conflictsOf(onlyWallet(baseline)), [
    ["revoked-and-asserted", ["s-b: desk, revoked", "s-a: desk, verified"]],
    ["same-observation-differs", ["s-c: third desk, partial", "s-c: third desk, unknown"]],
    ["different-labels", ["s-c: other desk, unknown", "s-c: third desk, partial", "s-c: third desk, unknown"]],
  ]);
  const badge = mergeEntityLabels(rows, CLOCK);
  const orders = permutations(rows);
  assert.equal(orders.length, 120);
  for (const order of orders) {
    assert.deepEqual(provenance(order), baseline);
    const merged = mergeEntityLabels(order, CLOCK);
    assert.deepEqual([merged.entities, merged.coverage], [badge.entities, badge.coverage]);
  }
});

test("batches merged in stages, or merged again, give the answer of one merge", () => {
  const seen = { revoked: 0, verified: 0, disputed: 0, repeats: 0, reasserted: 0 };
  const row = fc.record({
    address: fc.constantFrom(W1, W1, W2),
    label: fc.constantFrom("desk", "other desk"),
    kind: fc.constantFrom("exchange" as const, "exchange" as const, "fund" as const),
    source: fc.constantFrom("s-a", "s-b"),
    confidence: fc.constantFrom(0.5, 0.6),
    observedAt: fc.constantFrom(NOW - 2 * TTL, NOW - 20, NOW - 10),
    standing: fc.constantFrom<Array<LabelStanding | undefined>>("verified", "verified", "verified", "verified", ...WEAK, undefined, "revoked"),
  }).map(({ standing, ...fields }): ProvenancedLabel => (standing === undefined ? fields : { ...fields, standing }));
  const batch = fc.array(row, { maxLength: 5 });
  fc.assert(fc.property(batch, batch, batch, (a, b, c) => {
    const { coverage, ...once } = provenance([...a, ...b, ...c]);
    const stages: ProvenancedLabel[][] = [
      [...provenance([...provenance([...b, ...c]).rows, ...a]).rows],
      [...provenance([...provenance([...a, ...b]).rows, ...c]).rows],
      [...once.rows, ...once.rows, ...c],
    ];
    for (const stage of stages) {
      const { coverage: _, ...again } = provenance(stage);
      assert.deepEqual(again, once);
    }

    const rows = [...a, ...b, ...c];
    for (const { address, labels, conflicts } of once.wallets) {
      for (const { label, kind, standing, disputed } of labels) {
        const stated = rows.filter((one) => one.address === address && one.label === label && one.kind === kind);
        // The oracle asks only whether some row withdraws the label. It knows no order of standings.
        assert.equal(standing === "revoked", stated.some((one) => one.standing === "revoked"));
        // Without a statement of its own, a claim counts as verified only through an equal claim.
        const isBacked = stated.every((one) => rows.some((other) =>
          other.standing === "verified" && JSON.stringify(plain(other)) === JSON.stringify(plain(one))));
        if (standing === "verified") {
          assert.ok(isBacked && stated.every((one) => one.standing === undefined || one.standing === "verified"));
          assert.ok(stated.some((one) => NOW - one.observedAt <= TTL));
          seen.verified += 1;
        }
        assert.equal(disputed, conflicts.some((conflict) =>
          conflict.claims.some(({ claim: held }) => held.label === label && held.kind === kind)));
        if (standing === "revoked") seen.revoked += 1;
        if (disputed) seen.disputed += 1;
      }
      if (conflicts.some(({ reason }) => reason === "revoked-and-asserted")) seen.reasserted += 1;
    }
    if (coverage.duplicateRows > 0) seen.repeats += 1;
    assert.equal(coverage.acceptedRows + coverage.duplicateRows, rows.length);
  }), { seed: SEED, numRuns: 400 });
  // Guards against a generator that no longer reaches a case.
  for (const [name, count] of Object.entries(seen)) assert.ok(count >= 20, name + " seen " + count + " times");
});

// ---- acceptance: withdrawn labels -----------------------------------------------------------------

test("a revoked label stays out of badge and export, whoever asserts it again", () => {
  const revoked = claim({ standing: "revoked" });
  const other = claim({ label: "small desk", source: "s-c", confidence: 0.3 });
  const again = [
    claim({ standing: "verified" }),
    claim({ standing: "verified", observedAt: NOW }),
    claim({ standing: "verified", source: "s-b", confidence: 0.99, evidence: "note:synthetic" }),
  ];
  for (const reasserted of again) {
    for (const rows of [[revoked, reasserted, other], [other, reasserted, revoked]]) {
      const merged = mergeEntityLabels(rows, CLOCK);
      assert.deepEqual(merged.entities.map((entity) => [entity.best, entity.considered.length]), [[other, 1]]);
      assert.deepEqual(merged.entities[0]!.arkham.labels.map((entry) => entry.label), ["small desk"]);
      assert.deepEqual(merged.rejected.map((row) => [row.record, row.errors.map((error) => error.code)]),
        rows.filter((row) => row !== other).map((row) => [row, ["revoked-label"]]));
      assert.deepEqual(merged.coverage, {
        status: "partial", inputRows: 3, acceptedRows: 1, rejectedRows: 2, duplicateRows: 0, addresses: 1,
      });
      const { explanations, ...explained } = explainEntityLabels(rows, CLOCK);
      assert.deepEqual(explained, merged);
      assert.deepEqual(explanations[0]!.labels.map((node) => node.label), ["small desk"]);

      const withdrawn = onlyWallet(provenance(rows)).labels.find((label) => label.label === "desk")!;
      assert.equal(withdrawn.standing, "revoked");
    }
  }
});

test("a stored withdrawal holds before and after the claim, across restarts and repeats", (t) => {
  const label = claim();
  const steps: Array<[string, (store: FileLabelStore) => unknown]> = [
    ["claim", (store) => store.add([label], NOW)],
    ["withdrawal", (store) => store.revoke([label])],
  ];
  for (const order of [steps, [...steps].reverse()]) {
    const file = storePath(t);
    for (const [, step] of order) step(openStore(file));
    const before = readFileSync(file, "utf8");
    assert.deepEqual(openStore(file).revoke([label]), { added: 0, duplicates: 1, rejected: [] });
    assert.deepEqual(openStore(file).add([label], NOW), { added: 0, duplicates: 1, rejected: [] });
    assert.equal(readFileSync(file, "utf8"), before, "repeating either one writes nothing");

    const store = openStore(file);
    const name = order.map(([step]) => step).join(" then ");
    assert.deepEqual([store.all(), store.size(), store.loadProblems()], [[], 0, []], name);
    assert.deepEqual(store.resolveFor(W1, NOW, TTL), {
      best: null, conflicts: [], stale: false, considered: [],
      coverage: { status: "no-rejections", acceptedRows: 2, rejectedRows: 0, duplicateRows: 0 },
    }, name);
    const wallet = store.provenanceFor(W1, NOW, TTL);
    assert.deepEqual([onlyLabel(wallet).standing, wallet.conflicts], ["revoked", []], name);
    // The label is on file as withdrawn. The merge of the raw rows agrees with the store.
    const { coverage: _, ...stored } = wallet;
    assert.deepEqual(onlyWallet(provenance(store.rows())), stored);
    assert.deepEqual(mergeEntityLabels(store.rows(), CLOCK).entities, []);
  }
});

test("a claim that returns after its withdrawal shows up as a conflict, not as the badge", (t) => {
  const file = storePath(t);
  const store = openStore(file);
  const earlier = claim({ observedAt: NOW - 300 });
  const later = claim({ observedAt: NOW - 10 });
  const elsewhere = claim({ source: "s-b", observedAt: NOW - 500 });
  store.add([earlier], NOW);
  store.revoke([claim({ observedAt: NOW - 200 })]);
  assert.deepEqual(store.resolveFor(W1, NOW, TTL).conflicts, [], "a source that takes its own claim back starts no dispute");

  store.add([later, elsewhere], NOW);
  const resolution = store.resolveFor(W1, NOW, TTL);
  assert.equal(resolution.best, null);
  assert.deepEqual(resolution.conflicts, [later, elsewhere]);
  assert.deepEqual(conflictsOf(store.provenanceFor(W1, NOW, TTL)), [["revoked-and-asserted", [
    "s-a: desk, unknown", "s-a: desk, revoked", "s-a: desk, revoked", "s-b: desk, unknown",
  ]]]);

  // Another label of the wallet can still be the badge, and the dispute stays beside it.
  const other = claim({ label: "small desk", source: "s-c", confidence: 0.2 });
  store.add([other], NOW);
  assert.deepEqual(store.resolveFor(W1, NOW, TTL).best, other);
  assert.deepEqual(store.resolveFor(W1, NOW, TTL).conflicts, [later, elsewhere]);
});

test("a withdrawal covers one wallet, kind and text only", (t) => {
  const store = openStore(storePath(t));
  const kept = [claim({ address: W2 }), claim({ kind: "fund", source: "s-b" }), claim({ label: "Desk", source: "s-c" })];
  store.add([claim(), ...kept], NOW);
  store.revoke([claim({ source: "s-reviewer" })]);
  assert.deepEqual(store.all(), kept);
  assert.deepEqual(store.resolveFor(W2, NOW, TTL).best, kept[0]);
});

test("a withdrawal needs neither evidence nor a past date; a malformed one is refused", (t) => {
  const label = claim({ confidence: 0.95, evidence: "note:synthetic", standing: "verified" });
  const withdrawals = [
    claim({ confidence: 0.95, standing: "revoked" }),
    claim({ observedAt: NOW + 86_400, standing: "revoked" }),
  ];
  for (const withdrawal of withdrawals) {
    assert.equal(onlyLabel(onlyWallet(provenance([label, withdrawal]))).standing, "revoked");
    assert.deepEqual(mergeEntityLabels([label, withdrawal], CLOCK).entities, []);
    const store = openStore(storePath(t));
    store.add([plain(label)], NOW);
    assert.equal(store.revoke([plain(withdrawal)]).added, 1);
    assert.equal(store.resolveFor(W1, NOW, TTL).best, null);
  }

  const file = storePath(t);
  const store = openStore(file);
  const malformed = [claim({ address: "short" }), claim({ source: " " }), claim({ confidence: 2 }), null, [claim()]];
  const result = store.revoke(malformed as LabelRecord[]);
  assert.deepEqual([result.added, result.rejected.map((error) => error.code)],
    [0, ["invalid-address", "empty-source", "confidence-out-of-range", "invalid-schema", "invalid-schema"]]);
  assert.throws(() => readFileSync(file), { code: "ENOENT" });
  const refused = provenance([label, claim({ observedAt: -1, standing: "revoked" })]);
  assert.equal(refused.coverage.status, "partial");
  assert.deepEqual(refused.rejected.map((row) => row.index), [1]);
});

test("a withdrawal that the store accepts with padded text still counts in a merge", (t) => {
  const verified = claim({ standing: "verified" });
  for (const source of ["reviewer ", " reviewer", "\treviewer\n"]) {
    const store = openStore(storePath(t));
    assert.deepEqual(store.revoke([claim({ source })]), { added: 1, duplicates: 0, rejected: [] });
    assert.equal(onlyLabel(store.provenanceFor(W1, NOW, TTL)).standing, "revoked");
    for (const rows of [[verified, ...store.rows()], [...store.rows(), verified]]) {
      const result = provenance(rows);
      assert.deepEqual([result.rejected, result.coverage.status], [[], "no-rejections"]);
      const wallet = onlyWallet(result);
      assert.equal(onlyLabel(wallet).standing, "revoked");
      assert.deepEqual(conflictsOf(wallet), [["revoked-and-asserted", [source + ": desk, revoked", "s-a: desk, verified"]]]);

      const merged = mergeEntityLabels(rows, CLOCK);
      assert.deepEqual(merged.entities, []);
      assert.deepEqual(merged.rejected.map((row) => row.errors.map((error) => error.code)), [["revoked-label"], ["revoked-label"]]);
    }
  }

  // A withdrawal of a padded label is on record too. A padded claim is still refused.
  const store = openStore(storePath(t));
  store.revoke([claim({ label: "desk " })]);
  assert.equal(onlyLabel(onlyWallet(provenance(store.rows()))).standing, "revoked");
  for (const standing of ["verified", ...WEAK, undefined] as const) {
    const padded = provenance([{ ...claim({ source: "s-a " }), ...(standing === undefined ? {} : { standing }) }]);
    assert.deepEqual(padded.rejected.map((row) => row.errors.map((error) => error.code)), [["padded-text"]], String(standing));
  }
});

test("add takes no standing, so an imported row cannot verify or withdraw a label", (t) => {
  const file = storePath(t);
  const store = openStore(file);
  store.add([claim()], NOW);
  const content = readFileSync(file, "utf8");
  for (const standing of ["verified", ...WEAK, "revoked", "approved", null]) {
    const result = store.add([{ ...claim(), standing } as unknown as LabelRecord], NOW);
    assert.deepEqual([result.added, result.rejected.map((error) => error.code)], [0, ["invalid-schema"]], String(standing));
  }
  assert.equal(readFileSync(file, "utf8"), content);
  assert.deepEqual(store.resolveFor(W1, NOW, TTL).best, claim());

  // The same rows in the file: only a withdrawal is a valid format.
  appendFileSync(file, lines([
    claim({ source: "s-b", standing: "verified" }),
    { ...claim({ source: "s-c", standing: "revoked" }), schemaVersion: 3 },
    { ...claim({ source: "s-d", standing: "revoked" }), version: 2 },
  ]));
  assert.deepEqual(store.loadProblems(), [2, 3, 4].map((line) => "line " + line + ": invalid or unsupported label schema"));
  assert.deepEqual(store.all(), [claim()]);
  appendFileSync(file, lines([claim({ source: "s-e", standing: "revoked" })]));
  assert.deepEqual(store.all(), [], "a withdrawal without a version is honoured");
});

test("a withdrawal is written with a version that older builds refuse", (t) => {
  const file = storePath(t);
  openStore(file).revoke([claim({ evidence: "note:synthetic" })]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    ...claim({ evidence: "note:synthetic" }), standing: "revoked", schemaVersion: 2,
  });
  assert.deepEqual(openStore(file).rows(), [claim({ evidence: "note:synthetic", standing: "revoked" })]);
});

test("a failed withdrawal changes nothing and can be repeated", (t) => {
  const file = storePath(t);
  const store = openStore(file);
  mkdirSync(file);
  assert.throws(() => store.revoke([claim()]), { code: "EISDIR" });
  assert.deepEqual(store.rows(), []);
  rmdirSync(file);
  store.add([claim()], NOW);
  assert.deepEqual(store.resolveFor(W1, NOW, TTL).best, claim());
  assert.equal(store.revoke([claim()]).added, 1);
  assert.equal(store.resolveFor(W1, NOW, TTL).best, null);
});

// ---- withdrawn creator labels ---------------------------------------------------------------------

const TOKEN: CreatorSubject = {
  network: "solana-devnet", genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", mint: "M".repeat(44),
};
const CREATOR = "C".repeat(44);
const RIVAL = "R".repeat(44);
const BACKED: CreatorEvidenceReading = {
  state: "observed",
  value: {
    verdicts: [{ valid: true, claim: { ...TOKEN, creator: CREATOR, signedAt: NOW - 50, expiresAt: NOW + 500 } }],
    revocations: [],
  },
};
const launchLabel = (fields: { creator?: string; symbol?: string; observedAt?: number; mint?: string } = {}): LabelRecord =>
  labelsFromLaunches([{ ...TOKEN, creator: CREATOR, observedAt: NOW - 100, ...fields }])[0]!;

test("current evidence cannot verify a creator whose stored label was withdrawn", (t) => {
  const outcome = (store: FileLabelStore): string => {
    const { status, reason, creator, conflictCount } = store.resolveCreator(TOKEN, BACKED, NOW, TTL);
    return [status, reason, creator?.address ?? "nobody", conflictCount].join(" ");
  };
  const file = storePath(t);
  const store = openStore(file);
  store.add([launchLabel()], NOW);
  assert.equal(outcome(store), "verified  " + CREATOR + " 0");
  store.revoke([{ ...launchLabel(), source: "s-reviewer", observedAt: NOW, evidence: "note:synthetic" }]);
  assert.equal(outcome(store), "revoked evidence-revoked nobody 0");

  // Another text for the same token and creator does not bring the status back. Nor does a restart.
  store.add([launchLabel({ symbol: "SYN", observedAt: NOW - 5 }), launchLabel({ creator: RIVAL })], NOW);
  assert.equal(outcome(store), "revoked evidence-revoked nobody 1");
  const reopened = openStore(file);
  assert.equal(outcome(reopened), "revoked evidence-revoked nobody 1");
  assert.ok(Object.isFrozen(reopened.resolveCreator(TOKEN, BACKED, NOW, TTL)));

  // A withdrawn label about a rival or about another token takes nothing away from this creator.
  const other = openStore(storePath(t));
  other.add([launchLabel(), launchLabel({ creator: RIVAL })], NOW);
  other.revoke([launchLabel({ creator: RIVAL }), launchLabel({ mint: "N".repeat(44) })]);
  assert.equal(outcome(other), "verified  " + CREATOR + " 0");
  assert.equal(launchLabel().evidence, creatorLabelEvidence(TOKEN));
});

// ---- acceptance: verified labels ------------------------------------------------------------------

test("two identical verified labels merge into one verified label", () => {
  const rows = [claim({ standing: "verified" }), claim({ standing: "verified" })];
  const merged = mergeEntityLabels(rows, CLOCK);
  assert.deepEqual(merged.entities.map((entity) => entity.considered), [[claim({ standing: "verified" })]]);
  assert.equal(merged.entities[0]!.freshness, "fresh");
  assert.deepEqual([merged.coverage.acceptedRows, merged.coverage.duplicateRows], [1, 1]);

  const result = provenance(rows);
  assert.deepEqual(result, {
    wallets: [{
      address: W1,
      labels: [{
        kind: "exchange", label: "desk", standing: "verified", disputed: false, sources: ["s-a"],
        claims: [{ claim: claim(), standing: "verified" }],
      }],
      conflicts: [],
    }],
    rows: [claim({ standing: "verified" })],
    rejected: [],
    coverage: { status: "no-rejections", inputRows: 2, acceptedRows: 1, rejectedRows: 0, duplicateRows: 1, addresses: 1 },
  });
  assert.deepEqual(thawedPaths(result), []);
});

// ---- acceptance: unknown, stale and partial -------------------------------------------------------

test("unknown, stale and partial labels keep that standing and never read as fresh", () => {
  for (const standing of WEAK) {
    for (const rows of [
      [claim({ standing })],
      [claim({ standing }), claim({ standing: "verified" })],
      [claim({ standing: "verified" }), claim({ standing }), claim()],
    ]) {
      const [entity] = mergeEntityLabels(rows, CLOCK).entities;
      assert.equal(entity!.best.standing, standing);
      assert.equal(entity!.freshness, standing === "stale" ? "stale" : "unknown");
      assert.deepEqual(entity!.considered, [claim({ standing })], "one claim, with the weaker word about it");
      assert.equal(explainEntityLabels(rows, CLOCK).explanations[0]!.best.claim.standing, standing);
      const label = onlyLabel(onlyWallet(provenance(rows)));
      assert.deepEqual([label.standing, label.claims.map((one) => one.standing)], [standing, [standing]]);
    }
    // A verified claim of another source does not cover for the weak one. Both stay readable.
    const mixed = onlyLabel(onlyWallet(provenance([
      claim({ standing: "verified", confidence: 0.85 }), claim({ source: "s-b", standing }),
    ])));
    assert.deepEqual([mixed.standing, mixed.claims.map((one) => one.standing)], [standing, ["verified", standing]]);
  }
  const all = [claim({ standing: "stale" }), claim({ standing: "unknown" }), claim({ standing: "partial" })];
  assert.equal(onlyLabel(onlyWallet(provenance(all))).standing, "unknown", "the weakest of the three");
});

test("a label that nobody checked reads as unknown, and the store verifies nothing", (t) => {
  const checked = onlyLabel(onlyWallet(provenance([claim()])));
  assert.equal(checked.standing, "unknown");
  assert.deepEqual(provenance([claim()]).rows, [claim()], "the row itself still makes no statement");
  assert.equal(onlyLabel(onlyWallet(provenance([claim(), claim({ standing: "verified" })]))).standing, "verified");

  const store = openStore(storePath(t));
  store.add([claim()], NOW);
  assert.equal(onlyLabel(store.provenanceFor(W1, NOW, TTL)).standing, "unknown");
  assert.deepEqual(store.provenanceFor(W2, NOW, TTL), {
    address: W2, labels: [], conflicts: [],
    coverage: { status: "no-rejections", acceptedRows: 1, rejectedRows: 0, duplicateRows: 0 },
  });
  assert.deepEqual(thawedPaths(store.provenanceFor(W1, NOW, TTL)), []);
});

test("a verified label turns stale one second past its TTL, by its newest claim", () => {
  const at = (observedAt: number) => claim({ observedAt, standing: "verified" });
  const standingOf = (rows: ProvenancedLabel[]) => {
    const { standing, claims } = onlyLabel(onlyWallet(provenance(rows)));
    return [standing, ...claims.map((one) => one.standing)];
  };
  assert.deepEqual(standingOf([at(NOW - TTL)]), ["verified", "verified"]);
  assert.deepEqual(standingOf([at(NOW - TTL - 1)]), ["stale", "stale"]);
  assert.deepEqual(standingOf([at(NOW - TTL - 1), at(NOW)]), ["verified", "verified", "stale"]);
  // Age never hides a weaker word: an old unknown claim is unknown first.
  assert.deepEqual(standingOf([claim({ observedAt: 1 })]), ["unknown", "unknown"]);
});

test("a refused row leaves the coverage partial", (t) => {
  const result = provenance([claim({ standing: "verified" }), claim({ standing: "checked" as LabelStanding }), claim({ source: "" })]);
  assert.equal(result.coverage.status, "partial");
  assert.deepEqual(result.rejected.map((row) => [row.index, row.errors]), [
    [1, [{ code: "invalid-schema", message: "standing must be verified, stale, partial, unknown, revoked or absent" }]],
    [2, [{ code: "empty-source", message: "a label without a source is not a label" }]],
  ]);
  const file = storePath(t);
  writeFileSync(file, lines([claim()]) + "{\"torn\":");
  assert.equal(openStore(file).provenanceFor(W1, NOW, TTL).coverage.status, "partial");
});

// ---- the rules for conflicts ----------------------------------------------------------------------

test("a repeated claim counts as a duplicate, so the order leaves coverage alone", (t) => {
  const rows = [claim({ confidence: 0.8 }), claim({ confidence: 0.7 }), claim({ confidence: 0.7 }), claim({ kind: "fund" })];
  for (const order of permutations(rows)) {
    const file = storePath(t);
    writeFileSync(file, lines(order));
    const imported = openStore(file);
    const { best, conflicts, coverage } = imported.resolveFor(W1, NOW, TTL);
    assert.deepEqual([best, conflicts], [rows[0], [rows[3], rows[1]]]);
    assert.deepEqual(coverage, { status: "partial", acceptedRows: 1, rejectedRows: 2, duplicateRows: 1 });
    assert.deepEqual(imported.all(), [rows[0]]);

    const store = openStore(storePath(t));
    const { added, duplicates, rejected } = store.add(order, NOW);
    assert.deepEqual([added, duplicates, rejected.length], [1, 1, 2], "one batch gives the same counts");
    assert.deepEqual(store.resolveFor(W1, NOW, TTL).conflicts, conflicts);
  }
});

test("stores merged through their rows keep each other's withdrawals and conflicts", (t) => {
  const left = openStore(storePath(t));
  const right = openStore(storePath(t));
  left.add([claim(), claim({ label: "fund x", kind: "fund", source: "s-b" })], NOW);
  left.add([claim({ label: "fund x", kind: "fund", source: "s-b", confidence: 0.5 })], NOW);
  right.revoke([claim({ source: "s-reviewer" })]);
  const merged = provenance([...left.rows(), ...right.rows()]);
  assert.deepEqual(provenance([...right.rows(), ...left.rows()]), merged);
  assert.deepEqual(onlyWallet(merged).labels.map((label) => [label.label, label.standing, label.disputed]),
    [["desk", "revoked", true], ["fund x", "unknown", true]]);
  assert.deepEqual(onlyWallet(merged).conflicts.map(({ reason }) => reason), ["revoked-and-asserted", "same-observation-differs"]);
  assert.deepEqual(onlyWallet(merged).labels[0]!.sources, ["s-a", "s-reviewer"]);
});

test("labels that agree or differ in kind start no dispute", () => {
  const wallet = onlyWallet(provenance([
    claim({ standing: "verified" }),
    claim({ source: "s-b" }),
    claim({ label: "early buyer", kind: "behavior", source: "s-c" }),
    claim({ label: "outranked desk", source: "s-d", confidence: 0.5 }),
  ]));
  assert.deepEqual(wallet.conflicts, []);
  assert.deepEqual(wallet.labels.map((label) => [label.label, label.disputed]),
    [["desk", false], ["early buyer", false], ["outranked desk", false]]);
});

test("a copied launch label about another token casts no doubt on the genuine one", () => {
  const genuine = launchLabel();
  const copied = { ...genuine, evidence: creatorLabelEvidence({ ...TOKEN, mint: "N".repeat(44) }) };
  assert.deepEqual(onlyWallet(provenance([genuine, copied])).conflicts, []);
  // About the same token, another confidence is a contradiction.
  const weaker = { ...genuine, confidence: 0.4 };
  assert.deepEqual(onlyWallet(provenance([genuine, weaker])).conflicts.map(({ reason }) => reason), ["same-observation-differs"]);
});

test("a withdrawal covers its source's claims up to and including its own second", () => {
  const withdrawal = claim({ standing: "revoked", confidence: 0.5 });
  const standings = [-1, 0, 1].map((offset) => {
    const wallet = onlyWallet(provenance([claim({ observedAt: withdrawal.observedAt + offset, standing: "verified" }), withdrawal]));
    const held = onlyLabel(wallet).claims.find((one) => one.claim.confidence === 0.8)!;
    return [onlyLabel(wallet).standing, held.standing, wallet.conflicts.length];
  });
  assert.deepEqual(standings, [["revoked", "revoked", 0], ["revoked", "revoked", 0], ["revoked", "verified", 1]]);
});

// ---- arguments and hostile rows -------------------------------------------------------------------

test("the provenance merge needs a clock and reads each field once", () => {
  const reads: Record<string, number> = {};
  const fields = claim({ evidence: "note:synthetic", standing: "verified" });
  const watched = Object.defineProperties({}, Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, {
    enumerable: true,
    get: () => {
      reads[name] = (reads[name] ?? 0) + 1;
      return reads[name] === 1 ? value : "changed";
    },
  }]))) as ProvenancedLabel;
  const run = (options: unknown) => () => mergeLabelProvenance([watched], options as { now: number });
  assert.throws(run(undefined), { name: "TypeError", message: /options must be an object/ });
  assert.throws(run({}), { name: "TypeError", message: /now must be a number/ });
  assert.throws(run({ now: Number.NaN }), { name: "RangeError", message: /now must be finite/ });
  assert.throws(run({ now: NOW, ttlSeconds: -1 }), { name: "RangeError", message: /ttlSeconds must be finite/ });
  assert.deepEqual(reads, {}, "bad arguments are refused before any row is read");

  assert.deepEqual(mergeLabelProvenance([watched], CLOCK).rows, [fields]);
  assert.deepEqual(new Set(Object.values(reads)), new Set([1]));
  assert.equal(Object.keys(reads).length, 8);
});

test("the store reads each field of a new row once", (t) => {
  let reads = 0;
  const shifting = {
    ...plain(claim()),
    get confidence(): number {
      reads += 1;
      return reads === 1 ? 0.4 : 1;
    },
  };
  const store = openStore(storePath(t));
  assert.equal(store.add([shifting], NOW).added, 1);
  assert.equal(reads, 1);
  assert.deepEqual(store.all(), [claim({ confidence: 0.4 })]);
});
