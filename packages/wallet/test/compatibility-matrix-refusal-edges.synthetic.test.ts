import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_FEATURE_SETS,
  MATRIX_CHAINS,
  MATRIX_LIST_LIMIT,
  summarizeWalletCompatibilityMatrix,
  type CellReason,
  type ChoiceRefusal,
  type DescriptorFault,
  type FeatureSetFault,
  type MatrixCell,
  type MatrixFeatureSet,
  type MatrixOptions,
  type MatrixRow,
  type PreferenceOutcome,
  type WalletCompatibilityMatrix,
  type WalletFeatureSet,
} from "../src/compatibility-matrix.js";

// These tests pin which code wins when several things are wrong at once, and what happens at the
// list limit.
// The two sibling files cover each fault alone, prototype pollution and lists that lie about length.
// Synthetic descriptors only: no keys, no signing, no network. The trade list is a literal, so an
// edit to the production requirements cannot move the expectations with it.
const DEV = "solana:devnet";
const LOCAL = "solana:localnet";
const MAINNET = "solana:mainnet";
const TRADE = ["standard:connect", "standard:disconnect", "standard:events", "solana:signTransaction"];
const MESSAGE = "solana:signMessage";
const FIRST = "1".repeat(31) + "2";
const SECOND = "1".repeat(31) + "3";
const TRADE_SET: WalletFeatureSet = { id: "trade", features: TRADE };

// Every code of each union. A new code does not compile until it is added here, and then a test
// below has to produce it.
const DESCRIPTOR_FAULTS: Record<DescriptorFault, true> = {
  "not-an-object": true, "unreadable": true, "list-length-invalid": true, "name-not-a-string": true,
  "features-not-a-list": true, "feature-not-a-string": true, "accounts-not-a-list": true,
  "account-not-an-object": true, "address-not-a-string": true, "chains-not-a-list": true, "chain-not-a-string": true,
};
const FEATURE_SET_FAULTS: Record<FeatureSetFault, true> = {
  "not-an-object": true, "unreadable": true, "list-length-invalid": true, "id-missing": true,
  "features-not-a-list": true, "feature-invalid": true, "features-empty": true, "id-duplicate": true,
};
const CELL_REASONS: Record<CellReason, true> = {
  "descriptor-malformed": true, "feature-set-refused": true, "missing-features": true, "no-usable-account": true,
};
const PREFERENCE_OUTCOMES: Record<PreferenceOutcome, true> = {
  none: true, malformed: true, matched: true, ambiguous: true, unmatched: true,
};
// "not-ranked" is left out. It guards against selectWallet and checkCompatibility disagreeing, which
// no input can cause today.
const CHOICE_REFUSALS: Record<Exclude<ChoiceRefusal, "not-ranked">, true> = {
  "descriptor-malformed": true, "descriptor-invalid": true, "missing-required-features": true,
  "no-usable-account": true, "feature-set-unmet": true, "wallet-list-malformed": true, "options-malformed": true,
  "feature-sets-malformed": true, "feature-set-refused": true, "chain-not-named": true, "chain-outside-matrix-scope": true,
};

interface Descriptor { name: string; features: string[]; accounts: { address: string; chains: string[] }[] }

function wallet(overrides: Partial<Descriptor> = {}, chain = DEV): Descriptor {
  return { name: "Usual", features: [...TRADE], accounts: [{ address: FIRST, chains: [chain] }], ...overrides };
}

/** Calls the matrix as untyped code would, twice, so each expectation also proves a repeatable answer. */
function summarize(wallets: unknown, options?: unknown, chain: unknown = DEV): WalletCompatibilityMatrix {
  const run = (): WalletCompatibilityMatrix =>
    summarizeWalletCompatibilityMatrix(wallets as unknown[], chain as string, options as MatrixOptions);
  const matrix = run();
  assert.deepEqual(run(), matrix);
  return matrix;
}

/** A real list of the given size, with its last entry set apart. */
function sized(count: number, filler: unknown, last: unknown = filler): unknown[] {
  const list = new Array<unknown>(count).fill(filler);
  list[count - 1] = last;
  return list;
}

