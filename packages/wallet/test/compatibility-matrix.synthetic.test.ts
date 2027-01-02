import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_FEATURE_SETS,
  MATRIX_CHAINS,
  summarizeWalletCompatibilityMatrix,
  type DescriptorFault,
  type FeatureSetFault,
  type WalletFeatureSet,
} from "../src/compatibility-matrix.js";
import {
  REQUIRED_FEATURES,
  checkCompatibility,
  selectWallet,
  validateWallet,
  type WalletCapabilities,
} from "../src/standard.js";

// Synthetic descriptors on devnet only. No keys, no signing, no network.
const ADDRESS = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const OTHER_ADDRESS = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const CHAIN = "solana:devnet";
const SIGN_IN: WalletFeatureSet = { id: "sign-in", features: ["standard:connect", "solana:signMessage"] };
const TRADE = DEFAULT_FEATURE_SETS[0] as WalletFeatureSet;

function wallet(overrides: Partial<WalletCapabilities> = {}): WalletCapabilities {
  return {
    name: "Alpha",
    features: [...REQUIRED_FEATURES, "solana:signMessage"],
    accounts: [{ address: ADDRESS, chains: [CHAIN] }],
    ...overrides,
  };
}

/** The ranking selectWallet itself gives, as input positions. */
function bareRanking(list: WalletCapabilities[], chain: string, preferred?: { name: string; address: string }): number[] {
  return selectWallet(list, chain, preferred).map((ranked) => list.indexOf(ranked));
}

test("an empty wallet list pins the whole empty matrix", () => {
  assert.deepEqual(summarizeWalletCompatibilityMatrix([], CHAIN), {
    chain: { value: CHAIN, status: "in-scope" },
    featureSets: [{ column: 0, id: "bark-trade", status: "accepted", faults: [], features: [...REQUIRED_FEATURES] }],
    refusals: [],
    rows: [],
    ranking: [],
    choices: [],
    preference: { outcome: "none", candidates: [] },
    totals: { wallets: 0, malformed: 0, invalid: 0, ranked: 0, choosable: 0 },
  });
  const stored = summarizeWalletCompatibilityMatrix([], CHAIN, { preferred: { name: "Alpha", address: ADDRESS } });
  assert.deepEqual(stored.preference, { outcome: "unmatched", candidates: [] });
});

test("a complete devnet wallet is ranked and is the only choice", () => {
  const matrix = summarizeWalletCompatibilityMatrix([wallet()], CHAIN);
  assert.deepEqual(matrix.rows, [{
    index: 0,
    name: "Alpha",
    fault: null,
    validation: [],
    cells: [{ column: 0, status: "pass", missing: [], usableAddresses: [ADDRESS], warnings: [], reasons: [] }],
    rank: 0,
    choosable: true,
    refusals: [],
  }]);
  assert.deepEqual(matrix.ranking, [0]);
  assert.deepEqual(matrix.choices, [0]);
  assert.deepEqual(matrix.totals, { wallets: 1, malformed: 0, invalid: 0, ranked: 1, choosable: 1 });
});

