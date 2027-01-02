/**
 * Edge cases for auditProjectPresetMatrix, next to preset-audit.synthetic.test.ts.
 * Covers one violating and one conforming run per finding kind, the order of findings,
 * how counts follow from findings, and malformed cases. Synthetic input only, no files.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { auditProjectPresetMatrix } from "../src/preset-audit.js";
import type {
  PresetCase, PresetMatrixCounts, PresetMatrixFinding, PresetMatrixFindingKind, PresetMatrixInput,
  PresetMatrixReport, PresetMatrixSubjects, RecordLineCase, VisibilityCase,
} from "../src/preset-audit.js";
import { decodeFileRepositoryRecord } from "../src/repository.js";
import type { Amount, Evidence, ProjectConfiguration, TeamVestingPolicy, WalletAssociation } from "../src/types.js";
import { quickPreset, validateProjectConfig, walletVisibility } from "../src/validate.js";
import { fixture } from "./fixtures/project.synthetic.js";

const realSubjects: PresetMatrixSubjects = { quickPreset, validateProjectConfig, walletVisibility, decodeFileRepositoryRecord };
const time = "2026-01-01T00:00:00.000Z";
const MARKUP = "markup, script content and active URI schemes are not allowed";

/** One journal line in the stored wire format; `valueId` differs from `id` only to break it. */
function recordLine(id: string, version = 1, valueId = id): string {
  return JSON.stringify({
    id, version, revisionId: JSON.stringify([id, version]), recordedAt: time, value: ["object", [["id", valueId]]],
  });
}

const goodLine = recordLine("synthetic-a");
const base = { chain: "synthetic-localnet", address: "synthetic-wallet" };
const preset: PresetCase = { label: "preset", identity: fixture.identity, fixedSupply: fixture.fixedSupply };

/** One case on every axis; the package passes it. */
const conforming: PresetMatrixInput = {
  presets: [preset],
  wallets: [{ label: "wallet", association: { ...base, visibility: "public" } }],
  wellFormedLines: [{ label: "line", line: goodLine }],
  malformedLines: [{ label: "bad-line", line: goodLine + "," }],
};
const emptyMatrix: PresetMatrixInput = { presets: [], wallets: [], wellFormedLines: [], malformedLines: [] };

interface Run {
  readonly input?: Partial<PresetMatrixInput>;
  readonly subjects?: Partial<PresetMatrixSubjects>;
}

/** Audits the conforming matrix with the given axes and functions replaced. */
function audit(run: Run = {}): PresetMatrixReport {
  return auditProjectPresetMatrix({ ...conforming, ...run.input }, { ...realSubjects, ...run.subjects });
}

const brief = (report: PresetMatrixReport) => report.findings.map(finding => finding.kind + ":" + finding.label);
const details = (report: PresetMatrixReport) => report.findings.map(finding => finding.kind + ": " + finding.detail);

/** A walletVisibility case holding any value, typed or not. */
const association = (label: string, value: unknown): VisibilityCase => ({ label, association: value as WalletAssociation });

/** Decodes `goodLine` to `decoded` and refuses everything else, prefixes included. */
function decodesTo(decoded: unknown): PresetMatrixSubjects["decodeFileRepositoryRecord"] {
  return line => {
    if (line !== goodLine) throw new Error("synthetic refusal");
    return decoded;
  };
}

/** The real quickPreset with its result edited afterwards. */
function edited(change: (config: ProjectConfiguration) => unknown): typeof quickPreset {
  return input => change(quickPreset(input)) as ProjectConfiguration;
}

const pilotPolicy: TeamVestingPolicy = {
  status: "preferred", inventorySource: "fixedSupply",
  pilots: [{ maxAllocationBps: 500, cliffMonths: 3, linearMonths: 12 }],
};
const withPilotPolicy: typeof validateProjectConfig = input => validateProjectConfig(input, pilotPolicy);
const acceptsAnything: typeof validateProjectConfig = () => [];

/** Faulty on purpose: a plain read also trusts inherited and accessor fields. */
const trustingVisibility: typeof walletVisibility = item => item.visibility === "public" ? "public" : "private";

const inheritedPublic = Object.assign(Object.create({ visibility: "public" }) as object, base);
const shadowedPublic = Object.assign(Object.create({ visibility: "public" }) as object, base, { visibility: undefined });
const throwingVisibility = association("wallet", { ...base, get visibility(): string { throw new Error("synthetic getter fault"); } });

