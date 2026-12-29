/**
 * validateProjectConfig decides about one plain-data snapshot of its input.
 * Accessors, proxies that change their answer and failing reads must not steer that decision.
 * Expected issues are written out by hand. Synthetic input only, no files.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { auditProjectPresetMatrix } from "../src/preset-audit.js";
import type { RecordLineCase } from "../src/preset-audit.js";
import { decodeFileRepositoryRecord, InMemoryRepository } from "../src/repository.js";
import type { ProjectConfiguration, TeamVestingPolicy } from "../src/types.js";
import { quickPreset, validateProjectConfig, walletVisibility } from "../src/validate.js";
import { fixture } from "./fixtures/project.synthetic.js";

type Fields = Record<string, unknown>;

const NOT_DATA = "expected an enumerable data field";
const NOT_PLAIN = "expected a plain object";
const NOT_DENSE = "expected a dense plain text array without additional properties";
const NO_EVIDENCE = "expected unknown, unavailable or observed evidence";
const NO_PILOT = "positive team allocation must match an explicitly supplied preferred pilot and its percentage cap";
const MARKUP = "markup, script content and active URI schemes are not allowed";
const BAD_ORDER = "must contain each required disclosure, with no duplicates or unknown sections";
const BAD_HIDDEN = "only optional sections can be hidden";

const policy: TeamVestingPolicy = {
  status: "preferred", inventorySource: "fixedSupply", pilots: [{ maxAllocationBps: 500, cliffMonths: 3, linearMonths: 12 }],
};

const observed = (value: unknown): Fields => ({ status: "observed", value, evidence: { ...fixture.evidence } });

/** A fresh valid configuration that uses every kind of field at its deepest. */
function full(): Record<string, Fields> {
  const { identity, authority, fees, requiredDisclosures, layout, supply } = structuredClone(quickPreset(fixture));
  return {
    identity, requiredDisclosures, supply: { ...supply, team: { kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 12 } },
    warnings: observed(["Synthetic notice"]),
    authority: { ...authority, observedMintAuthority: observed("synthetic-authority"),
      observedFreezeAuthority: { status: "unavailable", reason: "synthetic outage" } },
    fees: { ...fees, sheetReference: observed("synthetic-sheet") },
    layout: { ...layout, hiddenSections: ["links"] },
    content: ["Synthetic content"], creatorBuy: false,
    path: {
      kind: "curve", quoteReference: observed("synthetic-quote"),
      poolId: observed({ chain: "synthetic-localnet", address: "synthetic-pool" }),
      lpControl: observed({ kind: "locked", reference: "synthetic-lock" }),
      curveStateReference: observed("synthetic-curve"), migrationTime: observed("2026-01-01T00:00:00.000Z"),
    },
  } as unknown as Record<string, Fields>;
}

/** Issue rows are "path | message"; lists compare whole. */
function issuesOf(input: unknown, teamPolicy: unknown = policy): string[] {
  return validateProjectConfig(input, teamPolicy as TeamVestingPolicy).map(issue => issue.path + " | " + issue.message);
}

/** The path of every field and array element. */
function pathsOf(value: unknown, path: readonly string[] = []): (readonly string[])[] {
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => [[...path, key], ...pathsOf(item, [...path, key])]);
}

/** The full configuration with the value at a dotted path changed. */
function changed(path: string, change: (value: object) => unknown): Fields {
  const keys = path.split("."), last = keys.pop()!;
  const config = full();
  const holder = keys.reduce<Fields>((at, key) => at[key] as Fields, config);
  holder[last] = change(holder[last] as object);
  return config;
}

