/**
 * Exact-output invariants for quickPreset, validateProjectConfig, walletVisibility,
 * InMemoryRepository version locking and decodeFileRepositoryRecord. Synthetic input only.
 * Tests titled "current behaviour" record present gaps (a fix updates them).
 */
import assert from "node:assert/strict";
import test from "node:test";
// Through the package root, so that dropping a re-export fails here.
import {
  decodeFileRepositoryRecord, InMemoryRepository, quickPreset, validateProjectConfig, VersionConflictError, walletVisibility,
} from "../src/index.js";
import type { Amount, ProjectConfiguration, TeamVestingPolicy, WalletAssociation } from "../src/types.js";
import { fixture } from "./fixtures/project.synthetic.js";

const time = "2026-01-01T00:00:00.000Z";
const MARKUP = "markup, script content and active URI schemes are not allowed";
const INVISIBLE = "invisible and bidirectional control characters are not allowed";

function quick(): ProjectConfiguration {
  return quickPreset({ identity: { ...fixture.identity }, fixedSupply: fixture.fixedSupply });
}

/** Issue rows are "path | message"; lists compare whole. */
function issuesOf(input: unknown, policy?: TeamVestingPolicy): string[] {
  return validateProjectConfig(input, policy).map(issue => issue.path + " | " + issue.message);
}

interface Stored {
  readonly id: string;
  readonly [field: string]: unknown;
}

test("quickPreset yields zero issues across asset kinds and supply extremes", () => {
  const assets: readonly Amount["asset"][] = [
    { kind: "projectToken", projectId: "synthetic-project", chain: "synthetic-localnet", decimals: 0 },
    { kind: "chainAsset", assetId: "synthetic-asset", chain: "synthetic-localnet", decimals: Number.MAX_SAFE_INTEGER },
  ];
  const identities = [
    { name: "U", symbol: "U", description: "" },
    { name: "Проект 🚀", symbol: "ПР", description: "Two lines.\nSecond line." },
  ];
  const policy: TeamVestingPolicy = { status: "preferred", inventorySource: "fixedSupply", pilots: [] };
  let checked = 0;
  for (const asset of assets) {
    for (const identity of identities) {
      for (const units of [1n, (1n << 53n) + 1n, (1n << 256n) - 1n]) {
        const config = quickPreset({ identity, fixedSupply: { asset, units } });
        assert.deepEqual(issuesOf(config), []);
        // Presets reserve nothing: an empty pilot list changes nothing.
        assert.deepEqual(issuesOf(config, policy), []);
        assert.equal(config.supply.fixedSupply.units, units);
        assert.deepEqual([config.supply.team, config.supply.ecosystemBps, config.creatorBuy],
          [{ kind: "none", allocationBps: 0 }, 0, false]);
        checked++;
      }
    }
  }
  assert.equal(checked, 12);
});

test("quickPreset copies its inputs, so results share only a frozen unknown", () => {
  const identity = { ...fixture.identity };
  const fixedSupply = { ...fixture.fixedSupply, asset: { ...fixture.fixedSupply.asset } };
  const first = quickPreset({ identity, fixedSupply });
  const second = quickPreset({ identity, fixedSupply });
  // Equal by value; edits to either side are covered in preset-visibility-audit.synthetic.test.ts.
  assert.deepEqual([first.identity, first.supply.fixedSupply], [identity, fixedSupply]);
  const records = [first, second].flatMap(({ identity: shown, supply }) => [shown, supply.fixedSupply, supply.fixedSupply.asset]);
  assert.equal(new Set<object>([identity, fixedSupply, fixedSupply.asset, ...records]).size, 9);
  assert.ok(Object.isFrozen(first.warnings));
  assert.equal(Reflect.set(first.warnings, "status", "observed"), false);
  (first.layout.sectionOrder as string[]).length = 0;
  (first.layout.hiddenSections as string[]).push("content");
  (first.content as string[]).push("edited");
  assert.equal(Reflect.set(first.supply, "ecosystemBps", 1), true);
  assert.equal(Reflect.set(first.requiredDisclosures, "fees", false), true);
  assert.deepEqual(second.warnings, { status: "unknown" });
  assert.deepEqual(second.layout, {
    sectionOrder: ["identity", "warnings", "authority", "fees", "content", "links"], hiddenSections: [],
  });
  assert.deepEqual(second.content, []);
  assert.deepEqual(issuesOf(second), []);
  assert.deepEqual(issuesOf(quickPreset({ identity, fixedSupply })), []);
});