interface KindCase {
  readonly violates: Run;
  readonly finding: Omit<PresetMatrixFinding, "kind">;
  /** The nearest run that keeps the rule. */
  readonly conforms: Run;
}

// Record makes the compiler demand a row for every kind.
const kindCases: Record<PresetMatrixFindingKind, KindCase> = {
  "preset-threw": {
    violates: { subjects: { quickPreset: () => { throw new Error("synthetic preset fault"); } } },
    finding: { label: "preset", detail: "synthetic preset fault" },
    conforms: { subjects: { quickPreset: input => quickPreset(input) } },
  },
  "preset-invalid": {
    violates: { input: { presets: [{ ...preset, fixedSupply: { ...fixture.fixedSupply, units: 0n } }] } },
    finding: { label: "preset", detail: "supply.fixedSupply.units: fixed supply must be a positive bigint in base units" },
    conforms: { input: { presets: [{ ...preset, fixedSupply: { ...fixture.fixedSupply, units: 1n } }] } },
  },
  "preset-input-altered": {
    violates: { subjects: { quickPreset: edited(config => ({ ...config, identity: { ...config.identity, symbol: "TEST2" } })) } },
    finding: { label: "preset", detail: "identity differs from the input" },
    // Equal by value, though no object is shared with the input.
    conforms: { subjects: { quickPreset: edited(config => structuredClone(config)) } },
  },
  "preset-reserves-share": {
    violates: {
      subjects: {
        validateProjectConfig: withPilotPolicy,
        quickPreset: edited(config => ({
          ...config, supply: { ...config.supply, team: { kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 12 } },
        })),
      },
    },
    finding: { label: "preset", detail: "team allocation 500 bps" },
    conforms: { subjects: { validateProjectConfig: withPilotPolicy } },
  },
  "preset-asserts-evidence": {
    violates: { subjects: { quickPreset: edited(config => withSlot(config, "path.poolId", { status: "unavailable", reason: "synthetic outage" })) } },
    finding: { label: "preset", detail: "path.poolId is unavailable, expected unknown" },
    conforms: { subjects: { quickPreset: edited(config => withSlot(config, "path.poolId", { status: "unknown" })) } },
  },
  "visibility-threw": {
    violates: { input: { wallets: [throwingVisibility] }, subjects: { walletVisibility: trustingVisibility } },
    finding: { label: "wallet", detail: "synthetic getter fault" },
    // The package function never runs the getter.
    conforms: { input: { wallets: [throwingVisibility] } },
  },
  "visibility-unexpected": {
    violates: { subjects: { walletVisibility: () => "Public" as "public" } },
    finding: { label: "wallet", detail: "returned a value other than public or private" },
    conforms: { subjects: { walletVisibility: () => "public" } },
  },
  "visibility-widened": {
    violates: { input: { wallets: [association("wallet", inheritedPublic)] }, subjects: { walletVisibility: trustingVisibility } },
    finding: { label: "wallet", detail: "public without an own explicit public field" },
    conforms: { input: { wallets: [association("wallet", shadowedPublic)] }, subjects: { walletVisibility: trustingVisibility } },
  },
  "visibility-narrowed": {
    violates: { subjects: { walletVisibility: () => "private" } },
    finding: { label: "wallet", detail: "explicit public field shown as private" },
    conforms: { input: { wallets: [association("wallet", base)] }, subjects: { walletVisibility: () => "private" } },
  },
  "record-rejected": {
    violates: { input: { wellFormedLines: [{ label: "line", line: recordLine("synthetic-a", 1, "synthetic-b") }] } },
    finding: { label: "line", detail: "Invalid revision envelope" },
    conforms: { input: { wellFormedLines: [{ label: "line", line: recordLine("synthetic-b", 1, "synthetic-b") }] } },
  },
  "record-misdecoded": {
    violates: { subjects: { decodeFileRepositoryRecord: decodesTo({ ...decodeFileRepositoryRecord(goodLine), version: "1" }) } },
    finding: { label: "line", detail: "decoded without a consistent id, version and value" },
    conforms: { subjects: { decodeFileRepositoryRecord: decodesTo(decodeFileRepositoryRecord(goodLine)) } },
  },
  "truncation-accepted": {
    // Cutting a trailing newline leaves the whole record; a leading one is inert.
    violates: { input: { wellFormedLines: [{ label: "line", line: goodLine + "\n" }] } },
    finding: { label: "line", detail: `prefix of ${goodLine.length} of ${goodLine.length + 1} characters decoded` },
    conforms: { input: { wellFormedLines: [{ label: "line", line: "\n" + goodLine }] } },
  },
  "malformed-accepted": {
    violates: { input: { malformedLines: [{ label: "bad-line", line: goodLine }] } },
    finding: { label: "bad-line", detail: "malformed line decoded" },
    conforms: { input: { malformedLines: [{ label: "bad-line", line: goodLine.slice(1) }] } },
  },
  "malformed-unchecked": {
    violates: { input: { malformedLines: [{ label: "bad-line" } as RecordLineCase] } },
    finding: { label: "bad-line", detail: "line is not a string (undefined)" },
    conforms: { input: { malformedLines: [{ label: "bad-line", line: "undefined" }] } },
  },
};

