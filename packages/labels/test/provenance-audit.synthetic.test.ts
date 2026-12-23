// Synthetic fixtures only: every address, mint, label and source below is a made-up string, not chain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { labelsFromLaunches, labelsFromTrades, type ArkhamEntityRecord, type LabelRecord, type LaunchRecord } from "../src/index.js";
import { auditLaunchTradeLabels, type LaunchTradeAudit, type LaunchTradeAuditInput } from "../src/provenance-audit.js";

const MINT_A = "M".repeat(32);
const MINT_B = "N".repeat(32);
const MINT_C = "P".repeat(32);
const BUYER = "B".repeat(32);
const CREATOR = "C".repeat(32);
const OTHER = "D".repeat(32);
const WALLET_E = "E".repeat(32);
const WALLET_F = "F".repeat(32);
const DESK = "W".repeat(32);
const STRANGER = "Z".repeat(32);

const launchClaimA: LabelRecord = { address: CREATOR, label: "creator of MMMMMM... (SYN)", kind: "creator", source: "launch-index", confidence: 1, observedAt: 90, evidence: "mint:" + MINT_A };
const launchClaimB: LabelRecord = { address: OTHER, label: "creator of NNNNNN...", kind: "creator", source: "launch-index", confidence: 1, observedAt: 95, evidence: "mint:" + MINT_B };
const creatorEarly: LabelRecord = { address: CREATOR, label: "early buyer of MMMMMM... (rank 1)", kind: "behavior", source: "trade-rank", confidence: 0.9, observedAt: 100, evidence: "trade:t-1" };
const buyerEarly: LabelRecord = { address: BUYER, label: "early buyer of MMMMMM... (rank 2)", kind: "behavior", source: "trade-rank", confidence: 0.5, observedAt: 105, evidence: "trade:t-2" };
const arkhamCreator: LabelRecord = { address: CREATOR, label: "creator of MMMMMM... (SYN)", kind: "creator", source: "arkham-import", confidence: 0.95, observedAt: 80, evidence: "mint:" + MINT_A };
const arkhamFund: LabelRecord = { address: CREATOR, label: "Synthetic Fund One", kind: "fund", source: "arkham-import", confidence: 0.6, observedAt: 85 };
const arkhamExchange: LabelRecord = { address: BUYER, label: "Synthetic Exchange", kind: "exchange", source: "arkham-import", confidence: 0.6, observedAt: 70 };

/** The export the fixture's claims support, written out by hand. */
const EXPORT: ArkhamEntityRecord[] = [
  {
    address: BUYER,
    labels: [
      { label: "Synthetic Exchange", tag: "exchange", confidence: 0.6, sources: ["arkham-import"] },
      { label: "early buyer of MMMMMM... (rank 2)", tag: "behavioral", confidence: 0.5, sources: ["trade-rank"] },
    ],
  },
  {
    address: CREATOR,
    labels: [
      { label: "creator of MMMMMM... (SYN)", tag: "creator", confidence: 1, sources: ["arkham-import", "launch-index"] },
      { label: "early buyer of MMMMMM... (rank 1)", tag: "behavioral", confidence: 0.9, sources: ["trade-rank"] },
      { label: "Synthetic Fund One", tag: "fund", confidence: 0.6, sources: ["arkham-import"] },
    ],
  },
  { address: OTHER, labels: [{ label: "creator of NNNNNN...", tag: "creator", confidence: 1, sources: ["launch-index"] }] },
];

/** Two launches, two trade-ranked buyers and three Arkham imports, spread over three wallets. */
function fixture(): { launches: LaunchRecord[]; labels: LabelRecord[] } {
  const launches: LaunchRecord[] = [
    { mint: MINT_A, symbol: "SYN", creator: CREATOR, observedAt: 90 },
    { mint: MINT_B, creator: OTHER, observedAt: 95 },
  ];
  const fromTrades = labelsFromTrades([
    { id: "t-1", mint: MINT_A, trader: CREATOR, side: "buy", at: 100 },
    { id: "t-2", mint: MINT_A, trader: BUYER, side: "buy", at: 105 },
  ], { earlyBuyers: 2 });
  return { launches, labels: [...fromTrades, { ...arkhamCreator }, { ...arkhamFund }, { ...arkhamExchange }] };
}