test("incompatible wallets carry exact cell reasons and row refusals", () => {
  const unsigned = wallet({ name: "Unsigned", features: ["standard:connect", "standard:disconnect", "standard:events"] });
  const mainnetOnly = wallet({ name: "Elsewhere", accounts: [{ address: ADDRESS, chains: ["solana:mainnet"] }] });
  const neither = wallet({ name: "Neither", features: ["standard:connect"], accounts: [{ address: ADDRESS, chains: ["solana:mainnet"] }] });
  const matrix = summarizeWalletCompatibilityMatrix([unsigned, mainnetOnly, neither], CHAIN);

  const [first, second, third] = matrix.rows.map((row) => row.cells[0]);
  assert.equal(first?.status, "fail");
  assert.deepEqual(first?.missing, ["solana:signTransaction"]);
  assert.deepEqual(first?.usableAddresses, [ADDRESS]);
  assert.deepEqual(first?.reasons, ["missing-features"]);
  assert.equal(first?.warnings.length, 1);
  assert.match(first?.warnings[0] ?? "", /^wallet cannot sign a message/);

  assert.deepEqual(second, {
    column: 0, status: "fail", missing: [], usableAddresses: [],
    warnings: ["wallet has no account on " + CHAIN], reasons: ["no-usable-account"],
  });
  assert.deepEqual(third?.reasons, ["missing-features", "no-usable-account"]);
  assert.deepEqual(third?.missing, ["standard:disconnect", "standard:events", "solana:signTransaction"]);

  // A failed column is its own reason, even when it is the trade column.
  assert.deepEqual(matrix.rows.map((row) => row.refusals), [
    ["missing-required-features", "feature-set-unmet"],
    ["no-usable-account", "feature-set-unmet"],
    ["missing-required-features", "no-usable-account", "feature-set-unmet"],
  ]);
  assert.deepEqual(matrix.rows.map((row) => row.rank), [null, null, null]);
  assert.deepEqual(matrix.ranking, []);
  assert.deepEqual(matrix.choices, []);
  assert.deepEqual(matrix.totals, { wallets: 3, malformed: 0, invalid: 0, ranked: 0, choosable: 0 });
});

test("ranking ties fall to optional features, then name, then input order", () => {
  const plain = wallet({ name: "Plain" });
  const rich = wallet({ name: "Rich", features: [...REQUIRED_FEATURES, "solana:signMessage", "solana:signAndSendTransaction"] });
  const firstAaa = wallet({ name: "Aaa" });
  const secondAaa = wallet({ name: "Aaa", accounts: [{ address: OTHER_ADDRESS, chains: [CHAIN] }] });

  const list = [plain, rich, firstAaa, secondAaa];
  const matrix = summarizeWalletCompatibilityMatrix(list, CHAIN);
  assert.deepEqual(matrix.ranking, [1, 2, 3, 0]);
  assert.deepEqual(matrix.ranking, bareRanking(list, CHAIN));
  assert.deepEqual(matrix.rows.map((row) => row.rank), [3, 0, 1, 2]);
  assert.deepEqual(matrix.choices, [1, 2, 3, 0]);

  // Equal on every key, so the stable sort keeps input order.
  const swapped = summarizeWalletCompatibilityMatrix([secondAaa, firstAaa], CHAIN);
  assert.deepEqual(swapped.ranking, [0, 1]);
  assert.deepEqual(swapped.rows.map((row) => row.cells[0]?.usableAddresses), [[OTHER_ADDRESS], [ADDRESS]]);
});

test("a single matching stored choice moves that wallet to the top", () => {
  const rich = wallet({ name: "Rich", features: [...REQUIRED_FEATURES, "solana:signMessage", "solana:signIn"] });
  const beta = wallet({ name: "Beta" });
  const preferred = { name: "Beta", address: ADDRESS };

  assert.deepEqual(summarizeWalletCompatibilityMatrix([rich, beta], CHAIN).ranking, [0, 1]);
  const matrix = summarizeWalletCompatibilityMatrix([rich, beta], CHAIN, { preferred });
  assert.deepEqual(matrix.preference, { outcome: "matched", candidates: [1] });
  assert.deepEqual(matrix.ranking, [1, 0]);
  assert.deepEqual(matrix.ranking, bareRanking([rich, beta], CHAIN, preferred));
  assert.deepEqual(matrix.choices, [1, 0]);
  assert.equal(matrix.rows[1]?.rank, 0);
});

test("two wallets claiming the stored choice are ambiguous and neither moves", () => {
  const alpha = wallet({ name: "Alpha" });
  const beta = wallet({ name: "Beta" });
  const impostor = wallet({ name: "Beta", features: [...REQUIRED_FEATURES, "solana:signMessage", "solana:signIn"] });
  const preferred = { name: "Beta", address: ADDRESS };
  const list = [alpha, beta, impostor];

  const matrix = summarizeWalletCompatibilityMatrix(list, CHAIN, { preferred });
  assert.deepEqual(matrix.preference, { outcome: "ambiguous", candidates: [1, 2] });
  assert.deepEqual(matrix.ranking, summarizeWalletCompatibilityMatrix(list, CHAIN).ranking);
  assert.deepEqual(matrix.ranking, [2, 0, 1]);
  assert.deepEqual(matrix.ranking, bareRanking(list, CHAIN, preferred));
});