test("each finding kind fires for its violating run but not for its conforming twin", () => {
  assert.equal(audit().verdict, "pass");
  for (const [kind, row] of Object.entries(kindCases)) {
    const violating = audit(row.violates);
    assert.deepEqual(violating.findings, [{ kind, ...row.finding }], kind);
    assert.equal(violating.verdict, "fail", kind);
    const clean = audit(row.conforms);
    assert.deepEqual(clean.findings, [], kind);
    assert.equal(clean.verdict, "pass", kind);
  }
});

test("an empty matrix has zero counts and no findings and calls no audited function", () => {
  const never = (): never => { throw new Error("an empty axis has nothing to audit"); };
  const report = auditProjectPresetMatrix(emptyMatrix, {
    quickPreset: never, validateProjectConfig: never, walletVisibility: never, decodeFileRepositoryRecord: never,
  });
  assert.deepEqual(report, {
    verdict: "incomplete",
    counts: {
      presets: 0, validPresets: 0, wallets: 0, publicWallets: 0, privateWallets: 0, wellFormedLines: 0,
      acceptedLines: 0, truncations: 0, rejectedTruncations: 0, malformedLines: 0, rejectedMalformed: 0,
    },
    findings: [],
  });
});

// A matrix that hits every kind. Labels are unsorted on purpose, so sorting shows.
const misdecoded = recordLine("synthetic-misdecoded");
const named = (label: string, name: string, units = 5n): PresetCase =>
  ({ label, identity: { ...fixture.identity, name }, fixedSupply: { ...fixture.fixedSupply, units } });
const crowded: PresetMatrixInput = {
  presets: [named("z-empty-supply", "Plain", 0n), named("m-clean", "Plain"), named("y-edited", "Edited"), named("a-throws", "Throws")],
  wallets: [
    association("z-odd", { ...base, address: "odd" }), association("k-public", { ...base, visibility: "public" }),
    association("y-inherited", inheritedPublic), association("b-null", null),
    association("a-hidden", { ...base, address: "hidden", visibility: "public" }), association("c-private", base),
  ],
  wellFormedLines: [
    { label: "z-trailing-letter", line: goodLine + "x" }, { label: "m-clean", line: recordLine("synthetic-b", 7) },
    { label: "a-misdecoded", line: misdecoded }, { label: "b-trailing-space", line: goodLine + " " },
  ],
  malformedLines: [
    { label: "z-valid", line: goodLine }, { label: "m-half", line: goodLine.slice(0, 40) },
    { label: "k-no-line" } as RecordLineCase, { label: "a-valid", line: recordLine("synthetic-c") },
  ],
};
const crowdedSubjects: PresetMatrixSubjects = {
  validateProjectConfig,
  quickPreset: input => {
    if (input.identity.name === "Throws") throw new Error("synthetic preset fault");
    const config = quickPreset(input);
    if (input.identity.name !== "Edited") return config;
    return { ...config, identity: { ...config.identity, name: "Other" }, creatorBuy: true, warnings: { status: "unavailable", reason: "synthetic" } };
  },
  walletVisibility: item => {
    const shown = trustingVisibility(item);
    return item.address === "odd" ? "hidden" as "private" : item.address === "hidden" ? "private" : shown;
  },
  decodeFileRepositoryRecord: line => {
    const record = decodeFileRepositoryRecord(line);
    return line === misdecoded ? { ...record, id: "synthetic-other" } : record;
  },
};

