/**
 * quickPreset, walletVisibility, evidence validation and the preset audit on hostile input:
 * later caller edits, accessors, inherited fields and missing lines.
 * Expected results are written out by hand. Synthetic input only, no files.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { auditProjectPresetMatrix } from "../src/preset-audit.js";
import type { PresetMatrixInput, PresetMatrixSubjects, RecordLineCase, VisibilityCase } from "../src/preset-audit.js";
import { decodeFileRepositoryRecord } from "../src/repository.js";
import type { Amount, IdentityDisclosure, ProjectConfiguration, WalletAssociation } from "../src/types.js";
import { quickPreset, validateProjectConfig, walletVisibility } from "../src/validate.js";
import { fixture } from "./fixtures/project.synthetic.js";

const NOT_DATA = "expected an enumerable data field";
const NO_EVIDENCE = "expected unknown, unavailable or observed evidence";
const NOT_PLAIN = "expected a plain object";

type Fields = Record<PropertyKey, unknown>;

/** Fresh inputs, so no test edits the shared fixture. */
function inputs(): { identity: Fields; fixedSupply: Fields & { asset: Fields } } {
  return { identity: { ...fixture.identity }, fixedSupply: { ...fixture.fixedSupply, asset: { ...fixture.fixedSupply.asset } } };
}

function preset(identity: unknown, fixedSupply: unknown): ProjectConfiguration {
  return quickPreset({ identity: identity as IdentityDisclosure, fixedSupply: fixedSupply as Amount });
}

/** Issue rows are "path | message"; lists compare whole. */
function issuesOf(input: unknown): string[] {
  return validateProjectConfig(input).map(issue => issue.path + " | " + issue.message);
}

test("a caller edit after quickPreset never reaches the configuration", () => {
  const { identity, fixedSupply } = inputs();
  const config = preset(identity, fixedSupply);
  const { asset } = fixedSupply;
  identity.name = "<b>Other</b>";
  identity.website = "synthetic";
  delete identity.symbol;
  asset.projectId = "synthetic-other";
  asset.decimals = 0;
  delete asset.chain;
  fixedSupply.units = 1n;
  fixedSupply.asset = { kind: "chainAsset" };
  assert.deepEqual(config.identity, fixture.identity);
  assert.deepEqual(config.supply.fixedSupply, fixture.fixedSupply);
  assert.deepEqual(issuesOf(config), []);
});

test("an edit to the configuration never reaches the caller or a second preset", () => {
  const { identity, fixedSupply } = inputs();
  const first = preset(identity, fixedSupply);
  const second = preset(identity, fixedSupply);
  for (const [record, field, value] of [
    [first.identity, "name", "Other"], [first.supply.fixedSupply, "units", 1n], [first.supply.fixedSupply.asset, "decimals", 0],
  ] as const) {
    assert.equal(Reflect.set(record, field, value), true, field);
  }
  assert.deepEqual([identity, fixedSupply], [fixture.identity, fixture.fixedSupply]);
  assert.deepEqual([second.identity, second.supply.fixedSupply], [fixture.identity, fixture.fixedSupply]);
});

test("frozen or prototype-free inputs give a valid and equal preset", () => {
  const { identity, fixedSupply } = inputs();
  Object.freeze(fixedSupply.asset);
  const frozen = preset(Object.freeze(identity), Object.freeze(fixedSupply));
  assert.notEqual(frozen.supply.fixedSupply.asset, fixedSupply.asset);
  assert.deepEqual([frozen.identity, frozen.supply.fixedSupply], [fixture.identity, fixture.fixedSupply]);
  assert.deepEqual(issuesOf(frozen), []);

  const bare = (fields: Fields): Fields => Object.assign(Object.create(null) as Fields, fields);
  const plain = inputs();
  const config = preset(bare(plain.identity), bare({ ...plain.fixedSupply, asset: bare(plain.fixedSupply.asset) }));
  for (const record of [config.identity, config.supply.fixedSupply, config.supply.fixedSupply.asset]) {
    assert.equal(Object.getPrototypeOf(record), null);
  }
  assert.deepEqual({ ...config.identity }, fixture.identity);
  assert.deepEqual(issuesOf(config), []);
});