test("a stored choice without a usable match stays unmatched", () => {
  const alpha = wallet({ name: "Alpha" });
  const beta = wallet({ name: "Beta" });
  const otherAddress = summarizeWalletCompatibilityMatrix([alpha, beta], CHAIN, { preferred: { name: "Beta", address: OTHER_ADDRESS } });
  assert.deepEqual(otherAddress.preference, { outcome: "unmatched", candidates: [] });
  assert.deepEqual(otherAddress.ranking, [0, 1]);

  // An incompatible wallet never claims the stored choice, even with its name and address.
  const unsigned = wallet({ name: "Beta", features: ["standard:connect", "standard:disconnect", "standard:events"] });
  const incompatible = summarizeWalletCompatibilityMatrix([alpha, unsigned], CHAIN, { preferred: { name: "Beta", address: ADDRESS } });
  assert.deepEqual(incompatible.preference, { outcome: "unmatched", candidates: [] });

  // The address must be usable on this chain, not declared elsewhere.
  const offChain = wallet({ name: "Beta", accounts: [{ address: ADDRESS, chains: ["solana:mainnet"] }, { address: OTHER_ADDRESS, chains: [CHAIN] }] });
  const declared = summarizeWalletCompatibilityMatrix([alpha, offChain], CHAIN, { preferred: { name: "Beta", address: ADDRESS } });
  assert.deepEqual(declared.preference, { outcome: "unmatched", candidates: [] });
  assert.deepEqual(declared.ranking, [0, 1]);
});

test("a malformed stored choice promotes nothing", () => {
  const rich = wallet({ name: "Rich", features: [...REQUIRED_FEATURES, "solana:signMessage", "solana:signIn"] });
  const beta = wallet({ name: "Beta" });
  const hostile = { get name(): string { throw new Error("hostile getter"); }, address: ADDRESS };
  for (const value of [null, "Beta", ["Beta", ADDRESS], { name: "Beta" }, { name: 1, address: ADDRESS }, hostile]) {
    const preferred = value as unknown as { name: string; address: string };
    const matrix = summarizeWalletCompatibilityMatrix([rich, beta], CHAIN, { preferred });
    assert.deepEqual(matrix.preference, { outcome: "malformed", candidates: [] });
    assert.deepEqual(matrix.ranking, [0, 1]);
  }
});