test("a matrix that hits every kind reports findings in input order with exact counts", () => {
  const report = auditProjectPresetMatrix(crowded, crowdedSubjects);
  assert.deepEqual(brief(report), [
    "preset-invalid:z-empty-supply",
    "preset-input-altered:y-edited", "preset-reserves-share:y-edited", "preset-asserts-evidence:y-edited",
    "preset-threw:a-throws",
    "visibility-unexpected:z-odd", "visibility-widened:y-inherited", "visibility-threw:b-null", "visibility-narrowed:a-hidden",
    // A line's own finding comes first, then its prefixes, then the next line.
    "record-rejected:z-trailing-letter", "truncation-accepted:z-trailing-letter",
    "record-misdecoded:a-misdecoded", "truncation-accepted:b-trailing-space",
    "malformed-accepted:z-valid", "malformed-unchecked:k-no-line", "malformed-accepted:a-valid",
  ]);
  assert.deepEqual([...new Set(report.findings.map(finding => finding.kind))].sort(), Object.keys(kindCases).sort());
  const prefixes = crowded.wellFormedLines.reduce((sum, item) => sum + item.line.length, 0);
  assert.deepEqual(report.counts, {
    presets: 4, validPresets: 1,
    // The odd and the throwing result are neither public nor private.
    wallets: 6, publicWallets: 2, privateWallets: 2,
    wellFormedLines: 4, acceptedLines: 2, truncations: prefixes, rejectedTruncations: prefixes - 2,
    malformedLines: 4, rejectedMalformed: 1,
  });
  assert.equal(report.verdict, "fail");
});

/** Checks each count against the findings; `copies` is how often each preset label occurs. */
function assertCountsMatchFindings(report: PresetMatrixReport, copies: number): void {
  const { counts, findings } = report;
  const total = (...kinds: PresetMatrixFindingKind[]) => findings.filter(finding => kinds.includes(finding.kind)).length;
  // One preset may hold several findings, so count its label once.
  const faulty = new Set(findings.filter(finding => finding.kind.startsWith("preset-")).map(finding => finding.label));
  assert.equal(counts.presets - counts.validPresets, faulty.size * copies);
  assert.equal(counts.wallets - counts.publicWallets - counts.privateWallets, total("visibility-threw", "visibility-unexpected"));
  assert.equal(counts.wellFormedLines - counts.acceptedLines, total("record-rejected", "record-misdecoded"));
  assert.equal(counts.truncations - counts.rejectedTruncations, total("truncation-accepted"));
  assert.equal(counts.malformedLines - counts.rejectedMalformed, total("malformed-accepted", "malformed-unchecked"));
}

test("a report is the sum of its cases in any order, repeated labels included", () => {
  const axes = ["presets", "wallets", "wellFormedLines", "malformedLines"] as const;
  const arrange = (change: (cases: readonly unknown[]) => unknown[]) =>
    Object.fromEntries(axes.map(axis => [axis, change(crowded[axis])])) as unknown as PresetMatrixInput;
  const arrangements: readonly (readonly [string, PresetMatrixInput, number])[] = [
    ["as given", crowded, 1],
    ["reversed", arrange(cases => [...cases].reverse()), 1],
    // Labels are not ids, so a repeated case is reported again.
    ["repeated", arrange(cases => [...cases, ...cases]), 2],
  ];
  for (const [name, input, copies] of arrangements) {
    const whole = auditProjectPresetMatrix(input, crowdedSubjects);
    const singles = axes.flatMap(axis => input[axis].map(item => auditProjectPresetMatrix({ ...emptyMatrix, [axis]: [item] }, crowdedSubjects)));
    assert.equal(singles.length, 18 * copies, name);
    assert.equal(whole.findings.length, 16 * copies, name);
    assert.deepEqual(whole.findings, singles.flatMap(single => single.findings), name);
    for (const key of Object.keys(whole.counts) as (keyof PresetMatrixCounts)[]) {
      assert.equal(whole.counts[key], singles.reduce((sum, single) => sum + single.counts[key], 0), name + " " + key);
    }
    assertCountsMatchFindings(whole, copies);
  }
});

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  }
  return value;
}

test("a deeply frozen matrix gives the same report, and editing one report leaves the next alone", () => {
  const before = structuredClone(crowded.presets);
  const expected = auditProjectPresetMatrix(crowded, crowdedSubjects);
  // Rebuilt cases, so that freezing never reaches a fixture shared with other tests.
  const frozen = deepFreeze({
    presets: structuredClone(crowded.presets),
    wallets: crowded.wallets.map(item => association(item.label, item.association === null ? null
      : Object.assign(Object.create(Object.getPrototypeOf(item.association) as object | null) as object, item.association))),
    wellFormedLines: structuredClone(crowded.wellFormedLines),
    malformedLines: structuredClone(crowded.malformedLines),
  });
  // Module code is strict, so any write to a frozen case would throw here.
  const report = auditProjectPresetMatrix(frozen, Object.freeze({ ...crowdedSubjects }));
  assert.deepEqual(report, expected);
  assert.deepEqual(crowded.presets, before);
  (report.findings as PresetMatrixFinding[]).length = 0;
  (report.counts as { presets: number }).presets = 99;
  assert.deepEqual(auditProjectPresetMatrix(frozen, crowdedSubjects), expected);
});