test("validation still sees every odd field of the preset inputs, and no accessor runs", () => {
  let reads = 0;
  const note = Symbol("note");
  const accessor = (fields: Fields, key: string): Fields =>
    Object.defineProperty(fields, key, { enumerable: true, configurable: true, get() { reads++; throw new Error("synthetic getter"); } });
  class Instance { constructor(fields: Fields) { Object.assign(this, fields); } }
  // Without its own fields and prototype, a copied function would look like a plain record.
  const bareFunction = (fields: Fields): unknown => {
    const call = () => undefined;
    for (const key of ["length", "name"]) assert.ok(Reflect.deleteProperty(call, key));
    return Object.assign(Object.setPrototypeOf(call, null) as object, fields);
  };
  const change: readonly (readonly [string, (fields: Fields) => unknown, (path: string, key: string) => readonly string[]])[] = [
    ["extra field", fields => ({ ...fields, extra: 1 }), path => [path + ".extra | unexpected field"]],
    ["own __proto__", fields => Object.defineProperty(fields, "__proto__", { value: null, enumerable: true }),
      path => [path + ".__proto__ | unexpected field"]],
    ["symbol field", fields => ({ ...fields, [note]: 1 }), path => [path + " | symbol fields are not supported"]],
    ["accessor", fields => accessor(fields, Object.keys(fields)[0]), (path, key) => [path + "." + key + " | " + NOT_DATA]],
    ["extra accessor", fields => accessor(fields, "extra"),
      path => [path + ".extra | unexpected field", path + ".extra | " + NOT_DATA]],
    ["hidden field", fields => Object.defineProperty(fields, Object.keys(fields)[0], { enumerable: false }),
      (path, key) => [path + "." + key + " | " + NOT_DATA]],
    ["class instance", fields => new Instance(fields), path => [path + " | " + NOT_PLAIN]],
    ["inherited fields", fields => Object.create(fields) as unknown, path => [path + " | " + NOT_PLAIN]],
    ["array", fields => Object.assign([], fields), path => [path + " | " + NOT_PLAIN]],
    ["array without a prototype", fields => Object.setPrototypeOf(Object.assign([], fields), null) as unknown, path => [path + " | " + NOT_PLAIN]],
    ["function", bareFunction, path => [path + " | " + NOT_PLAIN]],
    ["null", () => null, path => [path + " | " + NOT_PLAIN]],
    ["undefined", () => undefined, path => [path + " | " + NOT_PLAIN]],
    ["text", () => "synthetic", path => [path + " | " + NOT_PLAIN]],
  ];
  for (const [name, edit, expected] of change) {
    const { identity, fixedSupply } = inputs();
    assert.deepEqual(issuesOf(preset(edit(identity), fixedSupply)), expected("identity", "name"), "identity: " + name);
    // The key order puts asset first in the supply, so an accessor or a hidden field lands on it.
    assert.deepEqual(issuesOf(preset(inputs().identity, edit(fixedSupply))), expected("supply.fixedSupply", "asset"), "supply: " + name);
  }

  // The asset kind picks the expected fields, so its odd values are checked on the chain field instead.
  const { identity, fixedSupply } = inputs();
  const asset = (edited: unknown) => issuesOf(preset(identity, { ...fixedSupply, asset: edited }));
  const at = "supply.fixedSupply.asset";
  assert.deepEqual(asset(accessor({ ...fixedSupply.asset }, "chain")), [at + ".chain | " + NOT_DATA]);
  assert.deepEqual(asset({ ...fixedSupply.asset, mint: "synthetic" }), [at + ".mint | unexpected field"]);
  assert.deepEqual(asset({ ...fixedSupply.asset, [note]: 1 }), [at + " | symbol fields are not supported"]);
  assert.deepEqual(asset(new Instance(fixedSupply.asset)), [at + " | " + NOT_PLAIN]);
  assert.deepEqual(asset(Object.assign([], fixedSupply.asset)), [at + " | " + NOT_PLAIN]);
  assert.deepEqual(asset(null), [at + " | expected an identified asset"]);
  assert.equal(reads, 0);
});

const wallet = { chain: "synthetic-localnet", address: "synthetic-wallet" };