test("a valid configuration passes unchanged, also frozen, without prototypes and with shared parts", () => {
  const config = full();
  assert.deepEqual(issuesOf(config), []);
  assert.deepEqual(config, full());

  const rebuild = (value: unknown, prototype: object | null): unknown => {
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return Object.freeze(value.map(item => rebuild(item, prototype)));
    const fields = Object.entries(value).map(([key, item]) => [key, rebuild(item, prototype)] as const);
    return Object.freeze(Object.assign(Object.create(prototype) as object, Object.fromEntries(fields)));
  };
  for (const prototype of [Object.prototype, null]) assert.deepEqual(issuesOf(rebuild(full(), prototype)), []);

  const same = observed("synthetic-shared");
  const { path, authority } = full();
  assert.deepEqual(issuesOf({
    ...full(), path: { ...path, quoteReference: same, curveStateReference: same }, authority: { ...authority, observedMintAuthority: same },
  }), []);
});

test("an accessor in any field or element gives one issue there and never runs", () => {
  const lists: Fields = {
    "warnings.value": NOT_DENSE, content: NOT_DENSE, "layout.sectionOrder": BAD_ORDER, "layout.hiddenSections": BAD_HIDDEN,
  };
  const paths = pathsOf(full());
  // Four of these are the `kind` tags that choose how the rest is checked.
  assert.equal(paths.filter(path => path.at(-1) === "kind").length, 4);
  assert.equal(paths.length, 109);
  let reads = 0;
  for (const path of paths) {
    const holderPath = path.slice(0, -1).join("."), key = path.at(-1)!;
    const expected = holderPath in lists ? holderPath + " | " + String(lists[holderPath]) : path.join(".") + " | " + NOT_DATA;
    for (const fails of [false, true]) {
      const config = full();
      const holder = path.slice(0, -1).reduce<Fields>((at, name) => at[name] as Fields, config);
      const value = holder[key];
      Object.defineProperty(holder, key, {
        enumerable: true, get() { reads++; if (fails) throw new Error("synthetic getter"); return value; },
      });
      assert.deepEqual(issuesOf(config), [expected], path.join("."));
    }
  }
  assert.equal(reads, 0);
});

test("each field is read once, so an answer that changes later has no effect", () => {
  const reads = new Map<string, number>();
  // From the second read on, every field would be markup.
  const shifting = (value: unknown, path: string): unknown => typeof value !== "object" || value === null ? value
    : new Proxy(value, {
      get() { throw new Error("synthetic get trap"); },
      getOwnPropertyDescriptor(target, key) {
        const name = path + "." + String(key), count = (reads.get(name) ?? 0) + 1;
        reads.set(name, count);
        const field = Reflect.getOwnPropertyDescriptor(target, key);
        return field && { ...field, value: count === 1 ? shifting(field.value, name) : "<b>later</b>" };
      },
    });
  assert.deepEqual(issuesOf(shifting(full(), "")), []);
  // Every field and element, plus the length of the four arrays.
  assert.equal(reads.size, pathsOf(full()).length + 4);
  assert.deepEqual([...reads].filter(([, count]) => count !== 1), []);
});

test("validation judges the data that the repository would store, not what a proxy shows", () => {
  const rows: readonly (readonly [string, string, unknown, unknown, string])[] = [
    ["identity", "name", "<b>Fake</b>", "Synthetic Project", MARKUP],
    ["authority", "creatorMintAuthority", "synthetic-wallet", "none", "expected none"],
    ["requiredDisclosures", "fees", false, true, "expected true"],
    ["supply", "ecosystemBps", 10_001, 0, "expected an integer in 0..10000"],
  ];
  for (const [section, field, stored, shown, message] of rows) {
    const config = changed(section, value => new Proxy({ ...value, [field]: stored }, {
      get: (target, key) => key === field ? shown : Reflect.get(target, key) as unknown,
    }));
    assert.equal((config[section] as Fields)[field], shown);
    assert.deepEqual(issuesOf(config), [`${section}.${field} | ${message}`]);
    const repo = new InMemoryRepository<{ readonly id: string }>(() => "2026-01-01T00:00:00.000Z");
    const record = repo.append({ id: "synthetic-project", ...config }, 0).value as unknown as Record<string, Fields>;
    assert.equal(record[section][field], stored);
  }
});