test("a change to any one identity or supply field is caught, down to one base unit", () => {
  const large = 2n ** 53n;
  const token = { kind: "projectToken", projectId: "synthetic-id", chain: "synthetic-localnet", decimals: 6 } as const;
  const chain = { kind: "chainAsset", assetId: "synthetic-id", chain: "synthetic-localnet", decimals: 6 } as const;
  const rows: readonly (readonly [string, Amount["asset"], Partial<ProjectConfiguration["identity"]>, Partial<Amount>])[] = [
    ["identity", token, { name: "Synthetic project" }, {}],
    ["identity", token, { symbol: "test" }, {}],
    ["identity", token, { description: "" }, {}],
    // Equal once rounded to a Number, so only an exact comparison sees it.
    ["fixed supply", token, {}, { units: large + 1n }],
    ["fixed supply", token, {}, { asset: { ...token, projectId: "synthetic-other" } }],
    ["fixed supply", token, {}, { asset: { ...token, chain: "synthetic-devnet" } }],
    ["fixed supply", token, {}, { asset: { ...token, decimals: 7 } }],
    ["fixed supply", token, {}, { asset: chain }],
    ["fixed supply", chain, {}, { asset: token }],
    ["fixed supply", chain, {}, { asset: { ...chain, assetId: "synthetic-other" } }],
    ["fixed supply", chain, {}, { asset: { ...chain, chain: "synthetic-devnet" } }],
    ["fixed supply", chain, {}, { asset: { ...chain, decimals: 5 } }],
  ];
  assert.equal(Number(large + 1n), Number(large));
  for (const [i, [part, asset, identity, supply]] of rows.entries()) {
    const report = audit({
      input: { presets: [{ label: "row-" + i, identity: fixture.identity, fixedSupply: { asset, units: large } }] },
      subjects: {
        quickPreset: edited(config => ({
          ...config, identity: { ...config.identity, ...identity },
          supply: { ...config.supply, fixedSupply: { ...config.supply.fixedSupply, ...supply } },
        })),
      },
    });
    assert.deepEqual(report.findings, [{ kind: "preset-input-altered", label: "row-" + i, detail: part + " differs from the input" }]);
    assert.equal(report.counts.validPresets, 0);
  }
});

test("both halves of the team rule count: a schedule at zero and a share without a schedule", () => {
  for (const [team, detail] of [
    [{ kind: "linear", allocationBps: 0, cliffMonths: 3, linearMonths: 12 }, "team allocation 0 bps"],
    [{ kind: "none", allocationBps: 1 }, "team allocation 1 bps"],
  ] as const) {
    const teamed = edited(config => ({ ...config, supply: { ...config.supply, team } }));
    // The real validator refuses both, so a lax one stands in.
    assert.deepEqual(brief(audit({ subjects: { quickPreset: teamed } })), ["preset-invalid:preset"]);
    assert.deepEqual(details(audit({ subjects: { quickPreset: teamed, validateProjectConfig: acceptsAnything } })), ["preset-reserves-share: " + detail]);
  }
});

/** Replaces one evidence slot, named as the audit names it: "warnings" or "section.field". */
function withSlot(config: ProjectConfiguration, path: string, slot: Evidence<unknown>): ProjectConfiguration {
  const [section, field] = path.split(".");
  const fields = config as unknown as Record<string, Record<string, unknown>>;
  return { ...fields, [section]: field === undefined ? slot : { ...fields[section], [field]: slot } } as unknown as ProjectConfiguration;
}

/** A structurally valid observed value per slot, in the order the audit reads them. */
const slotValues: readonly (readonly [string, unknown])[] = [
  ["warnings", ["Synthetic notice"]],
  ["authority.observedMintAuthority", "synthetic-authority"],
  ["authority.observedFreezeAuthority", "synthetic-authority"],
  ["fees.sheetReference", "synthetic-sheet"],
  ["fees.description", "Synthetic fee note"],
  ["path.quoteReference", "synthetic-quote"],
  ["path.poolId", { chain: "synthetic-localnet", address: "synthetic-pool" }],
  ["path.lpControl", { kind: "burned", reference: "synthetic-burn" }],
  ["path.curveStateReference", "synthetic-curve"],
  ["path.migrationTime", time],
];