test("malformed descriptors get one fault code and are never ranked", () => {
  const holed: unknown[] = [...REQUIRED_FEATURES];
  holed[5] = "solana:signMessage";
  const cases: [unknown, DescriptorFault][] = [
    [null, "not-an-object"],
    [7, "not-an-object"],
    ["Alpha", "not-an-object"],
    [[wallet()], "not-an-object"],
    [{ features: [...REQUIRED_FEATURES], accounts: [] }, "name-not-a-string"],
    [{ ...wallet(), name: 1 }, "name-not-a-string"],
    [{ ...wallet(), features: undefined }, "features-not-a-list"],
    [{ ...wallet(), features: [...REQUIRED_FEATURES, 9] }, "feature-not-a-string"],
    [{ ...wallet(), features: holed }, "feature-not-a-string"],
    [{ ...wallet(), accounts: { address: ADDRESS, chains: [CHAIN] } }, "accounts-not-a-list"],
    [{ ...wallet(), accounts: [null] }, "account-not-an-object"],
    [{ ...wallet(), accounts: [{ address: 42, chains: [CHAIN] }] }, "address-not-a-string"],
    [{ ...wallet(), accounts: [{ address: ADDRESS }] }, "chains-not-a-list"],
    [{ ...wallet(), accounts: [{ address: ADDRESS, chains: [CHAIN, null] }] }, "chain-not-a-string"],
    [{ name: 1, features: "x" }, "name-not-a-string"],
  ];
  // The bare checks refuse each of these shapes too, with a typed error.
  for (const [value, fault] of cases) assert.notDeepEqual(validateWallet(value as WalletCapabilities), [], fault);
  assert.deepEqual(validateWallet({ ...wallet(), features: undefined } as unknown as WalletCapabilities).map((error) => error.code), ["no-features"]);

  const list = [...cases.map(([value]) => value), wallet()];
  assert.deepEqual(bareRanking(list as WalletCapabilities[], CHAIN), [cases.length]);
  const matrix = summarizeWalletCompatibilityMatrix(list, CHAIN, { featureSets: [TRADE, SIGN_IN] });
  assert.deepEqual(matrix.rows.map((row) => row.fault), [...cases.map(([, fault]) => fault), null]);
  for (const row of matrix.rows.slice(0, cases.length)) {
    assert.equal(row.name, null);
    assert.deepEqual(row.validation, []);
    assert.equal(row.rank, null);
    assert.equal(row.choosable, false);
    assert.deepEqual(row.refusals, ["descriptor-malformed"]);
    assert.deepEqual(row.cells.map((cell) => [cell.column, cell.status, cell.reasons]), [
      [0, "not-evaluated", ["descriptor-malformed"]],
      [1, "not-evaluated", ["descriptor-malformed"]],
    ]);
  }
  // The well-formed wallet after them keeps its input position.
  assert.deepEqual(matrix.ranking, [cases.length]);
  assert.deepEqual(matrix.choices, [cases.length]);
  assert.deepEqual(matrix.totals, { wallets: cases.length + 1, malformed: cases.length, invalid: 0, ranked: 1, choosable: 1 });
});

test("string fields cannot pass as lists in the bare checks or the matrix", () => {
  // String.prototype.includes matches substrings, so asking the string itself would pass both.
  const listedAsText = { ...wallet({ name: "Spoof" }), features: REQUIRED_FEATURES.join(" ") } as unknown as WalletCapabilities;
  const chainAsText = { ...wallet({ name: "Spoof" }), accounts: [{ address: ADDRESS, chains: "not-" + CHAIN + "-at-all" }] } as unknown as WalletCapabilities;
  for (const [spoof, code] of [[listedAsText, "no-features"], [chainAsText, "account-without-chains"]] as const) {
    assert.deepEqual(validateWallet(spoof).map((error) => error.code), [code]);
    assert.equal(checkCompatibility(spoof, CHAIN).ok, false);
    assert.deepEqual(selectWallet([spoof], CHAIN), []);
  }
  const matrix = summarizeWalletCompatibilityMatrix([listedAsText, chainAsText], CHAIN);
  assert.deepEqual(matrix.rows.map((row) => row.fault), ["features-not-a-list", "chains-not-a-list"]);
  assert.deepEqual(matrix.ranking, []);
  assert.deepEqual(matrix.choices, []);
});

test("hostile getters and proxies are read once or refused as unreadable", () => {
  let reads = 0;
  const flipping = {
    name: "Flip",
    get features(): string[] {
      reads += 1;
      return reads === 1 ? [...REQUIRED_FEATURES, "solana:signMessage"] : [];
    },
    accounts: [{ address: ADDRESS, chains: [CHAIN] }],
  };
  const matrix = summarizeWalletCompatibilityMatrix([flipping], CHAIN);
  assert.equal(reads, 1);
  assert.deepEqual(matrix.rows[0]?.validation, []);
  assert.equal(matrix.rows[0]?.choosable, true);
  // A second read sees another wallet, so the matrix reads its copy alone.
  assert.deepEqual(validateWallet(flipping).map((error) => error.code), ["no-features"]);

  const throwing = { ...wallet(), get name(): string { throw new Error("hostile getter"); } };
  const trapped = new Proxy(wallet(), {
    get(target, key) {
      if (key === "accounts") throw new Error("hostile trap");
      return Reflect.get(target, key);
    },
  });
  const revocable = Proxy.revocable(wallet(), {});
  revocable.revoke();
  const refused = summarizeWalletCompatibilityMatrix([throwing, trapped, revocable.proxy, wallet()], CHAIN);
  assert.deepEqual(refused.rows.map((row) => row.fault), ["unreadable", "unreadable", "unreadable", null]);
  assert.deepEqual(refused.ranking, [3]);
});