test("walletVisibility is public only for an own data field, and the audit agrees on each value", () => {
  let reads = 0;
  const served = (get: (() => unknown) | undefined): unknown =>
    Object.defineProperty({ ...wallet }, "visibility", { enumerable: true, get, set: () => undefined });
  const inherited = (own: Fields): unknown => Object.assign(Object.create({ visibility: "public" }) as Fields, wallet, own);
  class PublicByClass { get visibility(): string { reads++; return "public"; } }
  const rows: readonly (readonly [string, unknown, "private" | "public"])[] = [
    ["own", { ...wallet, visibility: "public" }, "public"],
    ["own and frozen", Object.freeze({ ...wallet, visibility: "public" }), "public"],
    ["own and hidden", Object.defineProperty({ ...wallet }, "visibility", { value: "public" }), "public"],
    ["own over inherited", inherited({ visibility: "public" }), "public"],
    ["no prototype", Object.assign(Object.create(null) as Fields, { visibility: "public" }), "public"],
    ["missing", { ...wallet }, "private"],
    ["own private", { ...wallet, visibility: "private" }, "private"],
    ["other case", { ...wallet, visibility: "Public" }, "private"],
    ["string object", { ...wallet, visibility: new String("public") }, "private"],
    ["inherited", inherited({}), "private"],
    ["own private over inherited", inherited({ visibility: "private" }), "private"],
    ["own undefined over inherited", inherited({ visibility: undefined }), "private"],
    ["inherited getter", new PublicByClass(), "private"],
    ["getter", served(() => { reads++; return "public"; }), "private"],
    ["throwing getter", served(() => { reads++; throw new Error("synthetic getter"); }), "private"],
    ["setter only", served(undefined), "private"],
    ["function", Object.assign(() => undefined, { visibility: "public" }), "private"],
    ["text", "public", "private"],
    ["number", 7, "private"],
  ];
  const wallets: VisibilityCase[] = [];
  for (const [label, value, expected] of rows) {
    const association = value as WalletAssociation;
    assert.equal(walletVisibility(association), expected, label);
    wallets.push({ label, association });
  }
  assert.equal(reads, 0);

  // The audit judges each association by its own rule, so an empty list means that both rules agree.
  const report = auditProjectPresetMatrix({ presets: [], wallets, wellFormedLines: [], malformedLines: [] });
  assert.deepEqual(report.findings, []);
  assert.deepEqual([report.counts.wallets, report.counts.publicWallets, report.counts.privateWallets], [19, 5, 14]);

  // An absent association is not a private wallet.
  for (const missing of [null, undefined]) {
    assert.throws(() => walletVisibility(missing as unknown as WalletAssociation), TypeError);
  }
});

/** Every evidence field of a curve configuration. */
const evidencePaths = [
  "warnings", "authority.observedMintAuthority", "authority.observedFreezeAuthority", "fees.sheetReference", "fees.description",
  "path.quoteReference", "path.poolId", "path.lpControl", "path.curveStateReference", "path.migrationTime",
] as const;

/** A valid preset whose evidence at `path` is replaced. */
function withEvidence(path: string, evidence: unknown): unknown {
  const { identity, fixedSupply } = inputs();
  const config = preset(identity, fixedSupply) as unknown as Record<string, Fields>;
  const [section, field] = path.split(".");
  return { ...config, [section]: field === undefined ? evidence : { ...config[section], [field]: evidence } };
}

test("an accessor status is one issue on every evidence field, and it never runs", () => {
  let reads = 0;
  const observed = { value: "synthetic", evidence: fixture.evidence };
  for (const path of evidencePaths) {
    for (const [name, get, rest] of [
      ["unknown", () => { reads++; return "unknown"; }, {}],
      ["unavailable", () => { reads++; return "unavailable"; }, { reason: "synthetic outage" }],
      ["observed", () => { reads++; return "observed"; }, observed],
      ["throwing", () => { reads++; throw new Error("synthetic getter"); }, {}],
      ["setter only", undefined, {}],
    ] as const) {
      const evidence = Object.defineProperty({ ...rest }, "status", { enumerable: true, get, set: () => undefined });
      assert.deepEqual(issuesOf(withEvidence(path, evidence)), [path + ".status | " + NOT_DATA], path + " " + name);
    }
  }
  assert.equal(reads, 0);
});