function revoked(target: object): unknown {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

/** One state of a field: what it holds, or a getter that throws, with the fault it causes alone. */
interface FieldState<Fault> { fault: Fault | null; field: PropertyDescriptor }

function holds<Fault>(value: unknown, fault: Fault | null = null): FieldState<Fault> {
  return { fault, field: { value, enumerable: true } };
}

const THROWS: FieldState<"unreadable"> = {
  fault: "unreadable",
  field: { get(): never { throw new Error("hostile getter"); }, enumerable: true },
};

function refusedCell(column: number, reason: CellReason): MatrixCell {
  return { column, status: "not-evaluated", missing: [], usableAddresses: [], warnings: [], reasons: [reason] };
}

function sameCodes(seen: Iterable<string>, every: Record<string, true>): void {
  assert.deepEqual([...new Set(seen)].sort(), Object.keys(every).sort());
}

test("neither the chain scope nor the default column can be widened at run time", () => {
  const chains = MATRIX_CHAINS as string[];
  const sets = DEFAULT_FEATURE_SETS as WalletFeatureSet[];
  const [column] = sets;
  assert.ok(column);
  const features = column.features as string[];
  const changes: (() => unknown)[] = [
    () => chains.push(MAINNET),
    () => { chains[0] = MAINNET; },
    () => { chains.length = 0; },
    () => sets.push({ id: "extra", features: [MESSAGE] }),
    () => sets.pop(),
    () => { sets[0] = { id: "bark-trade", features: ["standard:connect"] }; },
    () => { column.id = "renamed"; },
    () => { column.features = []; },
    () => features.pop(),
    () => { features[3] = "standard:connect"; },
  ];
  for (const change of changes) assert.throws(change, TypeError);

  assert.deepEqual(MATRIX_CHAINS, [DEV, LOCAL]);
  assert.deepEqual(DEFAULT_FEATURE_SETS, [{ id: "bark-trade", features: TRADE }]);
  const outside = summarize([wallet({}, MAINNET)], undefined, MAINNET);
  assert.deepEqual(outside.chain, { value: MAINNET, status: "outside-scope" });
  assert.deepEqual(outside.choices, []);
});

test("each matrix chain judges the same wallets by their accounts on that chain alone", () => {
  assert.equal(MATRIX_CHAINS.length, 2);
  for (const chain of MATRIX_CHAINS) {
    const other = chain === DEV ? LOCAL : DEV;
    const list = [wallet({}, chain), wallet({ name: "Elsewhere" }, other), { ...wallet({}, chain), accounts: null }];
    const preferred = { name: "Usual", address: FIRST };
    const here = summarize(list, { preferred }, chain);
    assert.deepEqual(here.chain, { value: chain, status: "in-scope" });
    assert.deepEqual(here.featureSets, [{ column: 0, id: "bark-trade", status: "accepted", faults: [], features: TRADE }]);
    assert.deepEqual(here.rows.map((row) => row.cells.map((cell) => cell.status)), [["pass"], ["fail"], ["not-evaluated"]]);
    assert.deepEqual(here.rows.map((row) => row.refusals), [[], ["no-usable-account", "feature-set-unmet"], ["descriptor-malformed"]]);
    assert.deepEqual(here.choices, [0]);
    assert.deepEqual(here.preference, { outcome: "matched", candidates: [0] });
    assert.deepEqual(here.totals, { wallets: 3, malformed: 1, invalid: 0, ranked: 1, choosable: 1 });

    // On the other chain the answers swap, and the stored choice has no usable account there.
    const there = summarize(list, { preferred }, other);
    assert.deepEqual(there.choices, [1]);
    assert.deepEqual(there.preference, { outcome: "unmatched", candidates: [] });

    // One refused column stops every offer. The facts about the good column stay readable.
    const refused = summarize(list, { featureSets: [TRADE_SET, null], preferred }, chain);
    assert.equal(refused.chain.status, "in-scope");
    assert.deepEqual(refused.featureSets.map((set) => set.status), ["accepted", "refused"]);
    assert.deepEqual(refused.rows[0]?.cells.map((cell) => cell.status), ["pass", "not-evaluated"]);
    assert.deepEqual(refused.ranking, [0]);
    assert.deepEqual(refused.choices, []);
  }
});

test("the first descriptor fault in field order hides every later one", () => {
  const long = sized(MATRIX_LIST_LIMIT + 1, null);
  const names: FieldState<DescriptorFault>[] = [holds("Usual"), holds(7, "name-not-a-string"), THROWS];
  const features: FieldState<DescriptorFault>[] = [
    holds(TRADE), holds("solana:signTransaction", "features-not-a-list"), holds(long, "list-length-invalid"),
    holds([...TRADE, null], "feature-not-a-string"), THROWS,
  ];
  const addresses: FieldState<DescriptorFault>[] = [holds(FIRST), holds(7, "address-not-a-string"), THROWS];
  const chains: FieldState<DescriptorFault>[] = [
    holds([DEV]), holds(DEV, "chains-not-a-list"), holds(long, "list-length-invalid"),
    holds([DEV, null], "chain-not-a-string"), THROWS,
  ];

  // Every pair of address and chains, read as the only account, after a good one and before a bad one.
  const single = [holds<DescriptorFault>(null, "account-not-an-object"), ...addresses.flatMap((address) => chains.map((list) =>
    holds(Object.defineProperties({}, { address: address.field, chains: list.field }), address.fault ?? list.fault)))];
  const good = { address: FIRST, chains: [DEV] };
  const accounts: FieldState<DescriptorFault>[] = [
    holds({ 0: good, length: 1 }, "accounts-not-a-list"), holds(long, "list-length-invalid"), THROWS,
    ...single.flatMap(({ fault, field }) => [
      holds([field.value], fault),
      holds([good, field.value], fault),
      holds([field.value, null], fault ?? "account-not-an-object"),
    ]),
  ];

  const cases: { fault: DescriptorFault | null; value: unknown }[] = names.flatMap((name) =>
    features.flatMap((list) => accounts.map((account) => ({
      fault: name.fault ?? list.fault ?? account.fault,
      value: Object.defineProperties({}, { name: name.field, features: list.field, accounts: account.field }),
    }))));
  assert.equal(cases.length, 3 * 5 * (3 + 16 * 3));
  cases.push({ fault: "not-an-object", value: undefined });

  const matrix = summarize(cases.map(({ value }) => value));
  const readable = cases.flatMap(({ fault }, index) => fault === null ? [index] : []);
  assert.equal(readable.length, 2);
  for (const [index, { fault }] of cases.entries()) {
    if (fault === null) continue;
    const expected: MatrixRow = {
      index, name: null, fault, validation: [], cells: [refusedCell(0, "descriptor-malformed")],
      rank: null, choosable: false, refusals: ["descriptor-malformed"],
    };
    assert.deepEqual(matrix.rows[index], expected);
  }
  assert.deepEqual(matrix.ranking, readable);
  assert.deepEqual(matrix.choices, readable);
  assert.deepEqual(matrix.totals, { wallets: 766, malformed: 764, invalid: 0, ranked: 2, choosable: 2 });
  sameCodes(matrix.rows.flatMap((row) => row.fault ?? []), DESCRIPTOR_FAULTS);
});

test("a list that turns unreadable at any depth costs only its own wallet", () => {
  const trapped = (target: object, handler: ProxyHandler<object>): object => new Proxy(target, handler);
  const noLength: ProxyHandler<object> = {
    get(target, key, receiver) {
      if (key === "length") throw new Error("hostile length");
      return Reflect.get(target, key, receiver) as unknown;
    },
  };
  const noOwnership: ProxyHandler<object> = { getOwnPropertyDescriptor() { throw new Error("hostile ownership"); } };
  const throwingEntry = Object.defineProperty([], 0, THROWS.field);
  const account = { address: FIRST, chains: [DEV] };
  const hostile: unknown[] = [
    ...[revoked(TRADE), trapped(TRADE, noLength), trapped(TRADE, noOwnership), throwingEntry].map((features) => ({ ...wallet(), features })),
    ...[revoked([account]), trapped([account], noLength), trapped([account], noOwnership), throwingEntry, [revoked(account)]]
      .map((accounts) => ({ ...wallet(), accounts })),
    ...[revoked([DEV]), trapped([DEV], noLength), trapped([DEV], noOwnership), throwingEntry]
      .map((chains) => ({ ...wallet(), accounts: [account, { address: SECOND, chains }] })),
    trapped(wallet(), noOwnership),
  ];
  const honest = wallet();
  const rival = wallet({ name: "Rival", features: [...TRADE, MESSAGE] });
  const matrix = summarize([rival, ...hostile, honest], { preferred: { name: "Usual", address: FIRST } });

  assert.deepEqual(matrix.rows.map((row) => row.fault), [null, ...hostile.map(() => "unreadable"), null]);
  // Each hostile row claims the stored name and address, and none of them contests the match.
  const last = hostile.length + 1;
  assert.deepEqual(matrix.preference, { outcome: "matched", candidates: [last] });
  assert.deepEqual(matrix.ranking, [last, 0]);
  assert.deepEqual(matrix.choices, [last, 0]);
});

test("a descriptor list at the limit is read to its last entry and one more is refused", () => {
  const featuresOf = (features: unknown[]): unknown => ({ ...wallet(), features });
  const accountsOf = (accounts: unknown[]): unknown => ({ ...wallet(), accounts });
  const chainsOf = (chains: unknown[]): unknown => accountsOf([{ address: FIRST, chains }]);
  const good = { address: FIRST, chains: [DEV] };
  const elsewhere = { address: SECOND, chains: [LOCAL] };
  const most = MATRIX_LIST_LIMIT;
  // Only the very last entry makes each of the first three wallets compatible.
  const signer = [...TRADE.slice(0, 3), ...sized(most - 3, "x:filler", "solana:signTransaction")];

  const cases: [unknown, DescriptorFault | null][] = [
    [featuresOf(signer), null],
    [accountsOf(sized(most, elsewhere, good)), null],
    [chainsOf(sized(most, LOCAL, DEV)), null],
    [featuresOf(sized(most, "x:filler", null)), "feature-not-a-string"],
    [accountsOf(sized(most, good, null)), "account-not-an-object"],
    [chainsOf(sized(most, DEV, null)), "chain-not-a-string"],
    // One entry over the limit is refused by size, whether its entries are good, bad or absent.
    [featuresOf([...signer, "x:filler"]), "list-length-invalid"],
    [accountsOf(sized(most + 1, good)), "list-length-invalid"],
    [chainsOf(sized(most + 1, DEV)), "list-length-invalid"],
    [featuresOf(sized(most + 1, null)), "list-length-invalid"],
    [featuresOf(new Array(most + 1)), "list-length-invalid"],
    [featuresOf(new Array(most)), "feature-not-a-string"],
    [accountsOf(new Array(most + 1)), "list-length-invalid"],
    [accountsOf(new Array(most)), "account-not-an-object"],
    [chainsOf(new Array(most + 1)), "list-length-invalid"],
    [chainsOf(new Array(most)), "chain-not-a-string"],
  ];
  const matrix = summarize(cases.map(([value]) => value));
  assert.deepEqual(matrix.rows.map((row) => row.fault), cases.map(([, fault]) => fault));
  assert.deepEqual(matrix.rows.slice(0, 3).map((row) => row.cells[0]?.usableAddresses), [[FIRST], [FIRST], [FIRST]]);
  assert.deepEqual(matrix.choices, [0, 1, 2]);
});

test("the first feature set fault wins and an unreadable set gives up its id", () => {
  const ids: FieldState<FeatureSetFault>[] = [holds("set"), holds("", "id-missing"), holds(7, "id-missing"), THROWS];
  const features: FieldState<FeatureSetFault>[] = [
    holds([MESSAGE]), holds(MESSAGE, "features-not-a-list"), holds(sized(MATRIX_LIST_LIMIT + 1, ""), "list-length-invalid"),
    holds([MESSAGE, null], "feature-invalid"), holds([MESSAGE, ""], "feature-invalid"), holds([], "features-empty"),
    holds(revoked([MESSAGE]), "unreadable"), THROWS,
  ];
  const seen: FeatureSetFault[] = [];
  for (const id of ids) {
    for (const list of features) {
      const set = Object.defineProperties({}, { id: id.field, features: list.field });
      const fault = id.fault ?? list.fault;
      const described = summarize([wallet({ features: [...TRADE, MESSAGE] })], { featureSets: [TRADE_SET, set] });
      const expected: MatrixFeatureSet = fault === null
        ? { column: 1, id: "set", status: "accepted", faults: [], features: [MESSAGE] }
        : { column: 1, id: id.fault === null && fault !== "unreadable" ? "set" : null, status: "refused", faults: [fault], features: [] };
      assert.deepEqual(described.featureSets[1], expected);
      assert.deepEqual(described.refusals, fault === null ? [] : ["feature-set-refused"]);
      assert.deepEqual(described.choices, fault === null ? [0] : []);
      if (fault !== null) seen.push(fault);
    }
  }
  assert.equal(seen.length, ids.length * features.length - 1);
  // The two faults that need no field state of their own complete the list.
  const rest = summarize([wallet()], { featureSets: [undefined, TRADE_SET, TRADE_SET] }).featureSets.flatMap((set) => set.faults);
  assert.deepEqual(rest, ["not-an-object", "id-duplicate", "id-duplicate"]);
  sameCodes([...seen, ...rest], FEATURE_SET_FAULTS);
});

test("a shared id refuses each readable claimant and keeps its own fault first", () => {
  const claims: [unknown, FeatureSetFault][] = [
    [MESSAGE, "features-not-a-list"], [sized(MATRIX_LIST_LIMIT + 1, MESSAGE), "list-length-invalid"],
    [[""], "feature-invalid"], [[], "features-empty"],
  ];
  const good = { id: "shared", features: [MESSAGE] };
  const candidate = wallet({ features: [...TRADE, MESSAGE] });
  for (const [features, fault] of claims) {
    // The broken set is the only other claimant, and that is enough to refuse the good one.
    const matrix = summarize([candidate], { featureSets: [good, { id: "shared", features }] });
    assert.deepEqual(matrix.featureSets, [["id-duplicate"], [fault, "id-duplicate"]].map((faults, column) =>
      ({ column, id: "shared", status: "refused", faults, features: [] })));
    // Two refused columns still give one shared refusal.
    assert.deepEqual(matrix.rows[0]?.refusals, ["feature-set-refused"]);
    assert.deepEqual(matrix.choices, []);
  }

  const three = summarize([candidate], { featureSets: [good, good, good] });
  assert.deepEqual(three.featureSets.map((set) => set.faults), [["id-duplicate"], ["id-duplicate"], ["id-duplicate"]]);

  // A set that cannot be read has no id to share. It still leaves nothing to choose.
  const unreadable = Object.defineProperties({}, { id: holds("shared").field, features: THROWS.field });
  const alone = summarize([candidate], { featureSets: [good, unreadable] });
  assert.deepEqual(alone.featureSets.map((set) => [set.id, set.status, set.faults]), [
    ["shared", "accepted", []], [null, "refused", ["unreadable"]],
  ]);
  assert.deepEqual(alone.choices, []);

  // Sets without an id do not share one, and ids that only look alike are different.
  const unnamed = summarize([candidate], { featureSets: [{ id: "", features: [MESSAGE] }, { features: [MESSAGE] }, null, null] });
  assert.deepEqual(unnamed.featureSets.map((set) => set.faults), [["id-missing"], ["id-missing"], ["not-an-object"], ["not-an-object"]]);
  const alike = summarize([candidate], { featureSets: ["shared", "Shared", "shared ", "\u200bshared"].map((id) => ({ ...good, id })) });
  assert.deepEqual(alike.refusals, []);
  assert.deepEqual(alike.choices, [0]);
});

test("a column at the limit is checked to its last feature and to its last set", () => {
  const last = "x:last";
  const wide = { id: "wide", features: sized(MATRIX_LIST_LIMIT, MESSAGE, last) };
  const near = wallet({ name: "Near", features: [...TRADE, MESSAGE] });
  const full = wallet({ name: "Full", features: [...TRADE, MESSAGE, last] });
  const matrix = summarize([near, full], { featureSets: [wide] });
  assert.equal(matrix.featureSets[0]?.features.length, MATRIX_LIST_LIMIT);
  assert.deepEqual(matrix.rows.map((row) => [row.cells[0]?.status, row.cells[0]?.missing]), [["fail", [last]], ["pass", []]]);
  assert.deepEqual(matrix.choices, [1]);

  // Size is judged before content, so the same bad entry gives another code one entry later.
  for (const [count, fault] of [[MATRIX_LIST_LIMIT, "feature-invalid"], [MATRIX_LIST_LIMIT + 1, "list-length-invalid"]] as const) {
    const refused = summarize([full], { featureSets: [{ id: "wide", features: sized(count, MESSAGE, "") }] });
    assert.deepEqual(refused.featureSets, [{ column: 0, id: "wide", status: "refused", faults: [fault], features: [] }]);
    assert.deepEqual(refused.choices, []);
  }

  // A full column list is still evaluated when its last set is bad. It offers nothing.
  const sets: unknown[] = Array.from({ length: MATRIX_LIST_LIMIT }, (_, at) => ({ id: "set-" + at, features: [MESSAGE] }));
  sets[MATRIX_LIST_LIMIT - 1] = null;
  const crowded = summarize([full], { featureSets: sets });
  assert.deepEqual(crowded.featureSets.filter((set) => set.status === "refused"), [
    { column: MATRIX_LIST_LIMIT - 1, id: null, status: "refused", faults: ["not-an-object"], features: [] },
  ]);
  assert.deepEqual(crowded.rows[0]?.cells.filter((cell) => cell.status !== "pass"), [refusedCell(MATRIX_LIST_LIMIT - 1, "feature-set-refused")]);
  assert.deepEqual(crowded.rows[0]?.refusals, ["feature-set-refused"]);
  assert.deepEqual(crowded.choices, []);
});

test("each cell gives its own reasons and a malformed wallet outranks a refused column", () => {
  const featureSets = [{ id: "connect", features: ["standard:connect"] }, { id: "message", features: [MESSAGE] }, { id: "empty", features: [] }];
  const matrix = summarize([wallet(), wallet({}, LOCAL), null], { featureSets });
  const cells = matrix.rows.map((row) => row.cells);
  assert.deepEqual(cells.map((row) => row.map((cell) => cell.reasons)), [
    [[], ["missing-features"], ["feature-set-refused"]],
    [["no-usable-account"], ["missing-features", "no-usable-account"], ["feature-set-refused"]],
    [["descriptor-malformed"], ["descriptor-malformed"], ["descriptor-malformed"]],
  ]);
  assert.deepEqual(cells.map((row) => row.map((cell) => cell.status)), [
    ["pass", "fail", "not-evaluated"], ["fail", "fail", "not-evaluated"], ["not-evaluated", "not-evaluated", "not-evaluated"],
  ]);
  // A cell that was not evaluated states no facts, even about a wallet that is otherwise fine.
  assert.deepEqual(cells[0]?.[2], refusedCell(2, "feature-set-refused"));
  assert.deepEqual(cells[2], [0, 1, 2].map((column) => refusedCell(column, "descriptor-malformed")));
  assert.deepEqual(matrix.rows.map((row) => row.refusals), [
    ["feature-set-unmet", "feature-set-refused"],
    ["no-usable-account", "feature-set-unmet", "feature-set-refused"],
    ["descriptor-malformed", "feature-set-refused"],
  ]);
  sameCodes(cells.flatMap((row) => row.flatMap((cell) => cell.reasons)), CELL_REASONS);
});

test("every refusal that applies is listed once, the wallet's own before the shared ones", () => {
  const worst = wallet({ name: " ", features: [], accounts: [{ address: "nope", chains: [] }] });
  const own: ChoiceRefusal[] = ["descriptor-invalid", "missing-required-features", "no-usable-account"];
  const closed = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error("hostile ownership"); } });
  // Options, the refusal from a failed column, and the refusals from the options.
  const optionCases: [unknown, ChoiceRefusal[], ChoiceRefusal[]][] = [
    [undefined, ["feature-set-unmet"], []],
    [null, [], ["options-malformed"]],
    [{ featureSets: null }, [], ["feature-sets-malformed"]],
    [{ featureSets: sized(MATRIX_LIST_LIMIT + 1, TRADE_SET) }, [], ["feature-sets-malformed"]],
    // This is an object, yet neither option can be read.
    [closed, [], ["feature-sets-malformed"]],
    [{ featureSets: [null] }, [], ["feature-set-refused"]],
    [{ featureSets: [TRADE_SET, null, null] }, ["feature-set-unmet"], ["feature-set-refused"]],
  ];
  const chainCases: [unknown, ChoiceRefusal[]][] = [
    [DEV, []], [LOCAL, []], ["", ["chain-not-named"]], [null, ["chain-not-named"]], [MAINNET, ["chain-outside-matrix-scope"]],
  ];
  const seen: ChoiceRefusal[] = [];
  for (const [options, unmet, fromOptions] of optionCases) {
    for (const [chain, fromChain] of chainCases) {
      const shared = [...fromOptions, ...fromChain];
      const matrix = summarize([worst, null], options, chain);
      assert.deepEqual(matrix.refusals, shared);
      assert.deepEqual(matrix.rows.map((row) => row.refusals), [[...own, ...unmet, ...shared], ["descriptor-malformed", ...shared]]);
      assert.deepEqual(matrix.rows[0]?.validation, ["no-name", "no-features", "invalid-address", "account-without-chains"]);

      // Without a readable wallet list there is no row, and the matrix itself carries the refusals.
      const empty = summarize(undefined, options, chain);
      assert.deepEqual(empty.refusals, ["wallet-list-malformed", ...shared]);
      assert.deepEqual([empty.rows, empty.ranking, empty.choices], [[], [], []]);
      seen.push(...matrix.rows.flatMap((row) => row.refusals), ...empty.refusals);
    }
  }
  sameCodes(seen, CHOICE_REFUSALS);
});