test("quickPreset does not vet input; validation reports each fault exactly", () => {
  const config = quickPreset({
    identity: { name: " ", symbol: "<b>", description: "javascript:alert(1)" },
    fixedSupply: { asset: fixture.fixedSupply.asset, units: 0n },
  });
  assert.deepEqual(issuesOf(config), [
    "identity.name | expected plain text",
    "identity.symbol | " + MARKUP,
    "identity.description | " + MARKUP,
    "supply.fixedSupply.units | fixed supply must be a positive bigint in base units",
  ]);
});

test("a configuration with many faults yields one ordered issue list on every call", () => {
  const base = quick();
  const input = {
    ...base,
    identity: { ...base.identity, name: "BO\u200bNK" },
    warnings: { status: "safe" },
    authority: { ...base.authority, creatorMintAuthority: "synthetic-wallet", creatorFreezeAuthority: null },
    fees: { ...base.fees, referralSource: "extraTradeTake" },
    requiredDisclosures: { ...base.requiredDisclosures, fees: false },
    layout: { sectionOrder: [], hiddenSections: ["fees"] },
    content: "text",
    supply: { ...base.supply, team: { kind: "cliff" }, ecosystemBps: 10001 },
    creatorBuy: "false",
    path: { ...base.path, kind: "bridge" },
    feeBps: 0,
  };
  const before = structuredClone(input);
  const expected = [
    "feeBps | unexpected field",
    "identity.name | " + INVISIBLE,
    "warnings | expected unknown, unavailable or observed evidence",
    "authority.creatorMintAuthority | expected none",
    "authority.creatorFreezeAuthority | expected none",
    "fees.referralSource | expected barkServiceContribution",
    "requiredDisclosures.fees | expected true",
    "layout.sectionOrder | must contain each required disclosure, with no duplicates or unknown sections",
    "layout.hiddenSections | only optional sections can be hidden",
    "content | expected a dense plain text array without additional properties",
    "supply.ecosystemBps | expected an integer in 0..10000",
    "supply.team | expected none or linear team schedule",
    "creatorBuy | expected an explicit boolean",
    "path.kind | expected curve or directPool",
  ];
  assert.deepEqual(issuesOf(input), expected);
  assert.deepEqual(issuesOf(input), expected);
  assert.deepEqual(input, before);
});

test("only plain objects are read (null prototypes included)", () => {
  const config = quick();
  for (const input of [null, undefined, [], "config", 1n, new Date(time), new Map(), Object.create(config) as unknown]) {
    assert.deepEqual(issuesOf(input), [" | expected a plain object"]);
  }
  assert.deepEqual(issuesOf(Object.assign(Object.create(null) as object, config)), []);
  const fields = ["identity", "warnings", "authority", "fees", "requiredDisclosures", "layout", "content",
    "supply", "creatorBuy", "path"];
  const empty = issuesOf({});
  assert.deepEqual(empty.slice(0, fields.length), fields.map(field => field + " | required field"));
  assert.equal(empty.length, 2 * fields.length);
  let reads = 0;
  const computed = { ...config, get identity() { reads++; return config.identity; } };
  assert.deepEqual(issuesOf(computed), ["identity | expected an enumerable data field"]);
  assert.equal(reads, 0);
});

test("an accessor evidence status is an issue and is never read", () => {
  let reads = 0;
  const counted = { get status() { reads++; return "unknown"; } };
  const hostile = { get status(): string { reads++; throw new Error("synthetic accessor"); } };
  for (const warnings of [counted, hostile]) {
    assert.deepEqual(issuesOf({ ...quick(), warnings }), ["warnings.status | expected an enumerable data field"]);
  }
  assert.equal(reads, 0);
});

test("text filter refuses each active form and keeps ordinary punctuation", () => {
  const content = (text: string) => issuesOf({ ...quick(), content: [text] });
  for (const text of [
    "a < b", "a > b", "&lt;script", "&GT;", "&#60;", "&#062", "&#x3c;", "&#X03E", "vbscript:run", "data :text/html,x",
    "JaVaScRiPt\n:alert(1)", "onclick = go()", "nul\u0000byte", "escape\u001b[2J", "delete\u007f",
  ]) {
    assert.deepEqual(content(text), ["content.0 | " + MARKUP], JSON.stringify(text));
  }
  for (const text of ["tab\there", "line\r\nbreak", "A & B", "&amp;", "&#61;", "bacon=1", "data feed"]) {
    assert.deepEqual(content(text), [], JSON.stringify(text));
  }
});