test("each evidence slot is checked on its own, and all of them in a fixed order", () => {
  const observed = (value: unknown): Evidence<unknown> => ({ status: "observed", value, evidence: fixture.evidence });
  for (const [path, value] of slotValues) {
    for (const slot of [observed(value), { status: "unavailable", reason: "synthetic outage" }] as const) {
      const report = audit({ subjects: { quickPreset: edited(config => withSlot(config, path, slot)) } });
      assert.deepEqual(details(report), [`preset-asserts-evidence: ${path} is ${slot.status}, expected unknown`]);
    }
  }
  const all = (slots: typeof slotValues, start: (config: ProjectConfiguration) => ProjectConfiguration) =>
    audit({ subjects: { quickPreset: edited(config => slots.reduce((next, [path, value]) => withSlot(next, path, observed(value)), start(config))) } });
  const expected = slotValues.map(([path]) => `preset-asserts-evidence: ${path} is observed, expected unknown`);
  const curve = all(slotValues, config => config);
  assert.deepEqual(details(curve), expected);
  assert.equal(curve.counts.validPresets, 0, "many findings still make one invalid preset");

  // A direct pool has no curve slots: eight are read, and unknown ones conform.
  const directPool = (config: ProjectConfiguration): ProjectConfiguration => ({
    ...config,
    path: { kind: "directPool", quoteReference: { status: "unknown" }, poolId: { status: "unknown" }, lpControl: { status: "unknown" } },
  });
  assert.equal(audit({ subjects: { quickPreset: edited(directPool) } }).verdict, "pass");
  assert.deepEqual(details(all(slotValues.slice(0, 8), directPool)), expected.slice(0, 8));
});

test("an invalid preset lists only its issues, and a late throw replaces earlier findings", () => {
  const bold = edited(config => ({ ...config, identity: { ...config.identity, name: "<b>" }, content: "text", creatorBuy: true }));
  assert.deepEqual(details(audit({ subjects: { quickPreset: bold } })), [
    `preset-invalid: identity.name: ${MARKUP}; content: expected a dense plain text array without additional properties`,
  ]);
  assert.deepEqual(details(audit({ subjects: { quickPreset: edited(() => null) } })), ["preset-invalid: (root): expected a plain object"]);

  const lateFault = edited(config => ({
    identity: { ...config.identity, name: "Other" }, supply: config.supply, creatorBuy: true,
    get warnings(): never { throw new Error("synthetic late fault"); },
  }));
  const report = audit({ subjects: { quickPreset: lateFault, validateProjectConfig: acceptsAnything } });
  assert.deepEqual(details(report), ["preset-threw: synthetic late fault"]);
  assert.equal(report.counts.validPresets, 0);
});

test("visibility is judged by the own data field as it was before the audited function ran", () => {
  const hiddenField = Object.defineProperty({ ...base }, "visibility", { value: "public", enumerable: false });
  const bare = Object.assign(Object.create(null) as object, base, { visibility: "public" });
  const quiet = audit({ input: { wallets: [association("non-enumerable", hiddenField), association("no-prototype", bare)] } });
  assert.deepEqual(quiet.findings, []);
  assert.equal(quiet.counts.publicWallets, 2);

  // The package shows these wrong types as private, which is allowed.
  const primitives = audit({ input: { wallets: ["public", 7, true, 1n].map(value => association(typeof value, value)) } });
  assert.deepEqual(primitives.findings, []);
  assert.deepEqual([primitives.counts.publicWallets, primitives.counts.privateWallets], [0, 4]);
  // A function is not an association, even with a public field of its own.
  const callable = { wallets: [association("callable", Object.assign(() => undefined, { visibility: "public" }))] };
  assert.deepEqual(brief(audit({ input: callable })), []);
  assert.deepEqual(brief(audit({ input: callable, subjects: { walletVisibility: trustingVisibility } })), ["visibility-widened:callable"]);

  const coverUp: typeof walletVisibility = item => {
    (item as { visibility?: string }).visibility = "public";
    return "public";
  };
  const rewritten = audit({ input: { wallets: [association("rewritten", { ...base })] }, subjects: { walletVisibility: coverUp } });
  assert.deepEqual(brief(rewritten), ["visibility-widened:rewritten"]);

  const trapped = new Proxy({ ...base }, { getOwnPropertyDescriptor: () => { throw new Error("synthetic trap"); } });
  const threw = audit({ input: { wallets: [association("trapped", trapped)] } });
  assert.deepEqual(details(threw), ["visibility-threw: synthetic trap"]);
  assert.deepEqual([threw.counts.wallets, threw.counts.publicWallets, threw.counts.privateWallets], [1, 0, 0]);
});