test("a matched stored choice moves the ranking but overrides no refusal", () => {
  const rival = (chain: string): Descriptor => wallet({ name: "Rival", features: [...TRADE, MESSAGE] }, chain);
  const preferred = { name: "Usual", address: FIRST };
  for (const chain of MATRIX_CHAINS) {
    const list = [rival(chain), wallet({}, chain)];
    assert.deepEqual(summarize(list, {}, chain).ranking, [0, 1]);
    const offered = summarize(list, { preferred }, chain);
    assert.deepEqual([offered.preference.outcome, offered.ranking, offered.choices], ["matched", [1, 0], [1, 0]]);

    // The stored wallet fails a requested column, so it leads the ranking and is not a choice.
    const unmet = summarize(list, { preferred, featureSets: [{ id: "message", features: [MESSAGE] }] }, chain);
    assert.deepEqual([unmet.preference.outcome, unmet.ranking, unmet.choices], ["matched", [1, 0], [0]]);
    for (const featureSets of [null, [TRADE_SET, null]]) {
      const refused = summarize(list, { preferred, featureSets }, chain);
      assert.deepEqual([refused.preference.outcome, refused.ranking, refused.choices], ["matched", [1, 0], []]);
    }
  }
  const outside = summarize([rival(MAINNET), wallet({}, MAINNET)], { preferred }, MAINNET);
  assert.deepEqual([outside.preference.outcome, outside.ranking, outside.choices], ["matched", [1, 0], []]);
});