function cast<T>(value: unknown): T {
  return value as T;
}

/** Input list, position and codes of each refused row. */
function refusals(audit: LaunchTradeAudit): Array<[string, number, string[]]> {
  return audit.refused.map((row) => [row.input, row.index, row.errors.map((error) => error.code)]);
}

/** Code, record, entry and wallet of each export finding. */
function findings(audit: LaunchTradeAudit): Array<[string, number | null, number | null, string | null]> {
  return audit.nonconformities.map((finding) => [finding.code, finding.record, finding.entry, finding.address]);
}

function permutations<T>(values: readonly T[]): T[][] {
  if (values.length <= 1) return [[...values]];
  const orders: T[][] = [];
  values.forEach((value, at) => {
    for (const rest of permutations([...values.slice(0, at), ...values.slice(at + 1)])) orders.push([value, ...rest]);
  });
  return orders;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/** An object whose getters count how often each field is read. */
function countingRow(fields: Record<string, unknown>, reads: Record<string, number>): unknown {
  const row = {};
  for (const [key, value] of Object.entries(fields)) {
    reads[key] = 0;
    Object.defineProperty(row, key, { enumerable: true, get: () => { reads[key]! += 1; return value; } });
  }
  return row;
}

// ---- normal ---------------------------------------------------------------------------------------

test("launch, trade and Arkham rows audit into one conformant merged view and export", () => {
  const audit = auditLaunchTradeLabels(fixture());

  assert.deepEqual(audit, {
    status: "conformant",
    refused: [],
    merged: {
      entities: [
        {
          address: BUYER,
          best: arkhamExchange,
          primaryTag: "exchange",
          conflicts: [],
          freshness: "unknown",
          considered: [arkhamExchange, buyerEarly],
          sources: ["arkham-import", "trade-rank"],
          arkham: EXPORT[0],
        },
        {
          address: CREATOR,
          best: launchClaimA,
          primaryTag: "creator",
          conflicts: [],
          freshness: "unknown",
          considered: [launchClaimA, arkhamCreator, creatorEarly, arkhamFund],
          sources: ["arkham-import", "launch-index", "trade-rank"],
          arkham: EXPORT[1],
        },
        {
          address: OTHER,
          best: launchClaimB,
          primaryTag: "creator",
          conflicts: [],
          freshness: "unknown",
          considered: [launchClaimB],
          sources: ["launch-index"],
          arkham: EXPORT[2],
        },
      ],
      rejected: [],
      coverage: { status: "no-rejections", inputRows: 7, acceptedRows: 7, rejectedRows: 0, duplicateRows: 0, addresses: 3 },
    },
    arkham: EXPORT,
    checkedExport: "derived",
    nonconformities: [],
    coverage: { launchRows: 2, labelRows: 5, refusedRows: 0, acceptedClaims: 7, duplicateClaims: 0, wallets: 3, exportRecords: 3 },
  });
});

test("dedup: a repeated launch, a later re-observation and a copied launch-index row add no new Arkham entry", () => {
  const launch: LaunchRecord = { mint: MINT_A, symbol: "SYN", creator: CREATOR, observedAt: 90 };
  const reobserved: LaunchRecord = { ...launch, observedAt: 120 };
  const copied = labelsFromLaunches([launch])[0]!;

  const audit = auditLaunchTradeLabels({ launches: [launch, { ...launch }, reobserved], labels: [copied, { ...arkhamCreator }] });

  assert.deepEqual(refusals(audit), []);
  assert.deepEqual(audit.coverage, {
    launchRows: 3, labelRows: 2, refusedRows: 0, acceptedClaims: 3, duplicateClaims: 2, wallets: 1, exportRecords: 1,
  });
  const entity = audit.merged.entities[0]!;
  assert.deepEqual(entity.considered, [{ ...launchClaimA, observedAt: 120 }, launchClaimA, arkhamCreator]);
  assert.deepEqual(entity.best, { ...launchClaimA, observedAt: 120 });
  assert.deepEqual(audit.arkham, [{
    address: CREATOR,
    labels: [{ label: "creator of MMMMMM... (SYN)", tag: "creator", confidence: 1, sources: ["arkham-import", "launch-index"] }],
  }]);
  assert.equal(audit.status, "conformant");
});

test("zero label loss: disjoint launch and label wallets each keep their one claim", () => {
  const creators = [WALLET_E, WALLET_F, "G".repeat(32), "H".repeat(32)];
  const launches: LaunchRecord[] = creators.map((creator, at) => ({ mint: "QRST"[at]!.repeat(32), creator, observedAt: 10 + at }));
  const labels: LabelRecord[] = [
    { address: "J".repeat(32), label: "desk one", kind: "exchange", source: "arkham-import", confidence: 0.6, observedAt: 1 },
    { address: "K".repeat(32), label: "relay", kind: "bot", source: "manual-review", confidence: 0.4, observedAt: 2 },
    { address: "L".repeat(32), label: "vault", kind: "contract", source: "arkham-import", confidence: 0.95, observedAt: 3, evidence: "arkham:syn-3" },
    { address: DESK, label: "team wallet", kind: "team", source: "manual-review", confidence: 0.7, observedAt: 4 },
  ];
  const expectedClaims = [...labelsFromLaunches(launches), ...labels];

  const audit = auditLaunchTradeLabels({ launches, labels });

  assert.equal(audit.status, "conformant");
  assert.equal(audit.merged.entities.length, 8);
  for (const claim of expectedClaims) {
    const entity = audit.merged.entities.find((candidate) => candidate.address === claim.address);
    assert.deepEqual(entity?.considered, [claim], "claim of " + claim.address.slice(0, 4) + " survives alone");
  }
  assert.deepEqual(audit.arkham.map((record) => record.labels.length), [1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(audit.arkham.map((record) => record.address), expectedClaims.map((claim) => claim.address).sort());
  assert.deepEqual(audit.arkham, audit.merged.entities.map((entity) => entity.arkham));
  const { coverage } = audit;
  assert.equal(coverage.launchRows + coverage.labelRows, coverage.refusedRows + coverage.acceptedClaims + coverage.duplicateClaims);
  assert.deepEqual(coverage, { launchRows: 4, labelRows: 4, refusedRows: 0, acceptedClaims: 8, duplicateClaims: 0, wallets: 8, exportRecords: 8 });
});

test("precedence: every input order gives the same merged view, the same export and the same refused rows", () => {
  const deskOld: LabelRecord = { address: DESK, label: "Desk A", kind: "exchange", source: "s-old", confidence: 0.7, observedAt: 50 };
  const deskNew: LabelRecord = { address: DESK, label: "Desk Z", kind: "exchange", source: "s-new", confidence: 0.7, observedAt: 60 };
  const launches: LaunchRecord[] = [
    { mint: MINT_A, symbol: "SYN", creator: CREATOR, observedAt: 90 },
    { mint: MINT_C, creator: WALLET_E, observedAt: 10 },
    { mint: MINT_C, creator: WALLET_F, observedAt: 11 },
  ];
  const labels = [deskOld, deskNew, arkhamCreator];
  const refusedRows = (audit: LaunchTradeAudit, rowsOf: { launches: LaunchRecord[]; labels: LabelRecord[] }): string[] =>
    audit.refused.map((row) => {
      const source = row.input === "launches" ? rowsOf.launches[row.index]!.creator : rowsOf.labels[row.index]!.address;
      return row.input + ":" + source.slice(0, 1) + ":" + row.errors.map((error) => error.code).join(",");
    }).sort();

  const first = auditLaunchTradeLabels({ launches, labels });
  const desk = first.merged.entities.find((entity) => entity.address === DESK)!;
  assert.deepEqual(desk.best, deskNew, "recency breaks the confidence tie");
  assert.deepEqual(desk.conflicts, [deskOld]);
  assert.deepEqual(first.arkham.find((record) => record.address === DESK)!.labels.map((entry) => entry.label), ["Desk A", "Desk Z"]);
  assert.deepEqual(first.merged.entities.find((entity) => entity.address === CREATOR)!.best, launchClaimA);
  assert.deepEqual(refusedRows(first, { launches, labels }), ["launches:E:conflicting-creator", "launches:F:conflicting-creator"]);

  let runs = 0;
  for (const launchOrder of permutations(launches)) {
    for (const labelOrder of permutations(labels)) {
      const audit = auditLaunchTradeLabels({ launches: launchOrder, labels: labelOrder });
      assert.deepEqual(
        { status: audit.status, merged: audit.merged, arkham: audit.arkham, nonconformities: audit.nonconformities, coverage: audit.coverage },
        { status: first.status, merged: first.merged, arkham: first.arkham, nonconformities: first.nonconformities, coverage: first.coverage },
      );
      assert.deepEqual(refusedRows(audit, { launches: launchOrder, labels: labelOrder }), refusedRows(first, { launches, labels }));
      runs += 1;
    }
  }
  assert.equal(runs, 36);
});

// ---- adversarial ----------------------------------------------------------------------------------

test("malformed wallet addresses and rows are refused with every reason and never merged", () => {
  const launches = cast<LaunchRecord[]>([
    { mint: MINT_A, creator: "", observedAt: 1 },
    { mint: MINT_A, creator: "0OIl" + "C".repeat(28), observedAt: 1 },
    { mint: "M".repeat(45), creator: CREATOR, observedAt: 1 },
    { mint: " " + MINT_A, creator: CREATOR, symbol: " SYN", observedAt: 1 },
    null,
    undefined,
    { mint: MINT_A, creator: CREATOR, observedAt: "90" },
    Object.defineProperty({ mint: MINT_A, observedAt: 1 }, "creator", { enumerable: true, get: () => { throw new Error("unreadable"); } }),
    { mint: MINT_A, creator: CREATOR, observedAt: -1 },
    { mint: MINT_B, creator: OTHER, observedAt: 95 },
  ]);
  delete (launches as unknown[])[5];
  const labels = cast<LabelRecord[]>([
    { address: "C".repeat(31), label: "desk", kind: "exchange", source: "s-a", confidence: 0.5, observedAt: 1 },
    { address: DESK, label: "desk", kind: "exchange", source: " padded", confidence: 0.5, observedAt: 1 },
    { address: DESK, label: "desk", kind: "toString", source: "s-a", confidence: 0.5, observedAt: 1 },
    undefined,
    { address: DESK, label: "desk", kind: "exchange", source: "s-a", confidence: 0.95, observedAt: 1 },
    Object.defineProperty({ label: "desk" }, "address", { enumerable: true, get: () => { throw new Error("unreadable"); } }),
  ]);
  delete (labels as unknown[])[3];
  // The deriver drops an empty creator without a word; the audit names it.
  assert.deepEqual(labelsFromLaunches([launches[0]!]), []);

  const audit = auditLaunchTradeLabels({ launches, labels });

  assert.deepEqual(refusals(audit), [
    ["launches", 0, ["invalid-creator"]],
    ["launches", 1, ["invalid-creator"]],
    ["launches", 2, ["invalid-mint"]],
    ["launches", 3, ["invalid-mint", "invalid-symbol"]],
    ["launches", 4, ["invalid-launch"]],
    ["launches", 5, ["invalid-launch"]],
    ["launches", 6, ["invalid-launch"]],
    ["launches", 7, ["invalid-launch"]],
    ["launches", 8, ["invalid-observation-time"]],
    ["labels", 0, ["invalid-address"]],
    ["labels", 1, ["padded-text"]],
    ["labels", 2, ["invalid-schema"]],
    ["labels", 3, ["invalid-schema"]],
    ["labels", 4, ["high-confidence-without-evidence"]],
    ["labels", 5, ["invalid-schema"]],
  ]);
  assert.equal(audit.refused[0]!.errors[0]!.message, "creator is not a base58 public key");
  assert.equal(audit.refused[5]!.errors[0]!.message, "a hole in the list is not a launch");
  assert.equal(audit.refused[7]!.errors[0]!.message, "a field of the launch could not be read");
  assert.equal(audit.refused[12]!.errors[0]!.message, "a hole in the list is not a label");
  assert.equal(audit.refused[14]!.errors[0]!.message, "a field of the label could not be read");
  assert.deepEqual(audit.merged.entities.map((entity) => entity.considered), [[launchClaimB]]);
  assert.equal(audit.status, "nonconformant");
  assert.deepEqual(audit.nonconformities, []);
  assert.deepEqual(audit.coverage, {
    launchRows: 10, labelRows: 6, refusedRows: 15, acceptedClaims: 1, duplicateClaims: 0, wallets: 1, exportRecords: 1,
  });
});

test("sources naming different creators for one mint lose every creator claim for it", () => {
  const launches: LaunchRecord[] = [
    { mint: MINT_A, symbol: "SYN", creator: CREATOR, observedAt: 90 },
    { mint: MINT_B, creator: OTHER, observedAt: 95 },
    { mint: MINT_C, creator: WALLET_E, observedAt: 10 },
    { mint: MINT_C, creator: WALLET_F, observedAt: 11 },
  ];
  const disputed: LabelRecord = { ...arkhamCreator, address: BUYER };

  const audit = auditLaunchTradeLabels({ launches, labels: [disputed, { ...arkhamExchange }] });

  assert.deepEqual(refusals(audit), [
    ["launches", 0, ["conflicting-creator"]],
    ["launches", 2, ["conflicting-creator"]],
    ["launches", 3, ["conflicting-creator"]],
    ["labels", 0, ["conflicting-creator"]],
  ]);
  assert.equal(audit.refused[0]!.errors[0]!.message, "the sources name different creators for this mint");
  assert.deepEqual(audit.merged.entities.map((entity) => [entity.address, entity.considered]), [
    [BUYER, [arkhamExchange]],
    [OTHER, [launchClaimB]],
  ]);
  assert.equal(audit.merged.entities.some((entity) => entity.primaryTag === "creator" && entity.address !== OTHER), false);
  assert.equal(audit.status, "nonconformant");
  assert.deepEqual(audit.nonconformities, []);
  assert.deepEqual(audit.coverage, {
    launchRows: 4, labelRows: 2, refusedRows: 4, acceptedClaims: 2, duplicateClaims: 0, wallets: 2, exportRecords: 2,
  });
});

test("launches of one mint that disagree on its symbol lose all its creator claims", () => {
  const launches: LaunchRecord[] = [
    { mint: MINT_A, symbol: "SYN", creator: CREATOR, observedAt: 90 },
    { mint: MINT_A, creator: CREATOR, observedAt: 92 },
    { mint: MINT_B, symbol: "TWO", creator: CREATOR, observedAt: 95 },
    { mint: MINT_B, symbol: "TWO", creator: CREATOR, observedAt: 96 },
  ];

  const audit = auditLaunchTradeLabels({ launches, labels: [{ ...arkhamCreator }] });

  assert.deepEqual(refusals(audit), [
    ["launches", 0, ["conflicting-symbol"]],
    ["launches", 1, ["conflicting-symbol"]],
    ["labels", 0, ["conflicting-symbol"]],
  ]);
  assert.equal(audit.refused[0]!.errors[0]!.message, "the launches of this mint carry different symbols");
  const twoClaim: LabelRecord = { ...launchClaimB, address: CREATOR, label: "creator of NNNNNN... (TWO)" };
  assert.deepEqual(audit.merged.entities.map((entity) => entity.considered), [[{ ...twoClaim, observedAt: 96 }, twoClaim]]);
  assert.deepEqual(audit.arkham, [{
    address: CREATOR,
    labels: [{ label: "creator of NNNNNN... (TWO)", tag: "creator", confidence: 1, sources: ["launch-index"] }],
  }]);
});

test("a launch-index claim that no given launch derives is refused and cannot dispute the real creator", () => {
  const launch: LaunchRecord = { mint: MINT_A, symbol: "SYN", creator: CREATOR, observedAt: 90 };
  const derived = labelsFromLaunches([launch])[0]!;
  const labels: LabelRecord[] = [
    { ...derived },
    { ...derived, observedAt: 91 },
    { ...derived, address: OTHER },
    { address: BUYER, label: "smart money", kind: "behavior", source: "launch-index", confidence: 0.5, observedAt: 1 },
    { ...launchClaimB },
  ];

  const audit = auditLaunchTradeLabels({ launches: [launch], labels });

  assert.deepEqual(refusals(audit), [
    ["labels", 1, ["unbacked-launch-claim"]],
    ["labels", 2, ["unbacked-launch-claim"]],
    ["labels", 3, ["unbacked-launch-claim"]],
    ["labels", 4, ["unbacked-launch-claim"]],
  ]);
  assert.equal(audit.refused[0]!.errors[0]!.message, "no launch given to this audit derives this launch-index claim");
  assert.deepEqual(audit.merged.entities.map((entity) => [entity.address, entity.considered]), [[CREATOR, [launchClaimA]]]);
  assert.deepEqual(audit.coverage, {
    launchRows: 1, labelRows: 5, refusedRows: 4, acceptedClaims: 1, duplicateClaims: 1, wallets: 1, exportRecords: 1,
  });
});

// ---- Arkham export conformance ------------------------------------------------------------------

test("export check: lost or unbacked wallets and labels are each named", () => {
  const exported = structuredClone(EXPORT);
  exported[0]!.labels.pop();
  exported[1]!.labels.push({ label: "insider", tag: "team", confidence: 0.1, sources: ["arkham-import"] });
  exported.pop();
  exported.push({ address: STRANGER, labels: [{ label: "whale", tag: "person", confidence: 0.3, sources: ["arkham-import"] }] });

  const audit = auditLaunchTradeLabels({ ...fixture(), arkham: exported });

  assert.deepEqual(findings(audit), [
    ["arkham-missing-label", 0, null, BUYER],
    ["arkham-unbacked-label", 1, 3, CREATOR],
    ["arkham-unbacked-wallet", 2, null, STRANGER],
    ["arkham-missing-wallet", null, null, OTHER],
  ]);
  assert.equal(audit.nonconformities[0]!.message, "the entry early buyer of MMMMMM... (rank 2) (behavioral) is missing");
  assert.equal(audit.status, "nonconformant");
  assert.equal(audit.checkedExport, "supplied");
  assert.deepEqual(audit.refused, []);
  assert.deepEqual(audit.arkham, EXPORT, "the report still carries the export the claims support");
  assert.equal(audit.coverage.exportRecords, 3);
});

test("export check: unattributed entries and any source or confidence drift are each named", () => {
  const exported = structuredClone(EXPORT);
  exported[0]!.labels[0]!.confidence = 0.9;
  exported[0]!.labels[1]!.sources = [];
  exported[1]!.labels[0]!.sources = ["launch-index", "arkham-import"];
  exported[1]!.labels[1]!.sources = ["trade-rank", "trade-rank"];
  exported[1]!.labels[2]!.sources = ["made-up"];
  exported[2]!.labels[0]!.sources = ["arkham-import"];

  const audit = auditLaunchTradeLabels({ ...fixture(), arkham: exported });

  assert.deepEqual(findings(audit), [
    ["arkham-confidence-mismatch", 0, 0, BUYER],
    ["arkham-unattributed", 0, 1, BUYER],
    ["arkham-source-mismatch", 1, 0, CREATOR],
    ["arkham-source-mismatch", 1, 1, CREATOR],
    ["arkham-source-mismatch", 1, 2, CREATOR],
    ["arkham-source-mismatch", 2, 0, OTHER],
  ]);
  assert.equal(audit.nonconformities[0]!.message, "confidence must be 0.6, the highest of its claims");
  assert.equal(audit.nonconformities[1]!.message, "an entry without a source is not a label");
  assert.equal(audit.nonconformities[2]!.message, "sources must be arkham-import, launch-index in code-unit order");
  const shorter = structuredClone(EXPORT);
  shorter[1]!.labels[0]!.sources = ["arkham-import"];
  assert.deepEqual(findings(auditLaunchTradeLabels({ ...fixture(), arkham: shorter })), [["arkham-source-mismatch", 1, 0, CREATOR]]);
  assert.equal(auditLaunchTradeLabels({ ...fixture(), arkham: structuredClone(EXPORT) }).status, "conformant");
});

test("export check: order, duplicates and malformed records are findings, never exceptions", () => {
  const swapped = [EXPORT[1]!, EXPORT[0]!, EXPORT[2]!];
  assert.deepEqual(findings(auditLaunchTradeLabels({ ...fixture(), arkham: swapped })), [["arkham-order", 1, null, BUYER]]);

  const reordered = structuredClone(EXPORT);
  reordered[1]!.labels.reverse();
  assert.deepEqual(findings(auditLaunchTradeLabels({ ...fixture(), arkham: reordered })), [
    ["arkham-order", 1, 1, CREATOR],
    ["arkham-order", 1, 2, CREATOR],
  ]);

  const repeated = structuredClone(EXPORT);
  repeated[1]!.labels.push(structuredClone(EXPORT[1]!.labels[2]!));
  repeated.splice(2, 0, structuredClone(EXPORT[1]!));
  assert.deepEqual(findings(auditLaunchTradeLabels({ ...fixture(), arkham: repeated })), [
    ["arkham-duplicate", 1, 3, CREATOR],
    ["arkham-duplicate", 2, null, CREATOR],
  ]);
  const revisited = [...EXPORT, EXPORT[0]!];
  assert.deepEqual(findings(auditLaunchTradeLabels({ ...fixture(), arkham: revisited })), [
    ["arkham-order", 3, null, BUYER],
    ["arkham-duplicate", 3, null, BUYER],
  ]);

  const unreadable = Object.defineProperty({}, "label", { enumerable: true, get: () => { throw new Error("unreadable"); } });
  const broken: unknown[] = [
    null,
    { address: 5, labels: [] },
    { address: BUYER, labels: "not a list" },
    { address: CREATOR, labels: [null, unreadable, { label: "x", tag: "fund", confidence: Number.NaN, sources: [] }, { label: "x", tag: "fund", confidence: 0.1, sources: [7] }, ...EXPORT[1]!.labels] },
    EXPORT[2]!,
  ];
  broken.length += 1;
  const audit = auditLaunchTradeLabels({ ...fixture(), arkham: cast<ArkhamEntityRecord[]>(broken) });
  assert.deepEqual(findings(audit), [
    ["arkham-malformed", 0, null, null],
    ["arkham-malformed", 1, null, null],
    ["arkham-malformed", 2, null, BUYER],
    ["arkham-malformed", 3, 0, CREATOR],
    ["arkham-malformed", 3, 1, CREATOR],
    ["arkham-malformed", 3, 2, CREATOR],
    ["arkham-malformed", 3, 3, CREATOR],
    ["arkham-malformed", 5, null, null],
  ]);
  assert.deepEqual(audit.nonconformities.map((finding) => finding.message), [
    "an export record must be an object",
    "the record's address must be a string",
    "the record's labels must be an array",
    "an entry must be an object",
    "a field of the entry could not be read",
    "an entry's confidence must be a finite number",
    "every source must be a string",
    "a hole in the export is not a record",
  ]);
});

// ---- clock, arguments, purity, empty ------------------------------------------------------------

test("future observations are refused only when a clock is given, and that clock also drives freshness", () => {
  const input = {
    launches: [{ mint: MINT_A, creator: CREATOR, observedAt: 1_000 }],
    labels: [{ address: DESK, label: "desk", kind: "exchange", source: "s-a", confidence: 0.5, observedAt: 2_000 } as LabelRecord],
  };
  const early = auditLaunchTradeLabels({ ...input, now: 900 });
  assert.deepEqual(refusals(early), [["launches", 0, ["future-observation"]], ["labels", 0, ["future-observation"]]]);
  assert.equal(early.coverage.wallets, 0);
  assert.equal(early.status, "nonconformant");

  const freshness = (audit: LaunchTradeAudit): string[][] => audit.merged.entities.map((entity) => [entity.address.slice(0, 1), entity.freshness]);
  assert.deepEqual(freshness(auditLaunchTradeLabels(input)), [["C", "unknown"], ["W", "unknown"]]);
  assert.deepEqual(freshness(auditLaunchTradeLabels({ ...input, now: 1_000 + 30 * 86_400 + 1 })), [["C", "stale"], ["W", "fresh"]]);
  assert.deepEqual(freshness(auditLaunchTradeLabels({ ...input, now: 2_000, ttlSeconds: 0 })), [["C", "stale"], ["W", "fresh"]]);
});

test("unusable arguments throw TypeError or RangeError before any row is read", () => {
  const bad = (input: unknown): (() => LaunchTradeAudit) => () => auditLaunchTradeLabels(input as LaunchTradeAuditInput);
  assert.throws(bad(null), { name: "TypeError", message: /input must be an object/ });
  assert.throws(bad({}), { name: "TypeError", message: /launches must be an array/ });
  assert.throws(bad({ launches: [], labels: "rows" }), { name: "TypeError", message: /labels must be an array/ });
  assert.throws(bad({ launches: [], arkham: {} }), { name: "TypeError", message: /arkham must be an array/ });
  assert.throws(bad({ launches: [], now: "1" }), { name: "TypeError", message: /now must be a number/ });
  assert.throws(bad({ launches: [], now: Number.NaN }), { name: "RangeError", message: /now must be finite/ });
  assert.throws(bad({ launches: [], now: Number.POSITIVE_INFINITY }), { name: "RangeError" });
  assert.throws(bad({ launches: [], ttlSeconds: "1" }), { name: "TypeError", message: /ttlSeconds must be a number/ });
  assert.throws(bad({ launches: [], ttlSeconds: -1 }), { name: "RangeError", message: /ttlSeconds must be finite/ });
  assert.throws(bad({ launches: [], ttlSeconds: Number.NaN }), { name: "RangeError" });
  const reads: Record<string, number> = {};
  const watched = countingRow({ mint: MINT_A, creator: CREATOR, observedAt: 1 }, reads);
  assert.throws(bad({ launches: [watched], now: Number.NaN }), RangeError);
  assert.deepEqual(reads, { mint: 0, creator: 0, observedAt: 0 });
});

test("pure: frozen inputs stay unchanged, each row field is read once, and no input object is shared", () => {
  const { launches, labels } = fixture();
  const exported = structuredClone(EXPORT);
  const input = deepFreeze({ launches, labels, arkham: exported, now: 200 });
  const before = structuredClone(input);

  const audit = auditLaunchTradeLabels(input);

  assert.deepEqual(input, before);
  assert.equal(audit.status, "conformant");
  const outputClaims = audit.merged.entities.flatMap((entity) => [entity.best, ...entity.considered]);
  for (const row of labels) assert.equal(outputClaims.includes(row), false);
  assert.deepEqual(audit.arkham, exported);
  assert.notEqual(audit.arkham, exported);

  const labelReads: Record<string, number> = {};
  const launchReads: Record<string, number> = {};
  const watchedLabel = countingRow({ ...arkhamCreator }, labelReads);
  const watchedLaunch = countingRow({ mint: MINT_A, symbol: "SYN", creator: CREATOR, observedAt: 90 }, launchReads);
  const watchedAudit = auditLaunchTradeLabels({ launches: cast<LaunchRecord[]>([watchedLaunch]), labels: cast<LabelRecord[]>([watchedLabel]) });
  assert.deepEqual(labelReads, { address: 1, label: 1, kind: 1, source: 1, confidence: 1, observedAt: 1, evidence: 1 });
  assert.deepEqual(launchReads, { mint: 1, symbol: 1, creator: 1, observedAt: 1 });
  assert.deepEqual(watchedAudit.arkham, [{
    address: CREATOR,
    labels: [{ label: "creator of MMMMMM... (SYN)", tag: "creator", confidence: 1, sources: ["arkham-import", "launch-index"] }],
  }]);
});

test("empty input reads as empty, never as conformant, and an export alone is unbacked", () => {
  assert.deepEqual(auditLaunchTradeLabels({ launches: [] }), {
    status: "empty",
    refused: [],
    merged: {
      entities: [],
      rejected: [],
      coverage: { status: "no-rejections", inputRows: 0, acceptedRows: 0, rejectedRows: 0, duplicateRows: 0, addresses: 0 },
    },
    arkham: [],
    checkedExport: "derived",
    nonconformities: [],
    coverage: { launchRows: 0, labelRows: 0, refusedRows: 0, acceptedClaims: 0, duplicateClaims: 0, wallets: 0, exportRecords: 0 },
  });
  const suppliedEmpty = auditLaunchTradeLabels({ launches: [], labels: [], arkham: [] });
  assert.deepEqual([suppliedEmpty.status, suppliedEmpty.checkedExport], ["empty", "supplied"]);

  const exportOnly = auditLaunchTradeLabels({ launches: [], arkham: [{ address: DESK, labels: [] }] });
  assert.equal(exportOnly.status, "nonconformant");
  assert.deepEqual(findings(exportOnly), [["arkham-unbacked-wallet", 0, null, DESK]]);

  const allRefused = auditLaunchTradeLabels({ launches: [], labels: cast<LabelRecord[]>([{ address: "bad" }]) });
  assert.equal(allRefused.status, "nonconformant");
  assert.equal(allRefused.coverage.wallets, 0);
});