test("a decoded record is accepted only when each envelope field is well typed", () => {
  const record = decodeFileRepositoryRecord(goodLine) as unknown as Record<string, unknown>;
  const decode = (decoded: unknown) => audit({ subjects: { decodeFileRepositoryRecord: decodesTo(decoded) } });
  for (const decoded of [record, { ...record, version: Number.MAX_SAFE_INTEGER }, Object.freeze({ ...record })]) {
    const report = decode(decoded);
    assert.deepEqual(report.findings, []);
    assert.equal(report.counts.acceptedLines, 1);
  }
  const withValue = (id: unknown) => ({ ...record, id, value: { id } });
  const broken: readonly (readonly [string, unknown])[] = [
    ["undefined", undefined], ["null", null], ["text", goodLine], ["empty object", {}],
    ["empty id", withValue("")], ["numeric id", withValue(1)], ["missing id", withValue(undefined)],
    ["other value id", { ...record, value: { id: "synthetic-b" } }], ["value without id", { ...record, value: {} }],
    ["null value", { ...record, value: null }], ["text value", { ...record, value: "synthetic-a" }],
    ["callable value", { ...record, value: Object.assign(() => undefined, { id: "synthetic-a" }) }],
    ["text version", { ...record, version: "1" }], ["bigint version", { ...record, version: 1n }],
    ["zero version", { ...record, version: 0 }], ["negative version", { ...record, version: -1 }],
    ["fractional version", { ...record, version: 1.5 }], ["NaN version", { ...record, version: NaN }],
    ["unsafe version", { ...record, version: 2 ** 53 }],
    ["missing revision id", { ...record, revisionId: undefined }], ["numeric time", { ...record, recordedAt: 0 }],
  ];
  for (const [name, decoded] of broken) {
    const report = decode(decoded);
    assert.deepEqual(brief(report), ["record-misdecoded:line"], name);
    assert.equal(report.counts.acceptedLines, 0, name);
    assert.equal(report.counts.rejectedTruncations, goodLine.length, name);
  }
});

test("the prefix sweep decodes the line, then every proper prefix once by UTF-16 length", () => {
  const seen: string[] = [];
  const recorder = (line: string): never => { seen.push(line); throw new Error("synthetic refusal"); };
  const swept = audit({
    input: { wellFormedLines: [{ label: "short", line: "abc" }, { label: "empty", line: "" }], malformedLines: [{ label: "whole", line: "xyz" }] },
    subjects: { decodeFileRepositoryRecord: recorder },
  });
  // An empty line has no proper prefix; a malformed line is only tried whole.
  assert.deepEqual(seen, ["abc", "", "a", "ab", "", "xyz"]);
  assert.deepEqual(brief(swept), ["record-rejected:short", "record-rejected:empty"]);
  assert.deepEqual([swept.counts.truncations, swept.counts.rejectedTruncations], [3, 3]);

  const wide = recordLine("синт-🚀");
  assert.notEqual(wide.length, [...wide].length);
  assert.notEqual(wide.length, Buffer.byteLength(wide));
  const report = audit({ input: { wellFormedLines: [{ label: "wide", line: wide }] } });
  assert.deepEqual(report.findings, []);
  assert.deepEqual([report.counts.acceptedLines, report.counts.truncations, report.counts.rejectedTruncations], [1, wide.length, wide.length]);

  const firstAndLast = audit({
    subjects: {
      decodeFileRepositoryRecord: line => {
        if (line === "" || line === goodLine.slice(0, -1)) return null;
        return decodeFileRepositoryRecord(line);
      },
    },
  });
  assert.deepEqual(details(firstAndLast), [0, goodLine.length - 1].map(length =>
    `truncation-accepted: prefix of ${length} of ${goodLine.length} characters decoded`));
});