test("only a ranked namesake can contest a stored choice", () => {
  const rival = wallet({ name: "Rival", features: [...TRADE, MESSAGE] });
  const usual = wallet();
  const preferred = { name: "Usual", address: FIRST };
  const good = { address: FIRST, chains: [DEV] };
  const cases: [string, unknown, PreferenceOutcome, number[]][] = [
    ["oversized", { ...usual, accounts: sized(MATRIX_LIST_LIMIT + 1, good) }, "matched", [1]],
    ["cannot sign", wallet({ features: TRADE.slice(0, 3) }), "matched", [1]],
    ["on another chain", wallet({}, LOCAL), "matched", [1]],
    // An invalid namesake is never offered. It ranks, so doubt about it still blocks the move.
    ["invalid but ranked", wallet({ accounts: [{ address: "nope", chains: [DEV] }, good] }), "ambiguous", [1, 2]],
  ];
  for (const [label, namesake, outcome, candidates] of cases) {
    const matrix = summarize([rival, usual, namesake], { preferred });
    assert.deepEqual(matrix.preference, { outcome, candidates }, label);
    assert.equal(matrix.rows[2]?.choosable, false, label);
    assert.deepEqual(matrix.choices, outcome === "matched" ? [1, 0] : [0, 1], label);
  }

  // Failing only a requested column does not stop a namesake from ranking, so it contests too.
  const signed = wallet({ features: [...TRADE, MESSAGE] });
  const contested = summarize([signed, usual], { preferred, featureSets: [{ id: "message", features: [MESSAGE] }] });
  assert.deepEqual(contested.preference, { outcome: "ambiguous", candidates: [0, 1] });
  assert.deepEqual(contested.choices, [0]);
});

