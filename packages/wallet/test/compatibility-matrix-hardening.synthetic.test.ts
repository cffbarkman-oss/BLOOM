import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_FEATURE_SETS,
  MATRIX_CHAINS,
  MATRIX_LIST_LIMIT,
  summarizeWalletCompatibilityMatrix,
  type ChoiceRefusal,
  type DescriptorFault,
  type FeatureSetFault,
  type MatrixOptions,
  type WalletCompatibilityMatrix,
  type WalletFeatureSet,
} from "../src/compatibility-matrix.js";
import { REQUIRED_FEATURES, selectWallet, type WalletCapabilities } from "../src/standard.js";

// Synthetic descriptors on devnet only. No keys, no signing, no network.
const ADDRESS = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const OTHER_ADDRESS = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const CHAIN = "solana:devnet";
const TRADE = DEFAULT_FEATURE_SETS[0] as WalletFeatureSet;
const SIGN_IN: WalletFeatureSet = { id: "sign-in", features: ["solana:signMessage"] };

/** Names every plain object answers to through its prototype. */
const PROTOTYPE_KEYS = ["__proto__", "constructor", "hasOwnProperty", "isPrototypeOf", "toString", "valueOf"];

function wallet(overrides: Partial<WalletCapabilities> = {}): WalletCapabilities {
  return {
    name: "Alpha",
    features: [...REQUIRED_FEATURES],
    accounts: [{ address: ADDRESS, chains: [CHAIN] }],
    ...overrides,
  };
}

/** Calls the matrix as untyped JavaScript would. */
function summarize(wallets: unknown, options?: unknown, chain: unknown = CHAIN): WalletCompatibilityMatrix {
  return summarizeWalletCompatibilityMatrix(wallets as unknown[], chain as string, options as MatrixOptions);
}

/** Runs a check while a prototype carries an extra enumerable key, then removes the key again. */
function withPolluted(prototype: object, key: string, value: unknown, check: () => void): void {
  assert.equal(Object.hasOwn(prototype, key), false);
  Object.defineProperty(prototype, key, { value, configurable: true, enumerable: true, writable: true });
  try {
    check();
  } finally {
    Reflect.deleteProperty(prototype, key);
  }
}

/** A list that reports the given length and, when filled, has an element everywhere. */
function lyingList(target: unknown[], length: unknown, filler?: unknown): { list: unknown[]; reads: () => number } {
  let reads = 0;
  const list = new Proxy(target, {
    get(inner, key, receiver) {
      if (key === "length") return length;
      if (typeof key === "string" && /^\d+$/.test(key)) {
        reads += 1;
        // Stops a reader that trusts the length, so a regression fails instead of hanging.
        if (reads > MATRIX_LIST_LIMIT * 2) throw new Error("the reported length was trusted");
        if (filler !== undefined) return filler;
      }
      return Reflect.get(inner, key, receiver);
    },
    getOwnPropertyDescriptor(inner, key) {
      if (filler !== undefined && typeof key === "string" && /^\d+$/.test(key)) {
        return { value: filler, configurable: true, enumerable: true, writable: true };
      }
      return Reflect.getOwnPropertyDescriptor(inner, key);
    },
  });
  return { list, reads: () => reads };
}