test("a status that is inherited, hidden or on a value that is no record stays an issue", () => {
  const status = { status: "unknown" };
  for (const [name, evidence, expected] of [
    ["inherited", Object.create(status), "warnings | " + NO_EVIDENCE],
    ["missing", {}, "warnings | " + NO_EVIDENCE],
    ["null", null, "warnings | " + NO_EVIDENCE],
    ["undefined", undefined, "warnings | " + NO_EVIDENCE],
    ["text", "unknown", "warnings | " + NO_EVIDENCE],
    ["hidden", Object.defineProperty({}, "status", { value: "unknown" }), "warnings.status | " + NOT_DATA],
    ["array", Object.assign([], status), "warnings | " + NOT_PLAIN],
    ["function", Object.assign(() => undefined, status), "warnings | " + NOT_PLAIN],
  ] as const) {
    assert.deepEqual(issuesOf(withEvidence("warnings", evidence)), [expected], name);
  }
  // The three real states still pass, with or without a prototype.
  for (const evidence of [
    status, Object.assign(Object.create(null) as Fields, status), Object.freeze({ status: "unavailable", reason: "synthetic outage" }),
    { status: "observed", value: ["Synthetic notice"], evidence: fixture.evidence },
  ]) {
    assert.deepEqual(issuesOf(withEvidence("warnings", evidence)), []);
  }
});

const goodLine = JSON.stringify({
  id: "synthetic-a", version: 1, revisionId: JSON.stringify(["synthetic-a", 1]), recordedAt: "2026-01-01T00:00:00.000Z",
  value: ["object", [["id", "synthetic-a"]]],
});

test("a malformed case counts as rejected only when the codec was given a string", () => {
  assert.equal(decodeFileRepositoryRecord(goodLine).id, "synthetic-a");
  const rows: readonly (readonly [string, unknown, string])[] = [
    ["missing", undefined, "undefined"], ["null", null, "object"], ["number", 7, "number"], ["bigint", 1n, "bigint"],
    ["boolean", false, "boolean"], ["symbol", Symbol("line"), "symbol"], ["array", [goodLine.slice(1)], "object"],
    ["string object", new String("{"), "object"], ["bytes", Buffer.from("{"), "object"], ["function", () => "{", "function"],
  ];
  const seen: unknown[] = [];
  const subjects: PresetMatrixSubjects = {
    quickPreset, validateProjectConfig, walletVisibility,
    decodeFileRepositoryRecord: line => { seen.push(line); return decodeFileRepositoryRecord(line); },
  };
  const matrix = (malformedLines: readonly unknown[]): PresetMatrixInput => ({
    presets: [{ label: "preset", identity: fixture.identity, fixedSupply: fixture.fixedSupply }],
    wallets: [{ label: "wallet", association: wallet }],
    wellFormedLines: [{ label: "line", line: goodLine }],
    malformedLines: malformedLines as readonly RecordLineCase[],
  });

  const clean = auditProjectPresetMatrix(matrix([{ label: "empty", line: "" }, { label: "half", line: goodLine.slice(0, 9) }]), subjects);
  assert.deepEqual([clean.verdict, clean.counts.malformedLines, clean.counts.rejectedMalformed], ["pass", 2, 2]);
  assert.deepEqual(seen.slice(-2), ["", goodLine.slice(0, 9)]);

  seen.length = 0;
  const cases = [...rows.map(([label, line]) => ({ label, line })), { label: "no field" }, { label: "refused", line: "{" }];
  const report = auditProjectPresetMatrix(matrix(cases), subjects);
  assert.deepEqual(report.findings, [...rows, ["no field", undefined, "undefined"] as const].map(([label, , type]) =>
    ({ kind: "malformed-unchecked", label, detail: `line is not a string (${type})` })));
  assert.deepEqual([report.verdict, report.counts.malformedLines, report.counts.rejectedMalformed], ["fail", 12, 1]);
  // The codec saw the good line, its prefixes and the one real string, and nothing else.
  assert.equal(seen.length, 1 + goodLine.length + 1);
  assert.ok(seen.every(line => typeof line === "string"));
});

test("a malformed line is read once, so the checked value is the value the codec gets", () => {
  let reads = 0;
  const shifting = { label: "shifting", get line(): unknown { return reads++ === 0 ? "{" : undefined; } };
  const report = auditProjectPresetMatrix({
    presets: [], wallets: [], wellFormedLines: [], malformedLines: [shifting as unknown as RecordLineCase],
  });
  assert.deepEqual([report.findings, report.counts.rejectedMalformed, reads], [[], 1, 1]);
});