test("a well-formed but invalid wallet is ranked yet never offered", () => {
  const unnamed = wallet({ name: " " });
  const mixed = wallet({ name: "Mixed", accounts: [{ address: "nope", chains: [CHAIN] }, { address: ADDRESS, chains: [CHAIN] }] });
  const bare = wallet({ name: "Bare", features: [] });
  const matrix = summarizeWalletCompatibilityMatrix([unnamed, mixed, bare], CHAIN);

  assert.deepEqual(matrix.rows.map((row) => row.validation), [["no-name"], ["invalid-address"], ["no-features"]]);
  assert.deepEqual(matrix.rows.map((row) => row.refusals), [
    ["descriptor-invalid"],
    ["descriptor-invalid"],
    ["descriptor-invalid", "missing-required-features", "feature-set-unmet"],
  ]);
  // selectWallet does not call validateWallet, so the first two still rank.
  assert.deepEqual(matrix.ranking, [0, 1]);
  assert.deepEqual(matrix.ranking, bareRanking([unnamed, mixed, bare], CHAIN));
  assert.deepEqual(matrix.rows[1]?.cells[0]?.usableAddresses, [ADDRESS]);
  assert.deepEqual(matrix.choices, []);
  assert.deepEqual(matrix.totals, { wallets: 3, malformed: 0, invalid: 3, ranked: 2, choosable: 0 });
});

test("only devnet and localnet chains give choices", () => {
  assert.deepEqual(MATRIX_CHAINS, ["solana:devnet", "solana:localnet"]);
  assert.equal(Object.isFrozen(MATRIX_CHAINS), true);

  const local = wallet({ accounts: [{ address: ADDRESS, chains: ["solana:localnet"] }] });
  assert.deepEqual(summarizeWalletCompatibilityMatrix([local], "solana:localnet").choices, [0]);

  for (const chain of ["solana:mainnet", "solana:testnet", "solana:devnet2"]) {
    const remote = wallet({ accounts: [{ address: ADDRESS, chains: [chain] }] });
    const matrix = summarizeWalletCompatibilityMatrix([remote], chain);
    assert.deepEqual(matrix.chain, { value: chain, status: "outside-scope" });
    assert.deepEqual(matrix.refusals, ["chain-outside-matrix-scope"]);
    // Still evaluated as a fact, but not offered.
    assert.equal(matrix.rows[0]?.cells[0]?.status, "pass");
    assert.deepEqual(matrix.ranking, [0]);
    assert.deepEqual(matrix.rows[0]?.refusals, ["chain-outside-matrix-scope"]);
    assert.deepEqual(matrix.choices, []);
  }

  const unnamed = summarizeWalletCompatibilityMatrix([wallet()], "");
  assert.deepEqual(unnamed.chain, { value: "", status: "not-named" });
  assert.deepEqual(unnamed.rows[0]?.refusals, ["no-usable-account", "feature-set-unmet", "chain-not-named"]);
  assert.deepEqual(unnamed.ranking, []);
  const notText = summarizeWalletCompatibilityMatrix([wallet()], 5 as unknown as string);
  assert.deepEqual(notText.chain, { value: null, status: "not-named" });
  assert.deepEqual(notText.refusals, ["chain-not-named"]);
});