function revoked(target: object): unknown {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

test("prototype-key wallet names are ordinary names and match only themselves", () => {
  const list = PROTOTYPE_KEYS.map((name) => wallet({ name }));
  const matrix = summarize(list);
  assert.deepEqual(matrix.rows.map((row) => [row.name, row.fault, row.refusals]), PROTOTYPE_KEYS.map((name) => [name, null, []]));
  assert.deepEqual(matrix.ranking, selectWallet(list, CHAIN).map((ranked) => list.indexOf(ranked)));
  assert.equal(matrix.choices.length, PROTOTYPE_KEYS.length);

  for (const [index, name] of PROTOTYPE_KEYS.entries()) {
    const stored = { preferred: { name, address: ADDRESS } };
    const matched = summarize(list, stored);
    assert.deepEqual(matched.preference, { outcome: "matched", candidates: [index] });
    assert.equal(matched.ranking[0], index);
    // With no wallet of that exact name, the stored choice finds nothing at all.
    assert.deepEqual(summarize([wallet()], stored).preference, { outcome: "unmatched", candidates: [] });
  }
});

test("a prototype-key feature or column id passes only when a wallet lists it", () => {
  const plain = wallet({ name: "Plain" });
  for (const key of PROTOTYPE_KEYS) {
    const lists = wallet({ name: "Lists", features: [...REQUIRED_FEATURES, key] });
    const matrix = summarize([plain, lists], { featureSets: [{ id: key, features: [key] }] });
    assert.deepEqual(matrix.featureSets, [{ column: 0, id: key, status: "accepted", faults: [], features: [key] }]);
    assert.deepEqual(matrix.rows.map((row) => [row.cells[0]?.status, row.cells[0]?.missing]), [["fail", [key]], ["pass", []]]);
    assert.deepEqual(matrix.rows.map((row) => row.refusals), [["feature-set-unmet"], []]);
    assert.deepEqual(matrix.choices, [1]);
  }

  // Different prototype keys are different ids; the same one twice is still a duplicate.
  const columns = PROTOTYPE_KEYS.map((id) => ({ id, features: ["standard:connect"] }));
  assert.deepEqual(summarize([plain], { featureSets: columns }).refusals, []);
  const twice = summarize([plain], { featureSets: [...columns, columns[0]] });
  assert.deepEqual(twice.featureSets.filter((set) => set.status === "refused").map((set) => [set.column, set.id, set.faults]), [
    [0, "__proto__", ["id-duplicate"]],
    [PROTOTYPE_KEYS.length, "__proto__", ["id-duplicate"]],
  ]);
  assert.deepEqual(twice.choices, []);
});

test("prototype-key and near-miss chains are outside the scope", () => {
  for (const chain of [...PROTOTYPE_KEYS, "0", "length", "includes", " solana:devnet", "solana:devnet ", "SOLANA:DEVNET"]) {
    const matrix = summarize([wallet({ accounts: [{ address: ADDRESS, chains: [chain] }] }), wallet()], {}, chain);
    assert.deepEqual(matrix.chain, { value: chain, status: "outside-scope" });
    assert.deepEqual(matrix.refusals, ["chain-outside-matrix-scope"]);
    // Only the wallet that lists the text is ranked, and even that one is not offered.
    assert.deepEqual(matrix.ranking, [0]);
    assert.deepEqual(matrix.choices, []);
  }
  for (const chain of [undefined, null, 0, ["solana:devnet"], new String(CHAIN), { toString: () => CHAIN }]) {
    const matrix = summarizeWalletCompatibilityMatrix([wallet()], chain as unknown as string);
    assert.deepEqual(matrix.chain, { value: null, status: "not-named" });
    assert.deepEqual(matrix.refusals, ["chain-not-named"]);
    assert.deepEqual(matrix.choices, []);
  }
});

test("inherited descriptor fields count as missing", () => {
  const whole = wallet();
  const account = whole.accounts[0] as object;
  const inherits = (field: keyof WalletCapabilities): unknown => {
    const own: Partial<WalletCapabilities> = { ...whole };
    delete own[field];
    return Object.assign(Object.create({ [field]: whole[field] }) as object, own);
  };
  // JSON makes "__proto__" an own key, which Object.assign then copies onto the prototype.
  const smuggled = Object.assign({}, JSON.parse(JSON.stringify({ p: whole }).replace('"p"', '"__proto__"')) as object);
  assert.equal((smuggled as WalletCapabilities).name, "Alpha");
  class GetterWallet {
    get name(): string { return "Getter"; }
    get features(): string[] { return [...REQUIRED_FEATURES]; }
    get accounts(): WalletCapabilities["accounts"] { return [{ address: ADDRESS, chains: [CHAIN] }]; }
  }

  const cases: [unknown, DescriptorFault][] = [
    [Object.create(whole), "name-not-a-string"],
    [smuggled, "name-not-a-string"],
    [new GetterWallet(), "name-not-a-string"],
    [inherits("name"), "name-not-a-string"],
    [inherits("features"), "features-not-a-list"],
    [inherits("accounts"), "accounts-not-a-list"],
    [wallet({ accounts: [Object.create(account)] }), "address-not-a-string"],
    [wallet({ accounts: [Object.assign(Object.create({ chains: [CHAIN] }) as object, { address: ADDRESS }) as never] }), "chains-not-a-list"],
  ];
  const matrix = summarize([...cases.map(([value]) => value), whole]);
  assert.deepEqual(matrix.rows.map((row) => row.fault), [...cases.map(([, fault]) => fault), null]);
  assert.deepEqual(matrix.ranking, [cases.length]);
  assert.deepEqual(matrix.choices, [cases.length]);

  // Once mapped to a plain descriptor, the same wallet is an ordinary candidate.
  const { name, features, accounts } = new GetterWallet();
  assert.deepEqual(summarize([{ name, features, accounts }]).choices, [0]);
  // A descriptor with no prototype has only own fields, so it reads as usual.
  assert.deepEqual(summarize([Object.assign(Object.create(null) as object, whole)]).choices, [0]);
});

test("a polluted prototype supplies no descriptor, element, column or stored choice", () => {
  const whole = wallet();
  for (const [field, fault] of [
    ["name", "name-not-a-string"], ["features", "features-not-a-list"], ["accounts", "accounts-not-a-list"],
  ] as const) {
    const partial: Partial<WalletCapabilities> = { ...whole };
    delete partial[field];
    withPolluted(Object.prototype, field, whole[field], () => {
      assert.equal((partial as WalletCapabilities)[field], whole[field]);
      assert.equal(summarize([partial]).rows[0]?.fault, fault);
    });
  }

  // The hole at 4 reads as a string through the prototype, yet the list itself does not hold it.
  const holed: string[] = [...REQUIRED_FEATURES];
  holed[5] = "solana:signIn";
  withPolluted(Array.prototype, "4", "solana:signMessage", () => {
    assert.equal(holed[4], "solana:signMessage");
    assert.equal(summarize([wallet({ features: holed })]).rows[0]?.fault, "feature-not-a-string");
  });

  withPolluted(Object.prototype, "featureSets", [], () => {
    for (const options of [undefined, {}]) {
      const matrix = summarize([whole], options);
      assert.deepEqual(matrix.refusals, ["feature-sets-malformed"]);
      assert.deepEqual(matrix.choices, []);
    }
    // An own option from the caller still counts.
    assert.deepEqual(summarize([whole], { featureSets: [TRADE] }).choices, [0]);
  });

  const impostor = wallet({ name: "Zeta" });
  withPolluted(Object.prototype, "preferred", { name: "Zeta", address: ADDRESS }, () => {
    const matrix = summarize([whole, impostor]);
    assert.deepEqual(matrix.preference, { outcome: "malformed", candidates: [] });
    assert.deepEqual(matrix.ranking, [0, 1]);
  });
  // Half a stored choice stays malformed, even when the prototype holds the other half.
  for (const [field, value, half] of [["address", ADDRESS, { name: "Zeta" }], ["name", "Zeta", { address: ADDRESS }]] as const) {
    withPolluted(Object.prototype, field, value, () => {
      const matrix = summarize([whole, impostor], { preferred: half });
      assert.deepEqual(matrix.preference, { outcome: "malformed", candidates: [] });
      assert.deepEqual(matrix.ranking, [0, 1]);
    });
  }
});

test("an unreadable wallet list is refused rather than read as empty", () => {
  const values: unknown[] = [
    undefined, null, true, 3, "ab", {}, { length: 1, 0: wallet() }, new Set([wallet()]), () => [wallet()],
    revoked([wallet()]),
    ...[NaN, Infinity, -1, 0.5, "1", null, undefined].map((length) => lyingList([wallet()], length).list),
  ];
  for (const value of values) {
    assert.deepEqual(summarize(value), {
      chain: { value: CHAIN, status: "in-scope" },
      featureSets: [{ column: 0, id: "bark-trade", status: "accepted", faults: [], features: [...REQUIRED_FEATURES] }],
      refusals: ["wallet-list-malformed"],
      rows: [],
      ranking: [],
      choices: [],
      preference: { outcome: "none", candidates: [] },
      totals: { wallets: 0, malformed: 0, invalid: 0, ranked: 0, choosable: 0 },
    });
  }
  assert.deepEqual(summarize([]).refusals, []);
});

test("holes and throwing elements in the wallet list are malformed rows", () => {
  const list: unknown[] = [];
  list[1] = wallet();
  list[3] = wallet({ name: "Beta" });
  Object.defineProperty(list, 2, { get() { throw new Error("hostile element"); }, enumerable: true, configurable: true });
  const matrix = summarize(list, { preferred: { name: "Beta", address: ADDRESS } });

  assert.deepEqual(matrix.rows.map((row) => [row.index, row.fault]), [[0, "not-an-object"], [1, null], [2, "unreadable"], [3, null]]);
  assert.deepEqual(matrix.rows[0]?.refusals, ["descriptor-malformed"]);
  // The fault stays with its own row: the stored choice still moves the honest wallet up.
  assert.deepEqual(matrix.preference, { outcome: "matched", candidates: [3] });
  assert.deepEqual(matrix.choices, [3, 1]);
  assert.deepEqual(matrix.totals, { wallets: 4, malformed: 2, invalid: 0, ranked: 2, choosable: 2 });
  assert.deepEqual(summarize(new Array(3)).rows.map((row) => row.fault), ["not-an-object", "not-an-object", "not-an-object"]);
});

test("malformed options leave nothing to choose and say so", () => {
  for (const options of [null, false, 3, "ab", [], [TRADE], () => ({}), revoked({})]) {
    const matrix = summarize([wallet(), null], options);
    assert.deepEqual(matrix.refusals, ["options-malformed"]);
    assert.deepEqual(matrix.featureSets, []);
    assert.deepEqual(matrix.preference, { outcome: "malformed", candidates: [] });
    assert.deepEqual(matrix.rows.map((row) => [row.cells, row.rank, row.refusals]), [
      [[], 0, ["options-malformed"]],
      [[], null, ["descriptor-malformed", "options-malformed"]],
    ]);
    assert.deepEqual(matrix.choices, []);
  }
  // Omitted and undefined options still mean the default column and no stored choice.
  for (const options of [undefined, {}, { featureSets: undefined, preferred: undefined }]) {
    assert.deepEqual(summarize([wallet()], options), summarizeWalletCompatibilityMatrix([wallet()], CHAIN));
  }
});

test("a malformed column list is refused and never becomes the default", () => {
  const quiet = wallet();
  const throwing = { get featureSets(): never { throw new Error("hostile getter"); } };
  // The caller asked for a column that this wallet fails, through a prototype.
  const inherited = Object.create({ featureSets: [SIGN_IN] }) as object;
  const values: unknown[] = [
    ...[null, false, 3, "ab", {}, TRADE, new Set([TRADE]), revoked([TRADE])].map((featureSets) => ({ featureSets })),
    ...[NaN, Infinity, -1, 0.5, "1"].map((length) => ({ featureSets: lyingList([SIGN_IN], length).list })),
    throwing,
    inherited,
  ];
  for (const options of values) {
    const matrix = summarize([quiet], options);
    assert.deepEqual(matrix.refusals, ["feature-sets-malformed"]);
    assert.deepEqual(matrix.featureSets, []);
    assert.deepEqual(matrix.rows[0]?.refusals, ["feature-sets-malformed"]);
    assert.equal(matrix.preference.outcome, "none");
    assert.deepEqual(matrix.ranking, [0]);
    assert.deepEqual(matrix.choices, []);
  }
  // The column list and the stored choice fail independently.
  const mixed = summarize([wallet({ name: "Aaa" }), quiet], { featureSets: null, preferred: { name: "Alpha", address: ADDRESS } });
  assert.deepEqual(mixed.preference, { outcome: "matched", candidates: [1] });
  assert.deepEqual(mixed.ranking, [1, 0]);
  assert.deepEqual(mixed.choices, []);
});

test("a hole or inherited field in the column list keeps its refused column", () => {
  const holed: unknown[] = [TRADE];
  holed[2] = SIGN_IN;
  const noisy = wallet({ features: [...REQUIRED_FEATURES, "solana:signMessage"] });
  const matrix = summarize([noisy], { featureSets: holed });
  assert.deepEqual(matrix.featureSets.map((set) => [set.column, set.id, set.faults]), [
    [0, "bark-trade", []], [1, null, ["not-an-object"]], [2, "sign-in", []],
  ]);
  assert.deepEqual(matrix.rows[0]?.cells.map((cell) => [cell.column, cell.status]), [[0, "pass"], [1, "not-evaluated"], [2, "pass"]]);
  assert.deepEqual(matrix.refusals, ["feature-set-refused"]);
  assert.deepEqual(matrix.choices, []);

  const cases: [unknown, string | null, FeatureSetFault][] = [
    [Object.create(SIGN_IN), null, "id-missing"],
    [Object.assign(Object.create({ features: SIGN_IN.features }) as object, { id: "half" }), "half", "features-not-a-list"],
    [{ id: "sparse", features: new Array(1) }, "sparse", "feature-invalid"],
    [{ id: "long", features: new Array(MATRIX_LIST_LIMIT + 1).fill("standard:connect") }, "long", "list-length-invalid"],
    [{ id: "lying", features: lyingList(["x:y"], NaN).list }, "lying", "list-length-invalid"],
  ];
  for (const [set, id, fault] of cases) {
    const refused = summarize([noisy], { featureSets: [set] });
    assert.deepEqual(refused.featureSets, [{ column: 0, id, status: "refused", faults: [fault], features: [] }]);
    assert.deepEqual(refused.choices, []);
  }
});

test("a column list over the limit is refused without being walked", () => {
  assert.equal(MATRIX_LIST_LIMIT, 1_000);
  for (const length of [MATRIX_LIST_LIMIT + 1, 2 ** 32, Number.MAX_SAFE_INTEGER]) {
    const columns = lyingList([], length, TRADE);
    const matrix = summarize([wallet()], { featureSets: columns.list });
    assert.deepEqual(matrix.refusals, ["feature-sets-malformed"]);
    assert.deepEqual(matrix.featureSets, []);
    assert.deepEqual(matrix.choices, []);
    assert.equal(columns.reads(), 0);
  }
  // Exactly at the limit, every column is still evaluated.
  const full = Array.from({ length: MATRIX_LIST_LIMIT }, (_, id) => ({ id: "set-" + id, features: ["standard:connect"] }));
  const matrix = summarize([wallet()], { featureSets: full });
  assert.equal(matrix.rows[0]?.cells.length, MATRIX_LIST_LIMIT);
  assert.deepEqual(matrix.refusals, []);
  assert.deepEqual(matrix.choices, [0]);
});

test("a list inside a descriptor is measured before it is walked", () => {
  const account = { address: ADDRESS, chains: [CHAIN] };
  const honest = wallet({ name: "Honest" });
  for (const length of [Infinity, NaN, -1, 1.5, "4", null, MATRIX_LIST_LIMIT + 1, 2 ** 53]) {
    const features = lyingList([], length, "solana:signTransaction");
    const accounts = lyingList([], length, account);
    const chains = lyingList([], length, CHAIN);
    const matrix = summarize([
      { ...honest, features: features.list },
      { ...honest, accounts: accounts.list },
      { ...honest, accounts: [{ address: ADDRESS, chains: chains.list }] },
      honest,
    ]);
    assert.deepEqual(matrix.rows.map((row) => row.fault), ["list-length-invalid", "list-length-invalid", "list-length-invalid", null]);
    assert.deepEqual([features.reads(), accounts.reads(), chains.reads()], [0, 0, 0]);
    assert.deepEqual(matrix.choices, [3]);
  }

  // The limit is inclusive for each list, and one entry more is refused.
  const accountsOf = (count: number): WalletCapabilities => wallet({ accounts: new Array<typeof account>(count).fill(account) });
  const featuresOf = (count: number): WalletCapabilities =>
    wallet({ features: [...REQUIRED_FEATURES, ...new Array<string>(count - REQUIRED_FEATURES.length).fill("x:other")] });
  const sized = summarize([
    accountsOf(MATRIX_LIST_LIMIT), featuresOf(MATRIX_LIST_LIMIT), accountsOf(MATRIX_LIST_LIMIT + 1), featuresOf(MATRIX_LIST_LIMIT + 1),
  ]);
  assert.deepEqual(sized.rows.map((row) => row.fault), [null, null, "list-length-invalid", "list-length-invalid"]);
  assert.equal(sized.rows[0]?.cells[0]?.usableAddresses.length, MATRIX_LIST_LIMIT);
  assert.deepEqual(sized.choices, [0, 1]);

  // The wallet list itself has no limit, so many hostile rows cannot remove an honest one.
  const crowded = summarize([...new Array<null>(MATRIX_LIST_LIMIT + 1).fill(null), honest]);
  assert.deepEqual(crowded.refusals, []);
  assert.deepEqual(crowded.choices, [MATRIX_LIST_LIMIT + 1]);
});

test("every field is read exactly once", () => {
  const reads: string[] = [];
  const watch = <T extends object>(label: string, target: T): T => new Proxy(target, {
    get(inner, key, receiver) {
      if (typeof key === "string") reads.push(label + "." + key);
      return Reflect.get(inner, key, receiver) as unknown;
    },
  });
  const account = watch("account", { address: ADDRESS, chains: [CHAIN] });
  const candidate = watch("wallet", wallet({ accounts: [account] }));
  const options = watch("options", {
    featureSets: watch("sets", [watch("set", { id: "only", features: ["standard:connect"] })]),
    preferred: watch("stored", { name: "Alpha", address: ADDRESS }),
  });
  const matrix = summarize(watch("list", [candidate]), options);
  assert.deepEqual(matrix.preference, { outcome: "matched", candidates: [0] });
  assert.deepEqual(matrix.choices, [0]);
  assert.deepEqual([...reads].sort(), [
    "account.address", "account.chains", "list.0", "list.length", "options.featureSets", "options.preferred",
    "set.features", "set.id", "sets.0", "sets.length", "stored.address", "stored.name",
    "wallet.accounts", "wallet.features", "wallet.name",
  ]);
});

test("the default column holds even when the shared requirements are emptied", () => {
  const shared = REQUIRED_FEATURES as unknown as string[];
  const kept = [...shared];
  assert.notEqual(TRADE.features, REQUIRED_FEATURES);
  assert.equal(Object.isFrozen(TRADE.features), true);
  assert.throws(() => (TRADE.features as string[]).pop(), TypeError);

  const useless = wallet({ features: ["x:nothing"] });
  shared.length = 0;
  try {
    // The bare check now accepts a wallet that cannot sign at all.
    assert.equal(selectWallet([useless], CHAIN).length, 1);
    const matrix = summarize([useless]);
    assert.deepEqual(matrix.rows[0]?.cells[0]?.missing, kept);
    assert.deepEqual(matrix.rows[0]?.refusals, ["feature-set-unmet"]);
    assert.deepEqual(matrix.choices, []);
  } finally {
    shared.push(...kept);
  }
  assert.deepEqual([...REQUIRED_FEATURES], kept);
});

test("reordering the wallets reorders only the rows that tie", () => {
  const rich = wallet({ name: "Rich", features: [...REQUIRED_FEATURES, "solana:signMessage"] });
  const tieA = wallet({ name: "Twin" });
  const tieB = wallet({ name: "Twin", accounts: [{ address: OTHER_ADDRESS, chains: [CHAIN] }] });
  const unsigned = wallet({ name: "Unsigned", features: ["standard:connect"] });
  const unnamed = wallet({ name: " " });
  const broken = { name: "Broken", features: "standard:connect", accounts: [] };
  const all: unknown[] = [rich, tieA, tieB, unsigned, unnamed, broken];
  const options = { preferred: { name: "Twin", address: OTHER_ADDRESS }, featureSets: [TRADE, { id: "connect", features: ["standard:connect"] }] };
  /** Each wallet's row without its two positions, in the order of the first list. */
  const facts = (list: unknown[], matrix: WalletCompatibilityMatrix): unknown[] => all.map((value) => {
    const row = matrix.rows[list.indexOf(value)];
    return { ...row, index: null, rank: null };
  });

  const orders = permutations(all);
  assert.equal(orders.length, 720);
  const expected = facts(all, summarize(all, options));
  for (const list of orders) {
    const at = (value: unknown): number => list.indexOf(value);
    // Without a stored choice, the twins keep their input order and nothing else moves.
    const twins = at(tieA) < at(tieB) ? [tieA, tieB] : [tieB, tieA];
    const plain = summarize(list);
    assert.deepEqual(plain.ranking, [rich, unnamed, ...twins].map(at));
    assert.deepEqual(plain.choices, [rich, ...twins].map(at));

    // A stored choice that names one twin settles the tie, so the whole order is fixed.
    const stored = summarize(list, options);
    assert.deepEqual(facts(list, stored), expected);
    assert.deepEqual(stored.ranking, [tieB, rich, unnamed, tieA].map(at));
    assert.deepEqual(stored.choices, [tieB, rich, tieA].map(at));
    assert.deepEqual(stored.preference, { outcome: "matched", candidates: [at(tieB)] });
    assert.deepEqual(stored.totals, { wallets: 6, malformed: 1, invalid: 1, ranked: 4, choosable: 3 });
  }
});

test("reordering the columns changes no refusal, ranking or choice", () => {
  const list = [wallet({ name: "Quiet" }), wallet({ name: "Loud", features: [...REQUIRED_FEATURES, "solana:signMessage"] }), null];
  const good = [TRADE, SIGN_IN, { id: "connect", features: ["standard:connect"] }];
  const bad = [TRADE, { id: "dup", features: ["x:y"] }, { id: "dup", features: [] }, null];
  const expectations: [unknown[], ChoiceRefusal[], ChoiceRefusal[][], number[]][] = [
    [good, [], [["feature-set-unmet"], [], ["descriptor-malformed"]], [1]],
    [bad, ["feature-set-refused"], [["feature-set-refused"], ["feature-set-refused"], ["descriptor-malformed", "feature-set-refused"]], []],
  ];
  for (const [sets, shared, refusals, choices] of expectations) {
    const statuses = new Map(summarize(list, { featureSets: sets }).featureSets.map((set) => [sets[set.column], [set.id, set.status, set.faults]]));
    for (const featureSets of permutations(sets)) {
      const matrix = summarize(list, { featureSets });
      assert.deepEqual(matrix.refusals, shared);
      assert.deepEqual(matrix.rows.map((row) => row.refusals), refusals);
      assert.deepEqual(matrix.ranking, [1, 0]);
      assert.deepEqual(matrix.choices, choices);
      for (const set of matrix.featureSets) {
        assert.deepEqual([set.id, set.status, set.faults], statuses.get(featureSets[set.column]));
      }
    }
  }
});

test("names that collate alike tie, but a stored choice needs the exact name", () => {
  const composed = wallet({ name: "Caf\u00e9" });
  const decomposed = wallet({ name: "Cafe\u0301" });
  const padded = wallet({ name: "Caf\u00e9\u200b" });
  assert.equal(composed.name.localeCompare(decomposed.name), 0);
  assert.equal(composed.name.localeCompare(padded.name), 0);
  for (const list of permutations([composed, decomposed, padded])) {
    // All three look the same to a user, so each stays a row of its own in input order.
    assert.deepEqual(summarize(list).ranking, [0, 1, 2]);
    for (const target of list) {
      const matrix = summarize(list, { preferred: { name: target.name, address: ADDRESS } });
      assert.deepEqual(matrix.preference, { outcome: "matched", candidates: [list.indexOf(target)] });
      assert.equal(matrix.ranking[0], list.indexOf(target));
    }
  }
});

test("no combination of malformed arguments throws or breaks the refusal rules", () => {
  // The documented order; every shared code comes after every code of a single row.
  const order: ChoiceRefusal[] = [
    "descriptor-malformed", "descriptor-invalid", "missing-required-features", "no-usable-account", "not-ranked",
    "feature-set-unmet", "wallet-list-malformed", "options-malformed", "feature-sets-malformed", "feature-set-refused",
    "chain-not-named", "chain-outside-matrix-scope",
  ];
  const throwing = new Proxy({}, { get() { throw new Error("get"); }, has() { throw new Error("has"); }, getOwnPropertyDescriptor() { throw new Error("own"); } });
  const junk: unknown[] = [undefined, null, 0, "x", Symbol("x"), 1n, [], {}, () => 0, new Array(2), new Date(0), throwing, revoked([]), revoked({})];
  const lists: unknown[] = [...junk, junk, [wallet(), ...junk], junk.map((features) => ({ ...wallet(), features })),
    junk.map((accounts) => ({ ...wallet(), accounts })), junk.map((chains) => wallet({ accounts: [{ address: ADDRESS, chains } as never] }))];
  const optionList: unknown[] = [...junk, ...junk.map((featureSets) => ({ featureSets })), { featureSets: junk },
    { featureSets: junk.map((features, id) => ({ id: "set-" + id, features })) }, ...junk.map((preferred) => ({ preferred }))];
  const seen = new Set<ChoiceRefusal>();
  let offered = 0;
  for (const list of lists) {
    for (const options of optionList) {
      for (const chain of [CHAIN, "solana:mainnet", "__proto__", "", ...junk]) {
        const matrix = summarizeWalletCompatibilityMatrix(list as unknown[], chain as string, options as MatrixOptions);
        for (const row of matrix.rows) {
          assert.equal(row.choosable, row.refusals.length === 0);
          assert.equal(row.fault !== null, row.refusals[0] === "descriptor-malformed");
          assert.equal(row.cells.length, matrix.featureSets.length);
          const places = row.refusals.map((code) => order.indexOf(code));
          assert.equal(places.every((place, i) => place > (places[i - 1] ?? -1)), true);
          assert.deepEqual(row.refusals.slice(row.refusals.length - matrix.refusals.length), matrix.refusals);
          for (const code of row.refusals) seen.add(code);
        }
        for (const code of matrix.refusals) seen.add(code);
        assert.deepEqual(matrix.choices, matrix.ranking.filter((index) => matrix.rows[index]?.choosable));
        if (matrix.refusals.length > 0) assert.deepEqual(matrix.choices, []);
        if (matrix.choices.length > 0) assert.equal(MATRIX_CHAINS.includes(matrix.chain.value ?? ""), true);
        offered += matrix.choices.length;
      }
    }
  }
  // The sweep reaches both an offer and each shared refusal, so the rules above were exercised.
  assert.equal(offered > 0, true);
  for (const code of order.slice(order.indexOf("wallet-list-malformed"))) assert.equal(seen.has(code), true, code);
});