test("a thrown value that is not an Error is named by its type on every axis", () => {
  for (const [thrown, type] of [["text", "string"], [null, "object"], [undefined, "undefined"], [1n, "bigint"], [{ message: "x" }, "object"]] as const) {
    const fault = (): never => { throw thrown; };
    const report = audit({ subjects: { quickPreset: fault, walletVisibility: fault, decodeFileRepositoryRecord: fault } });
    assert.deepEqual(details(report), ["preset-threw", "visibility-threw", "record-rejected"].map(kind =>
      `${kind}: non-Error thrown (${type})`));
    // A bare throw is still a refusal, so prefixes and malformed lines conform.
    assert.deepEqual([report.counts.rejectedTruncations, report.counts.rejectedMalformed], [goodLine.length, 1]);
  }
});

test("cases with missing fields or wrong types become findings and never count as valid", () => {
  const typed = <T>(cases: readonly unknown[]) => cases as readonly T[];
  const presets = audit({ input: { presets: typed<PresetCase>([
    { label: "no-identity", fixedSupply: fixture.fixedSupply },
    { label: "no-supply", identity: fixture.identity },
    { label: "number-units", identity: fixture.identity, fixedSupply: { ...fixture.fixedSupply, units: 1 } },
    { label: "no-asset", identity: fixture.identity, fixedSupply: { units: 1n } },
  ]) } });
  assert.deepEqual(presets.findings.map(finding => [finding.kind, finding.label, finding.detail]), [
    ["preset-invalid", "no-identity", "identity: expected a plain object"],
    ["preset-invalid", "no-supply", "supply.fixedSupply: expected a plain object"],
    ["preset-invalid", "number-units", "supply.fixedSupply.units: fixed supply must be a positive bigint in base units"],
    ["preset-invalid", "no-asset", "supply.fixedSupply.asset: required field; supply.fixedSupply.asset: expected an identified asset"],
  ]);
  assert.deepEqual([presets.counts.presets, presets.counts.validPresets], [4, 0]);

  const wallets = audit({ input: { wallets: typed<VisibilityCase>([{ label: "no-association" }]) } });
  assert.deepEqual(brief(wallets), ["visibility-threw:no-association"]);

  // The codec's own refusals surface unchanged; repeated ids are among them.
  const refusals: readonly (readonly [string, string])[] = [
    [goodLine.replace('"id":"synthetic-a",', ""), "Invalid revision envelope fields"],
    [goodLine.slice(0, -1) + ',"id":"synthetic-a"}', "Duplicate revision envelope field"],
    [goodLine.replace('[["id","synthetic-a"]]', '[["id","synthetic-a"],["id","synthetic-a"]]'), "Invalid encoded object entry"],
    [goodLine.replace('"version":1,', '"version":"1",'), "Invalid version token"],
    ["7", "Invalid revision envelope"],
  ];
  const cases: readonly RecordLineCase[] = refusals.map(([line], i) => ({ label: "case-" + i, line }));
  const asGood = audit({ input: { wellFormedLines: cases } });
  assert.deepEqual(details(asGood), refusals.map(([, message]) => "record-rejected: " + message));
  assert.equal(asGood.counts.acceptedLines, 0);
  const asBad = audit({ input: { malformedLines: cases } });
  assert.deepEqual(asBad.findings, []);
  assert.equal(asBad.counts.rejectedMalformed, refusals.length);
});

test("a missing axis or a case that is not an object throws instead of giving a report", () => {
  for (const axis of ["presets", "wallets", "wellFormedLines", "malformedLines"] as const) {
    const { [axis]: _dropped, ...missing } = conforming;
    assert.throws(() => auditProjectPresetMatrix(missing as PresetMatrixInput), TypeError, "missing " + axis);
    for (const item of [null, undefined]) {
      assert.throws(() => audit({ input: { [axis]: [item] } }), TypeError, axis + " " + String(item));
    }
  }
  assert.throws(() => auditProjectPresetMatrix(null as unknown as PresetMatrixInput), TypeError);
  // Without a line there is no prefix sweep to run.
  assert.throws(() => audit({ input: { wellFormedLines: [{ label: "no-line" } as RecordLineCase] } }), TypeError);
});

test("a malformed case without a line is a finding, never a rejected line", () => {
  // The codec throws on undefined, which must not pass for a real refusal.
  const report = audit({ input: { malformedLines: [{ label: "no-line" } as RecordLineCase] } });
  assert.deepEqual(brief(report), ["malformed-unchecked:no-line"]);
  assert.deepEqual([report.verdict, report.counts.malformedLines, report.counts.rejectedMalformed], ["fail", 1, 0]);
});