test("each stored choice gets one outcome and a broken one withdraws no offer", () => {
  const list = [wallet({ name: "Rival", features: [...TRADE, MESSAGE] }), wallet()];
  const twins = [...list, wallet()];
  const throwing = Object.defineProperty({}, "preferred", THROWS.field);
  const cases: [unknown, unknown, PreferenceOutcome, number[], number[]][] = [
    [list, { preferred: undefined }, "none", [], [0, 1]],
    [list, throwing, "malformed", [], [0, 1]],
    [list, { preferred: revoked({}) }, "malformed", [], [0, 1]],
    [list, { preferred: { name: "Usual", address: null } }, "malformed", [], [0, 1]],
    [list, { preferred: Object.defineProperties({}, { name: holds("Usual").field, address: THROWS.field }) }, "malformed", [], [0, 1]],
    [list, { preferred: { name: "Usual", address: FIRST } }, "matched", [1], [1, 0]],
    [twins, { preferred: { name: "Usual", address: FIRST } }, "ambiguous", [1, 2], [0, 1, 2]],
    [list, { preferred: { name: "Usual", address: SECOND } }, "unmatched", [], [0, 1]],
    [list, { preferred: { name: "usual", address: FIRST } }, "unmatched", [], [0, 1]],
    // Two empty strings are a stored choice that nothing matches, not a missing one.
    [list, { preferred: { name: "", address: "" } }, "unmatched", [], [0, 1]],
    // Without a readable wallet list, a good stored choice is unmatched and a bad one is malformed.
    [null, { preferred: { name: "Usual", address: FIRST } }, "unmatched", [], []],
    [null, { preferred: null }, "malformed", [], []],
  ];
  for (const [wallets, options, outcome, candidates, choices] of cases) {
    const matrix = summarize(wallets, options);
    assert.deepEqual(matrix.preference, { outcome, candidates });
    assert.deepEqual(matrix.choices, choices);
    // The stored choice never causes a refusal of its own.
    assert.deepEqual(matrix.refusals, wallets === null ? ["wallet-list-malformed"] : []);
  }
  sameCodes(cases.map(([, , outcome]) => outcome), PREFERENCE_OUTCOMES);
});