test("current behaviour: the text filter also refuses some harmless prose", () => {
  // Fails closed: data URI and event handler patterns match ordinary wording.
  for (const text of ["On-chain data: live", "Token metadata: pending", "online = yes"]) {
    assert.deepEqual(issuesOf({ ...quick(), content: [text] }), ["content.0 | " + MARKUP], text);
  }
});

test("identity refuses zero-width and direction controls in name and symbol only", () => {
  const base = quick();
  const named = (field: "name" | "symbol" | "description", value: string) =>
    issuesOf({ ...base, identity: { ...base.identity, [field]: value } });
  for (const code of [0x061c, 0x180b, 0x200b, 0x200f, 0x202a, 0x202e, 0x2060, 0x2064, 0x2066, 0x2069,
    0xfe00, 0xfe0f, 0xfeff, 0xe0100, 0xe01ef]) {
    const value = "BONK" + String.fromCodePoint(code);
    assert.deepEqual(named("name", value), ["identity.name | " + INVISIBLE], code.toString(16));
    assert.deepEqual(named("symbol", value), ["identity.symbol | " + INVISIBLE], code.toString(16));
    assert.deepEqual(named("description", value), [], code.toString(16));
  }
});

test("identity refuses formerly accepted invisible characters in name and symbol", () => {
  const base = quick();
  for (const code of [0x00ad, 0x034f, 0x115f, 0x1160, 0x2800, 0x3164, 0xffa0, 0x206a, 0xe0041, 0xe007f,
    0x0085, 0x000a, 0x0009]) {
    const value = "BON" + String.fromCodePoint(code) + "K";
    assert.deepEqual(issuesOf({ ...base, identity: { name: value, symbol: value, description: value } }),
      ["identity.name | " + INVISIBLE, "identity.symbol | " + INVISIBLE], code.toString(16));
  }
});

test("walletVisibility is public only for the exact lowercase string", () => {
  const wallet = { chain: "synthetic-localnet", address: "synthetic-wallet" };
  for (const visibility of [undefined, null, "", "Public", " public", "public ", true, 1, ["public"], new String("public")]) {
    const association = Object.freeze({ ...wallet, visibility }) as unknown as WalletAssociation;
    assert.equal(walletVisibility(association), "private", String(visibility));
  }
  assert.equal(walletVisibility(Object.freeze({ ...wallet, visibility: "public" as const })), "public");
  // The exact string counts only as an own field.
  const inherited = Object.create({ visibility: "public" }) as WalletAssociation;
  assert.equal(inherited.visibility, "public");
  assert.equal(walletVisibility(inherited), "private");
});

test("stale, repeated and future writes throw VersionConflictError and preserve all state", () => {
  let ticks = 0;
  const repo = new InMemoryRepository<Stored>(() => { ticks++; return time; });
  const first = repo.append({ id: "synthetic-a", units: 1n }, 0);
  const second = repo.append({ id: "synthetic-a", units: 2n }, 1);
  const before = { get: repo.get("synthetic-a"), history: repo.history("synthetic-a"), all: repo.all() };
  assert.deepEqual(before.history, [first, second]);
  // Editing a returned record never reaches the stored revision.
  assert.equal(Reflect.set(second.value, "units", 7n), true);
  assert.equal(repo.get("synthetic-a")!.value.units, 2n);
  assert.equal(Reflect.set(second.value, "units", 2n), true);
  for (const [id, expectedVersion, actualVersion] of [
    ["synthetic-a", 0, 2], ["synthetic-a", 1, 2], ["synthetic-a", 3, 2],
    ["synthetic-a", Number.MAX_SAFE_INTEGER, 2], ["synthetic-new", 1, 0],
  ] as const) {
    assert.throws(() => repo.append({ id, units: 9n }, expectedVersion), (error: unknown) => {
      assert.ok(error instanceof VersionConflictError);
      assert.deepEqual([error.name, error.id, error.expectedVersion, error.actualVersion],
        ["VersionConflictError", id, expectedVersion, actualVersion]);
      assert.equal(error.message, `Version conflict for ${id}: expected ${expectedVersion}, current ${actualVersion}`);
      return true;
    });
  }
  assert.equal(ticks, 2, "a refused write must not read the clock");
  assert.deepEqual({ get: repo.get("synthetic-a"), history: repo.history("synthetic-a"), all: repo.all() }, before);
  assert.equal(repo.get("synthetic-new"), undefined);
});