test("each feature set is a column and a wallet must pass every column", () => {
  const full = wallet({ name: "Full" });
  const quiet = wallet({ name: "Quiet", features: [...REQUIRED_FEATURES] });
  const matrix = summarizeWalletCompatibilityMatrix([full, quiet], CHAIN, { featureSets: [TRADE, SIGN_IN] });

  assert.deepEqual(matrix.featureSets.map((set) => [set.column, set.id, set.status]), [[0, "bark-trade", "accepted"], [1, "sign-in", "accepted"]]);
  assert.deepEqual(matrix.rows[0]?.cells.map((cell) => cell.status), ["pass", "pass"]);
  const [trade, signIn] = matrix.rows[1]?.cells ?? [];
  assert.equal(trade?.status, "pass");
  assert.equal(trade?.warnings.length, 1);
  assert.equal(signIn?.status, "fail");
  assert.deepEqual(signIn?.missing, ["solana:signMessage"]);
  assert.deepEqual(matrix.rows[1]?.refusals, ["feature-set-unmet"]);
  assert.deepEqual(matrix.ranking, [0, 1]);
  assert.deepEqual(matrix.choices, [0]);

  // With no columns, only the trade ranking and the chain decide.
  const columnless = summarizeWalletCompatibilityMatrix([quiet], CHAIN, { featureSets: [] });
  assert.deepEqual(columnless.rows[0]?.cells, []);
  assert.deepEqual(columnless.choices, [0]);
});

test("a refused feature set leaves no wallet to choose", () => {
  // The hazard: an empty requirement passes every wallet that has a usable account.
  assert.equal(checkCompatibility(wallet({ features: ["x:only"] }), CHAIN, []).ok, true);

  const hostile = { id: "trap", get features(): string[] { throw new Error("hostile getter"); } };
  const cases: [unknown, string | null, FeatureSetFault[]][] = [
    [null, null, ["not-an-object"]],
    [{ id: "", features: ["standard:connect"] }, null, ["id-missing"]],
    [{ id: 3, features: ["standard:connect"] }, null, ["id-missing"]],
    [{ id: "text", features: "standard:connect" }, "text", ["features-not-a-list"]],
    [{ id: "blank", features: ["standard:connect", ""] }, "blank", ["feature-invalid"]],
    [{ id: "number", features: [1] }, "number", ["feature-invalid"]],
    [{ id: "empty", features: [] }, "empty", ["features-empty"]],
    [hostile, null, ["unreadable"]],
  ];
  for (const [set, id, faults] of cases) {
    const matrix = summarizeWalletCompatibilityMatrix([wallet()], CHAIN, { featureSets: [TRADE, set as WalletFeatureSet] });
    assert.deepEqual(matrix.featureSets[1], { column: 1, id, status: "refused", faults, features: [] });
    assert.deepEqual(matrix.refusals, ["feature-set-refused"]);
    assert.deepEqual(matrix.rows[0]?.cells.map((cell) => [cell.status, cell.reasons]), [["pass", []], ["not-evaluated", ["feature-set-refused"]]]);
    assert.deepEqual(matrix.rows[0]?.refusals, ["feature-set-refused"]);
    assert.deepEqual(matrix.ranking, [0]);
    assert.deepEqual(matrix.choices, []);
  }

  // A shared id is ambiguous, so every set that carries it is refused.
  const twice = summarizeWalletCompatibilityMatrix([wallet()], CHAIN, {
    featureSets: [{ id: "dup", features: [] }, TRADE, { id: "dup", features: ["standard:connect"] }],
  });
  assert.deepEqual(twice.featureSets.map((set) => [set.status, set.faults]), [
    ["refused", ["features-empty", "id-duplicate"]],
    ["accepted", []],
    ["refused", ["id-duplicate"]],
  ]);
  assert.deepEqual(twice.choices, []);
});

test("the matrix is pure and shares nothing with its input", () => {
  const list = [wallet({ name: "Beta" }), wallet({ name: "Alpha", accounts: [{ address: OTHER_ADDRESS, chains: [CHAIN] }] })];
  const sets = [TRADE, SIGN_IN];
  const before = structuredClone({ list, sets });
  const options = { featureSets: sets, preferred: { name: "Beta", address: ADDRESS } };

  const first = summarizeWalletCompatibilityMatrix(list, CHAIN, options);
  assert.deepEqual(summarizeWalletCompatibilityMatrix(list, CHAIN, options), first);
  assert.deepEqual({ list, sets }, before);

  first.featureSets[0]?.features.push("x:injected");
  first.rows[0]?.cells[0]?.usableAddresses.push(OTHER_ADDRESS);
  assert.deepEqual(DEFAULT_FEATURE_SETS[0]?.features, [...REQUIRED_FEATURES]);
  assert.deepEqual(list[0]?.accounts, [{ address: ADDRESS, chains: [CHAIN] }]);
  assert.deepEqual(summarizeWalletCompatibilityMatrix(list, CHAIN, options), summarizeWalletCompatibilityMatrix(list, CHAIN, options));
  assert.equal(Object.isFrozen(DEFAULT_FEATURE_SETS), true);
  assert.equal(Object.isFrozen(DEFAULT_FEATURE_SETS[0]), true);
});

