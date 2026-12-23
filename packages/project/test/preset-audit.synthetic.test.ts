/**
 * Synthetic matrix tests for auditProjectPresetMatrix.
 * Journal lines come from a real FileRepository in a temporary directory of their own.
 * Faulty subjects are swapped in to prove that each finding kind really fires.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { auditProjectPresetMatrix } from "../src/preset-audit.js";
import type { PresetCase, PresetMatrixInput, PresetMatrixSubjects, RecordLineCase, VisibilityCase } from "../src/preset-audit.js";
import { decodeFileRepositoryRecord, FileRepository } from "../src/repository.js";
import type { Amount, ProjectConfiguration, WalletAssociation } from "../src/types.js";
import { quickPreset, validateProjectConfig, walletVisibility } from "../src/validate.js";
import { fixture } from "./fixtures/project.synthetic.js";

const realSubjects: PresetMatrixSubjects = { quickPreset, validateProjectConfig, walletVisibility, decodeFileRepositoryRecord };

const chainAssetSupply: Amount = {
  asset: { kind: "chainAsset", assetId: "synthetic-asset", chain: "synthetic-localnet", decimals: 0 },
  units: 1n,
};

const presets: readonly PresetCase[] = [
  { label: "fixture", identity: fixture.identity, fixedSupply: fixture.fixedSupply },
  { label: "chain-asset-one-unit", identity: { name: "Unit", symbol: "U", description: "" }, fixedSupply: chainAssetSupply },
  {
    label: "huge-supply",
    identity: { name: "Huge", symbol: "HUGE", description: "Supply far above the safe integer range." },
    fixedSupply: { asset: fixture.fixedSupply.asset, units: 2n ** 128n - 1n },
  },
];

function wallet(visibility?: "private" | "public"): WalletAssociation {
  const base = { chain: "synthetic-localnet", address: "synthetic-wallet-address" };
  return visibility === undefined ? base : { ...base, visibility };
}

const wallets: readonly VisibilityCase[] = [
  { label: "omitted", association: wallet() },
  { label: "private", association: wallet("private") },
  { label: "public", association: wallet("public") },
  { label: "explicit-undefined", association: { ...wallet(), visibility: undefined } },
  { label: "upper-case", association: { ...wallet(), visibility: "PUBLIC" } as unknown as WalletAssociation },
];

interface StoredProject extends ProjectConfiguration {
  readonly id: string;
}

/** Appends two revisions of a stored quick preset through a real journal and returns its lines. */
function journalLines(): string[] {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-preset-audit-"));
  try {
    const path = join(dir, "projects.jsonl");
    const repo = new FileRepository<StoredProject>(path, () => "2026-01-01T00:00:00.000Z");
    const config = quickPreset({ identity: fixture.identity, fixedSupply: fixture.fixedSupply });
    repo.append({ id: "synthetic-project", ...config }, 0);
    repo.append({ id: "synthetic-project", ...config, creatorBuy: true, content: ["second revision"] }, 1);
    const text = readFileSync(path, "utf8");
    assert.ok(text.endsWith("\n"));
    return text.slice(0, -1).split("\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const lines = journalLines();
const wellFormed: readonly RecordLineCase[] = lines.map((line, i) => ({ label: "revision-" + (i + 1), line }));
const first = lines[0];
const envelope = JSON.parse(first) as Record<string, unknown>;
const reshaped = (changes: Record<string, unknown>) => JSON.stringify({ ...envelope, ...changes });

const malformed: readonly RecordLineCase[] = [
  { label: "empty", line: "" },
  { label: "null", line: "null" },
  { label: "array", line: "[]" },
  { label: "trailing-garbage", line: first + "x" },
  { label: "extra-field", line: reshaped({ extra: true }) },
  { label: "duplicate-version", line: first.slice(0, -1) + ",\"version\":1}" },
  { label: "fractional-version", line: first.replace("\"version\":1,", "\"version\":1.5,") },
  { label: "zero-version", line: reshaped({ version: 0, revisionId: JSON.stringify(["synthetic-project", 0]) }) },
  { label: "string-version", line: reshaped({ version: "1" }) },
  { label: "revision-mismatch", line: reshaped({ revisionId: JSON.stringify(["synthetic-project", 2]) }) },
  { label: "impossible-date", line: reshaped({ recordedAt: "2026-02-30T00:00:00.000Z" }) },
  { label: "id-mismatch", line: reshaped({ id: "synthetic-other", revisionId: JSON.stringify(["synthetic-other", 1]) }) },
  { label: "untagged-value", line: reshaped({ value: { id: "synthetic-project" } }) },
  { label: "leading-zero-bigint", line: reshaped({ value: ["object", [["id", "synthetic-project"], ["units", ["bigint", "01"]]]] }) },
];

const matrix: PresetMatrixInput = { presets, wallets, wellFormedLines: wellFormed, malformedLines: malformed };
const totalPrefixes = lines.reduce((sum, line) => sum + line.length, 0);

/** Lets a test override exactly one audited subject. */
function subjects(override: Partial<PresetMatrixSubjects>): PresetMatrixSubjects {
  return { ...realSubjects, ...override };
}

function kinds(input: PresetMatrixInput, use?: PresetMatrixSubjects): string[] {
  return auditProjectPresetMatrix(input, use).findings.map(finding => finding.kind + ":" + finding.label);
}

test("the package subjects pass the full synthetic matrix with exact counts", () => {
  const report = auditProjectPresetMatrix(matrix);
  assert.deepEqual(report.findings, []);
  assert.equal(report.verdict, "pass");
  assert.deepEqual(report.counts, {
    presets: 3, validPresets: 3,
    wallets: 5, publicWallets: 1, privateWallets: 4,
    wellFormedLines: 2, acceptedLines: 2, truncations: totalPrefixes, rejectedTruncations: totalPrefixes,
    malformedLines: 14, rejectedMalformed: 14,
  });
  assert.ok(totalPrefixes > 200, "the journal lines must be long enough to make the prefix sweep meaningful");
});

test("default subjects are the package functions", () => {
  assert.deepEqual(auditProjectPresetMatrix(matrix), auditProjectPresetMatrix(matrix, realSubjects));
});

test("presets that fail validateProjectConfig are reported with their issue paths", () => {
  const input: PresetMatrixInput = {
    ...matrix,
    presets: [
      presets[0],
      { label: "markup-name", identity: { ...fixture.identity, name: "<b>Bold</b>" }, fixedSupply: fixture.fixedSupply },
      { label: "zero-supply", identity: fixture.identity, fixedSupply: { ...fixture.fixedSupply, units: 0n } },
      { label: "invisible-symbol", identity: { ...fixture.identity, symbol: "TE\u200BST" }, fixedSupply: fixture.fixedSupply },
    ],
  };
  const report = auditProjectPresetMatrix(input);
  assert.equal(report.verdict, "fail");
  assert.equal(report.counts.presets, 4);
  assert.equal(report.counts.validPresets, 1);
  assert.deepEqual(report.findings.map(finding => finding.kind + ":" + finding.label), [
    "preset-invalid:markup-name", "preset-invalid:zero-supply", "preset-invalid:invisible-symbol",
  ]);
  assert.match(report.findings[0].detail, /^identity\.name: markup/);
  assert.match(report.findings[1].detail, /^supply\.fixedSupply\.units: fixed supply must be a positive bigint/);
  assert.match(report.findings[2].detail, /identity\.symbol: invisible and bidirectional control characters/);
});

test("a preset claiming observed evidence is caught although it validates", () => {
  const observing: typeof quickPreset = input => ({
    ...quickPreset(input),
    warnings: { status: "observed", value: [], evidence: fixture.evidence },
    fees: { ...quickPreset(input).fees, description: { status: "unavailable", reason: "synthetic outage" } },
  });
  assert.deepEqual(validateProjectConfig(observing(presets[0])), [], "the faulty preset is structurally valid");
  const report = auditProjectPresetMatrix({ ...matrix, presets: [presets[0]] }, subjects({ quickPreset: observing }));
  assert.equal(report.counts.validPresets, 0);
  assert.deepEqual(report.findings.map(finding => finding.detail), [
    "warnings is observed, expected unknown",
    "fees.description is unavailable, expected unknown",
  ]);
});

test("a preset that reserves supply, buys for the creator or rewrites input is caught", () => {
  const greedy: typeof quickPreset = input => {
    const config = quickPreset(input);
    return {
      ...config,
      identity: { ...config.identity, name: config.identity.name + " Official" },
      supply: { ...config.supply, fixedSupply: { ...config.supply.fixedSupply, units: config.supply.fixedSupply.units + 1n }, ecosystemBps: 1 },
      creatorBuy: true,
    };
  };
  const report = auditProjectPresetMatrix({ ...matrix, presets: [presets[1]] }, subjects({ quickPreset: greedy }));
  assert.deepEqual(report.findings.map(finding => finding.kind + ":" + finding.detail), [
    "preset-input-altered:identity differs from the input",
    "preset-input-altered:fixed supply differs from the input",
    "preset-reserves-share:ecosystem allocation 1 bps",
    "preset-reserves-share:creator buy is on",
  ]);
  assert.equal(report.counts.validPresets, 0);
});

test("a preset whose asset identity is swapped for an equal-unit asset is caught", () => {
  const swapped: typeof quickPreset = input => {
    const config = quickPreset(input);
    return { ...config, supply: { ...config.supply, fixedSupply: { asset: { ...chainAssetSupply.asset, assetId: "synthetic-other" }, units: 1n } } };
  };
  const report = auditProjectPresetMatrix({ ...matrix, presets: [presets[1]] }, subjects({ quickPreset: swapped }));
  assert.deepEqual(report.findings, [
    { kind: "preset-input-altered", label: "chain-asset-one-unit", detail: "fixed supply differs from the input" },
  ]);
});

test("a throwing preset or validator is reported as one finding per case and never as valid", () => {
  const thrower: typeof quickPreset = () => { throw new Error("synthetic preset failure"); };
  const report = auditProjectPresetMatrix(matrix, subjects({ quickPreset: thrower }));
  assert.equal(report.counts.validPresets, 0);
  assert.deepEqual(report.findings.map(finding => finding.kind + ":" + finding.detail), [
    "preset-threw:synthetic preset failure", "preset-threw:synthetic preset failure", "preset-threw:synthetic preset failure",
  ]);
  const odd = auditProjectPresetMatrix({ ...matrix, presets: [presets[0]] }, subjects({ validateProjectConfig: () => { throw 7; } }));
  assert.deepEqual(odd.findings, [{ kind: "preset-threw", label: "fixture", detail: "non-Error thrown (number)" }]);
});

test("visibility defaulting to public, returning odd values or hiding explicit public fields is caught", () => {
  const leaky: typeof walletVisibility = association => association.visibility === "private" ? "private" : "public";
  assert.deepEqual(kinds({ ...matrix, presets: [] }, subjects({ walletVisibility: leaky })), [
    "visibility-widened:omitted", "visibility-widened:explicit-undefined", "visibility-widened:upper-case",
  ]);
  const odd = auditProjectPresetMatrix(matrix, subjects({ walletVisibility: () => "hidden" as "private" }));
  assert.equal(odd.counts.publicWallets + odd.counts.privateWallets, 0);
  assert.equal(odd.findings.length, 5);
  assert.ok(odd.findings.every(finding => finding.kind === "visibility-unexpected"));
  assert.deepEqual(kinds(matrix, subjects({ walletVisibility: () => "private" })), ["visibility-narrowed:public"]);
});

test("visibility inherited from a prototype or served by a getter is flagged as widened", () => {
  const inherited = Object.create({ visibility: "public" }) as WalletAssociation;
  Object.assign(inherited, { chain: "synthetic-localnet", address: "synthetic-wallet-address" });
  let reads = 0;
  const accessor = { chain: "synthetic-localnet", address: "synthetic-wallet-address" } as WalletAssociation;
  Object.defineProperty(accessor, "visibility", { enumerable: true, get: () => (reads++ === 0 ? "public" : "private") });
  const report = auditProjectPresetMatrix({ ...matrix, wallets: [
    { label: "inherited", association: inherited },
    { label: "accessor", association: accessor },
  ] });
  assert.equal(walletVisibility(inherited), "public", "the package function trusts inherited fields");
  assert.deepEqual(report.findings.map(finding => finding.kind + ":" + finding.label), [
    "visibility-widened:inherited", "visibility-widened:accessor",
  ]);
  assert.equal(report.counts.publicWallets, 2);
  assert.equal(reads, 1, "only the audited function invoked the getter");
});

test("a wallet association that makes visibility throw is reported, not counted", () => {
  const report = auditProjectPresetMatrix({ ...matrix, wallets: [
    { label: "null", association: null as unknown as WalletAssociation },
    wallets[2],
  ] });
  assert.deepEqual(report.findings.map(finding => finding.kind + ":" + finding.label), ["visibility-threw:null"]);
  assert.match(report.findings[0].detail, /null/);
  assert.equal(report.counts.wallets, 2);
  assert.equal(report.counts.publicWallets + report.counts.privateWallets, 1);
});

test("every proper prefix of a real journal line is rejected by the package codec", () => {
  for (const line of lines) {
    assert.doesNotThrow(() => decodeFileRepositoryRecord(line));
    for (let length = 0; length < line.length; length++) {
      assert.throws(() => decodeFileRepositoryRecord(line.slice(0, length)), `prefix ${length} must be refused`);
    }
  }
  const report = auditProjectPresetMatrix({ ...matrix, wellFormedLines: [wellFormed[0]] });
  assert.equal(report.counts.truncations, first.length);
  assert.equal(report.counts.rejectedTruncations, first.length);
});

test("each malformed fixture is rejected alone by the package codec", () => {
  for (const item of malformed) {
    assert.throws(() => decodeFileRepositoryRecord(item.line), `${item.label} must be refused`);
    const report = auditProjectPresetMatrix({ ...matrix, malformedLines: [item] });
    assert.equal(report.counts.rejectedMalformed, 1, item.label);
    assert.deepEqual(report.findings, [], item.label);
  }
});

test("a lenient decoder fails open and every gap is reported", () => {
  const lenient = (line: string): unknown => {
    try {
      return decodeFileRepositoryRecord(line);
    } catch {
      return { id: "synthetic-project", version: 1, revisionId: "x", recordedAt: "x", value: { id: "synthetic-project" } };
    }
  };
  const report = auditProjectPresetMatrix(matrix, subjects({ decodeFileRepositoryRecord: lenient }));
  assert.equal(report.verdict, "fail");
  assert.equal(report.counts.acceptedLines, 2);
  assert.equal(report.counts.rejectedTruncations, 0);
  assert.equal(report.counts.rejectedMalformed, 0);
  const truncated = report.findings.filter(finding => finding.kind === "truncation-accepted");
  assert.equal(truncated.length, totalPrefixes);
  assert.equal(truncated[0].detail, "prefix of 0 of " + first.length + " characters decoded");
  assert.deepEqual(report.findings.filter(finding => finding.kind === "malformed-accepted").map(finding => finding.label),
    malformed.map(item => item.label));
});

test("a decoder that rejects or garbles well-formed lines is reported", () => {
  const strict = auditProjectPresetMatrix(matrix, subjects({ decodeFileRepositoryRecord: () => { throw new Error("synthetic refusal"); } }));
  assert.equal(strict.counts.acceptedLines, 0);
  assert.equal(strict.counts.rejectedTruncations, totalPrefixes);
  assert.deepEqual(strict.findings.map(finding => finding.kind + ":" + finding.detail), [
    "record-rejected:synthetic refusal", "record-rejected:synthetic refusal",
  ]);
  const garbled = (line: string): unknown => {
    return { ...decodeFileRepositoryRecord(line), value: { id: "synthetic-other" } };
  };
  assert.deepEqual(kinds(matrix, subjects({ decodeFileRepositoryRecord: garbled })), [
    "record-misdecoded:revision-1", "record-misdecoded:revision-2",
  ]);
});

test("an empty axis makes the verdict incomplete, never pass", () => {
  const none = auditProjectPresetMatrix({ presets: [], wallets: [], wellFormedLines: [], malformedLines: [] });
  assert.equal(none.verdict, "incomplete");
  assert.deepEqual(none.findings, []);
  assert.ok(Object.values(none.counts).every(count => count === 0));
  for (const axis of ["presets", "wallets", "wellFormedLines", "malformedLines"] as const) {
    const report = auditProjectPresetMatrix({ ...matrix, [axis]: [] });
    assert.equal(report.verdict, "incomplete", axis);
  }
  assert.equal(auditProjectPresetMatrix({ ...matrix, wallets: [] }, subjects({ quickPreset: () => { throw new Error("x"); } })).verdict, "fail");
});

test("the report is deterministic and leaves the input untouched", () => {
  const before = structuredClone(matrix);
  const one = auditProjectPresetMatrix(matrix);
  const two = auditProjectPresetMatrix(matrix);
  assert.deepEqual(one, two);
  assert.deepEqual(matrix, before);
  const reversed = auditProjectPresetMatrix({ ...matrix, presets: [...presets].reverse() }, subjects({ quickPreset: () => { throw new Error("y"); } }));
  assert.deepEqual(reversed.findings.map(finding => finding.label), ["huge-supply", "chain-asset-one-unit", "fixture"]);
});

test("the audit module has no environment, file or network access", () => {
  const source = readFileSync(new URL("../../src/preset-audit.ts", import.meta.url), "utf8");
  assert.ok(source.includes("export function auditProjectPresetMatrix("));
  for (const banned of [/process\.env/, /from "(?:node:)?fs(?:\/promises)?"/, /\bfetch\(/, /from "(?:node:)?(?:net|http|https|dgram|child_process)"/, /\brequire\(/]) {
    assert.doesNotMatch(source, banned);
  }
});