test("two writers on one version: the loser rereads and retries, other ids are unaffected", () => {
  const repo = new InMemoryRepository<Stored>(() => time);
  repo.append({ id: "synthetic-a", note: "draft" }, 0);
  repo.append({ id: "synthetic-b", note: "draft" }, 0);
  const seenByOne = repo.get("synthetic-a")!.version;
  const seenByTwo = repo.get("synthetic-a")!.version;
  repo.append({ id: "synthetic-a", note: "one" }, seenByOne);
  assert.throws(() => repo.append({ id: "synthetic-a", note: "two" }, seenByTwo), VersionConflictError);
  assert.equal(repo.get("synthetic-a")!.value.note, "one");
  const retried = repo.append({ id: "synthetic-a", note: "two" }, repo.get("synthetic-a")!.version);
  assert.equal(retried.version, 3);
  assert.deepEqual(repo.history("synthetic-a").map(record => record.value.note), ["draft", "one", "two"]);
  // Latest versions keep first-insertion order although synthetic-a was written last.
  assert.deepEqual(repo.all().map(record => [record.id, record.version]), [["synthetic-a", 3], ["synthetic-b", 1]]);
});

test("append checks version form, then data, then version match, then clock", () => {
  let fail = false;
  const repo = new InMemoryRepository<Stored>(() => {
    if (fail) throw new Error("synthetic clock fault");
    return time;
  });
  const bad = { id: "synthetic-a", data: undefined };
  assert.throws(() => repo.append(bad, -1), { message: "Invalid expected version" });
  assert.throws(() => repo.append(bad, 5), { message: "Repository values must be finite, acyclic plain data" });
  assert.throws(() => repo.append({ id: "synthetic-a" }, 5), VersionConflictError);
  fail = true;
  assert.throws(() => repo.append({ id: "synthetic-a" }, 0), /synthetic clock fault/);
  assert.deepEqual(repo.all(), []);
  fail = false;
  // Current behaviour: negative zero passes the version check (creating version 1).
  assert.equal(repo.append({ id: "synthetic-a" }, -0).version, 1);
});