test("a descriptor listed twice gives two rows and an ambiguous choice", () => {
  const same = wallet({ name: "Beta" });
  const preferred = { name: "Beta", address: ADDRESS };
  const matrix = summarizeWalletCompatibilityMatrix([same, same], CHAIN, { preferred });
  assert.deepEqual(matrix.rows.map((row) => [row.index, row.rank]), [[0, 0], [1, 1]]);
  assert.deepEqual(matrix.preference, { outcome: "ambiguous", candidates: [0, 1] });
  assert.deepEqual(matrix.ranking, [0, 1]);
});

test("a sweep over many descriptors agrees with the standard checks", () => {
  const featureLists = [
    [...REQUIRED_FEATURES, "solana:signMessage", "solana:signIn"],
    [...REQUIRED_FEATURES],
    ["standard:connect", "standard:disconnect", "solana:signTransaction"],
    [],
  ];
  const accountLists = [
    [{ address: ADDRESS, chains: [CHAIN] }],
    [{ address: OTHER_ADDRESS, chains: [CHAIN, "solana:localnet"] }],
    [{ address: ADDRESS, chains: ["solana:mainnet"] }],
    [{ address: "nope", chains: [CHAIN] }, { address: ADDRESS, chains: [] }],
    [],
  ];
  const list: WalletCapabilities[] = ["Alpha", "Beta", " "].flatMap((name) =>
    featureLists.flatMap((features) => accountLists.map((accounts) => ({ name, features, accounts }))));
  list.push(wallet({ name: "Solo" }));
  assert.equal(list.length, 61);

  const chains = [CHAIN, "solana:localnet", "solana:mainnet", ""];
  const preferences = [
    undefined,
    { name: "Alpha", address: ADDRESS },
    { name: "Beta", address: OTHER_ADDRESS },
    { name: "Solo", address: ADDRESS },
  ];
  const outcomes: string[] = [];
  let offered = 0;
  for (const chain of chains) {
    for (const preferred of preferences) {
      const matrix = summarizeWalletCompatibilityMatrix(list, chain, preferred === undefined ? {} : { preferred });
      assert.deepEqual(matrix.ranking, bareRanking(list, chain, preferred));
      assert.deepEqual(matrix.choices, matrix.ranking.filter((index) => matrix.rows[index]?.refusals.length === 0));
      for (const row of matrix.rows) {
        const declared = list[row.index] as WalletCapabilities;
        assert.equal(row.choosable, row.refusals.length === 0);
        assert.equal(row.rank !== null, checkCompatibility(declared, chain).ok);
        assert.deepEqual(row.validation, validateWallet(declared).map((error) => error.code));
        assert.equal(row.cells[0]?.status === "pass", checkCompatibility(declared, chain).ok);
      }
      if (matrix.preference.outcome === "matched") assert.equal(matrix.ranking[0], matrix.preference.candidates[0]);
      if (matrix.chain.status !== "in-scope") assert.deepEqual(matrix.choices, []);
      outcomes.push(matrix.preference.outcome);
      offered += matrix.choices.length;
    }
  }
  // Per stored choice, devnet offers nine rows, localnet four and the other chains none.
  assert.equal(offered, 4 * (9 + 4));
  // Row by row: devnet, localnet, mainnet, then the unnamed chain.
  assert.deepEqual(outcomes, [
    "none", "ambiguous", "ambiguous", "matched",
    "none", "unmatched", "ambiguous", "unmatched",
    "none", "ambiguous", "unmatched", "unmatched",
    "none", "unmatched", "unmatched", "unmatched",
  ]);
});