test("a read that fails is an issue at that place, never an exception or a pass", () => {
  const rows: readonly (readonly [string, string])[] = [
    ["identity", "identity | " + NOT_PLAIN], ["warnings", "warnings | " + NO_EVIDENCE],
    ["warnings.value", "warnings.value | " + NOT_DENSE], ["content", "content | " + NOT_DENSE],
    ["layout.sectionOrder", "layout.sectionOrder | " + BAD_ORDER], ["layout.hiddenSections", "layout.hiddenSections | " + BAD_HIDDEN],
    ["supply.team", "supply.team | expected none or linear team schedule"],
    ["supply.fixedSupply.asset", "supply.fixedSupply.asset | expected an identified asset"],
    ["path", "path.kind | expected curve or directPool"], ["path.poolId.value", "path.poolId.value | " + NOT_PLAIN],
    ["path.lpControl.value", "path.lpControl.value | expected a control, lock or burn reference"],
    ["path.poolId.evidence", "path.poolId.evidence | " + NOT_PLAIN],
  ];
  const fault = (): never => { throw new Error("synthetic trap"); };
  const revoked = (value: object): object => {
    const { proxy, revoke } = Proxy.revocable(value, {});
    revoke();
    return proxy;
  };
  const broken: readonly ((value: object) => object)[] = [
    value => new Proxy(value, { ownKeys: fault }), value => new Proxy(value, { getOwnPropertyDescriptor: fault }), revoked,
  ];
  for (const wrap of broken) {
    assert.deepEqual(issuesOf(wrap(full())), [" | " + NOT_PLAIN]);
    for (const [path, expected] of rows) assert.deepEqual(issuesOf(changed(path, wrap)), [expected], path);
  }
  // The tag was read before the fault, but a half-read object still counts as no object.
  const late = changed("path", value => new Proxy(value, {
    getOwnPropertyDescriptor: (target, key) => key === "migrationTime" ? fault() : Reflect.getOwnPropertyDescriptor(target, key),
  }));
  assert.deepEqual(issuesOf(late), ["path | " + NOT_PLAIN]);
});

test("cyclic, shared and endless extra data stays one issue and is read a bounded number of times", () => {
  const cyclic: Fields = {};
  cyclic.self = cyclic;
  assert.deepEqual(issuesOf({ ...full(), extra: cyclic }), ["extra | unexpected field"]);

  let reads = 0;
  const leaf = new Proxy({}, { ownKeys: target => { reads++; return Reflect.ownKeys(target); } });
  const wide = (below: unknown) => Array.from({ length: 50 }, () => below);
  assert.deepEqual(issuesOf({ ...full(), extra: wide(wide(leaf)) }), ["extra | unexpected field"]);
  assert.equal(reads, 1, "2500 references lead to one object");

  let made = 0;
  const endless = (): object => {
    made++;
    return new Proxy({}, {
      ownKeys: () => ["next"],
      getOwnPropertyDescriptor: () => ({ value: endless(), enumerable: true, configurable: true, writable: true }),
    });
  };
  assert.deepEqual(issuesOf({ ...full(), extra: endless() }), ["extra | unexpected field"]);
  // Levels two to four are read, and the object they find on level five is not.
  assert.equal(made, 4);
  // An object where the deepest text belongs is refused without a look inside.
  made = 0;
  const { path } = full();
  assert.deepEqual(issuesOf({ ...full(), path: { ...path, poolId: observed({ chain: endless(), address: "synthetic-pool" }) } }),
    ["path.poolId.value.chain | expected plain text"]);
  assert.equal(made, 1);
});

test("a value planted on Object.prototype never turns an accessor into data", () => {
  let reads = 0;
  const config = changed("identity", value => Object.defineProperty(value, "name", {
    enumerable: true, get() { reads++; return "Synthetic Project"; },
  }));
  let issues: string[];
  Object.defineProperty(Object.prototype, "value", { value: "Synthetic Project", configurable: true });
  try {
    issues = issuesOf(config);
  } finally {
    Reflect.deleteProperty(Object.prototype, "value");
  }
  assert.deepEqual(issues, ["identity.name | " + NOT_DATA]);
  assert.equal(reads, 0);
});