test("own __proto__ key stays plain data and never changes a prototype", () => {
  const repo = new InMemoryRepository<Stored>(() => time);
  const input = JSON.parse('{"id":"synthetic-a","__proto__":{"polluted":true}}') as Stored;
  repo.append(input, 0);
  const line = JSON.stringify({
    id: "synthetic-a", version: 1, revisionId: '["synthetic-a",1]', recordedAt: time,
    value: ["object", [["id", "synthetic-a"], ["__proto__", ["object", [["polluted", true]]]]]],
  });
  for (const value of [repo.get("synthetic-a")!.value, decodeFileRepositoryRecord<Stored>(line).value]) {
    assert.equal(Object.getPrototypeOf(value), Object.prototype);
    assert.deepEqual(Object.getOwnPropertyNames(value), ["id", "__proto__"]);
    assert.equal(value.polluted, undefined);
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

/** Hand-written journal line, which pins the stored wire format itself. */
const goldenLine = '{"id":"synthetic-a","version":1,"revisionId":"[\\"synthetic-a\\",1]",' +
  '"recordedAt":"2026-01-01T00:00:00.000Z","value":["object",[["id","synthetic-a"],' +
  '["big",["bigint","115792089237316195423570985008687907853269984665640564039457584007913129639935"]],' +
  '["negative",["bigint","-9007199254740993"]],["zero",["bigint","0"]],' +
  '["lookalike",["array",["bigint","5"]]],["misc",["array",[null,true,false,0.5,"",["object",[]]]]]]]}';

const goldenValue: Stored = {
  id: "synthetic-a",
  big: (1n << 256n) - 1n,
  negative: -9007199254740993n,
  zero: 0n,
  lookalike: ["bigint", "5"],
  misc: [null, true, false, 0.5, "", {}],
};

/** Golden line with some envelope fields replaced (undefined removes one). */
function reshaped(changes: Record<string, unknown>): string {
  return JSON.stringify({ ...JSON.parse(goldenLine) as object, ...changes });
}

test("decodeFileRepositoryRecord reads the golden line as the same record memory returns", () => {
  const expected = new InMemoryRepository<Stored>(() => time).append(goldenValue, 0);
  assert.deepEqual(decodeFileRepositoryRecord<Stored>(goldenLine), expected);
  assert.deepEqual(expected.value, goldenValue);
  // Envelope field order and surrounding JSON whitespace carry no meaning.
  const { value, recordedAt, revisionId, version, id } = JSON.parse(goldenLine) as Record<string, unknown>;
  const reordered = " " + JSON.stringify({ value, recordedAt, revisionId, version, id }, null, 1) + "\n";
  assert.deepEqual(decodeFileRepositoryRecord<Stored>(reordered), expected);
});

test("corrupted or truncated JSON throws SyntaxError rather than yielding a record", () => {
  for (const line of [
    "", goldenLine.slice(0, 1), goldenLine.slice(0, goldenLine.length >> 1), goldenLine.slice(0, -1),
    goldenLine + goldenLine, goldenLine + ",", "\ufeff" + goldenLine, goldenLine.replace('"version"', "version"),
    goldenLine.replace("synthetic-a", "synthetic\u0000a"),
  ]) {
    assert.throws(() => decodeFileRepositoryRecord(line), SyntaxError, JSON.stringify(line.slice(0, 40)));
  }
});

test("each envelope fault is refused by its own guard", () => {
  const refuses = (line: string, message: string) =>
    assert.throws(() => decodeFileRepositoryRecord(line), { name: "Error", message }, line.slice(0, 90));
  for (const line of ["null", "[]", "7", '"text"']) refuses(line, "Invalid revision envelope");
  for (const field of ["id", "version", "revisionId", "recordedAt", "value"]) {
    refuses(reshaped({ [field]: undefined }), "Invalid revision envelope fields");
  }
  refuses(reshaped({ checksum: "" }), "Invalid revision envelope fields");
  refuses(goldenLine.slice(0, -1) + ',"__proto__":{}}', "Invalid revision envelope fields");
  for (const changes of [
    { id: "synthetic-b" }, { id: 1 },
    { version: 0, revisionId: '["synthetic-a",0]' }, { version: -1, revisionId: '["synthetic-a",-1]' },
    { revisionId: '["synthetic-a",2]' }, { revisionId: '["synthetic-a", 1]' },
    { recordedAt: "2026-02-29T00:00:00Z" }, { recordedAt: "2026-01-01T00:00:00+00:00" }, { recordedAt: 0 },
  ]) refuses(reshaped(changes), "Invalid revision envelope");
  for (const version of [null, "1", true, []]) refuses(reshaped({ version }), "Invalid version token");
  refuses(reshaped({ value: ["object", []] }), "Repository records require an id");
  refuses(reshaped({ value: ["array", []] }), "Repository records require an id");
  refuses(reshaped({ id: " ", value: ["object", [["id", " "]]] }), "Repository ids must be nonempty strings");
});

test("each value encoding fault is refused, including numbers storage cannot write", () => {
  const withData = (data: string) =>
    goldenLine.replace('["zero",["bigint","0"]]', () => '["zero",' + data + "]");
  assert.equal(decodeFileRepositoryRecord<Stored>(withData("2.5")).value.zero, 2.5);
  for (const data of [
    "-0", "-0.0", "1e400", "{}", "[]", '["array"]', '["array",[],0]', '["set",[]]', '["array",{}]',
    '["bigint",1]', '["bigint",""]', '["bigint","-0"]', '["bigint","0x1"]', '["object",{}]',
  ]) {
    assert.throws(() => decodeFileRepositoryRecord(withData(data)),
      { message: "Invalid encoded repository value" }, data);
  }
  for (const data of ['["object",[["a"]]]', '["object",[["a",1,2]]]', '["object",[[1,1]]]',
    '["object",[["a",1],["a",1]]]', '["object",["a"]]']) {
    assert.throws(() => decodeFileRepositoryRecord(withData(data)), { message: "Invalid encoded object entry" }, data);
  }
});

test("version token must be an exact safe integer and appear once", () => {
  const spelled = (version: string) => goldenLine.replace('"version":1,', () => version + ",");
  for (const version of ['"version":1.0', '"version":1e0', '"version":10e-1', '"version":100E-2', '"version" : 0.1e+1']) {
    assert.equal(decodeFileRepositoryRecord(spelled(version)).version, 1, version);
  }
  for (const version of ['"version":1.00000000000000001', '"version":0.100000000000000000001e1']) {
    assert.throws(() => decodeFileRepositoryRecord(spelled(version)),
      { message: "Expected exact revision version integer" }, version);
  }
  // The escaped spelling of "version" counts as the same key.
  for (const version of ['"version":1,"version":1', '"version":2,"\\u0076ersion":1']) {
    assert.throws(() => decodeFileRepositoryRecord(spelled(version)),
      { message: "Duplicate revision envelope field" }, version);
  }
  assert.throws(() => decodeFileRepositoryRecord(reshaped({
    version: 2 ** 53, revisionId: JSON.stringify(["synthetic-a", 2 ** 53]),
  })), { message: "Invalid revision envelope" });
});