test("a pilot cap that changes between two reads cannot widen the team allocation", () => {
  const allocated = (allocationBps: number) => changed("supply.team", team => ({ ...team, allocationBps }));
  const pilot = policy.pilots[0];
  let reads = 0;
  // The first answer names a known pilot, and the next one would allow the whole supply.
  const next = () => reads++ === 0 ? 500 : 10_000;
  const getter = { ...pilot, get maxAllocationBps() { return next(); } };
  assert.deepEqual(issuesOf(allocated(10_000), { ...policy, pilots: [getter] }), ["supply.team | " + NO_PILOT]);
  assert.equal(reads, 0);
  const served = () => new Proxy({ ...pilot }, {
    get: (target, key) => key === "maxAllocationBps" ? next() : Reflect.get(target, key) as unknown,
    getOwnPropertyDescriptor: (target, key) => {
      const field = Reflect.getOwnPropertyDescriptor(target, key);
      return field && key === "maxAllocationBps" ? { ...field, value: next() } : field;
    },
  });
  assert.deepEqual(issuesOf(allocated(10_000), { ...policy, pilots: [served()] }), ["supply.team | " + NO_PILOT]);
  assert.equal(reads, 1);
  // The same proxy is a plain 500 bps pilot on its one read.
  reads = 0;
  assert.deepEqual(issuesOf(allocated(500), { ...policy, pilots: [served()] }), []);
  // An odd pilot neither spoils a good one beside it nor widens the cap.
  assert.deepEqual(issuesOf(allocated(500), { ...policy, pilots: [null, getter, pilot] }), []);
  assert.deepEqual(issuesOf(allocated(501), { ...policy, pilots: [null, getter, pilot] }), ["supply.team | " + NO_PILOT]);

  const fault = (): never => { throw new Error("synthetic trap"); };
  const unreadable = new Proxy({}, { get: fault, ownKeys: fault, getOwnPropertyDescriptor: fault, getPrototypeOf: fault });
  assert.deepEqual(issuesOf(allocated(500), unreadable), ["supply.team | " + NO_PILOT]);
  // Every needed field was read before the fault, but a half-read object never counts.
  const halfRead = (value: object) => new Proxy({ ...value, note: "synthetic" }, {
    getOwnPropertyDescriptor: (target, key) => key === "note" ? fault() : Reflect.getOwnPropertyDescriptor(target, key),
  });
  for (const half of [halfRead(policy), { ...policy, pilots: [halfRead(pilot)] }]) {
    assert.deepEqual(issuesOf(allocated(500), half), ["supply.team | " + NO_PILOT]);
  }
  // Without a team allocation there is no policy decision to make.
  assert.deepEqual(issuesOf(quickPreset(fixture), unreadable), []);
});

test("the preset audit names an accessor tag as invalid and a case without a line as unchecked", () => {
  let reads = 0;
  const report = auditProjectPresetMatrix({
    presets: [{ label: "accessor-kind", identity: fixture.identity, fixedSupply: fixture.fixedSupply }],
    wallets: [], wellFormedLines: [],
    malformedLines: [{ label: "no-line" } as RecordLineCase, { label: "refused", line: "{" }],
  }, {
    validateProjectConfig, walletVisibility, decodeFileRepositoryRecord,
    quickPreset: input => {
      const config = quickPreset(input);
      const path = Object.defineProperty({ ...config.path }, "kind", {
        enumerable: true, get() { reads++; throw new Error("synthetic getter"); },
      });
      return { ...config, path } as ProjectConfiguration;
    },
  });
  assert.deepEqual(report.findings, [
    { kind: "preset-invalid", label: "accessor-kind", detail: "path.kind: " + NOT_DATA },
    { kind: "malformed-unchecked", label: "no-line", detail: "line is not a string (undefined)" },
  ]);
  assert.deepEqual([report.verdict, report.counts.malformedLines, report.counts.rejectedMalformed, reads], ["fail", 2, 1, 0]);
});
