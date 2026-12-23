import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_FEATURE_SETS,
  MATRIX_CHAINS,
  summarizeWalletCompatibilityMatrix as matrix,
} from "../src/compatibility-matrix.js";
import {
  REQUIRED_FEATURES,
  checkCompatibility,
  selectWallet,
  validateWallet,
  type WalletAccount,
  type WalletCapabilities,
  type WalletError,
} from "../src/standard.js";

// Synthetic declarations only. Keep the trade contract independent of the production defaults.
const DEV = "solana:devnet";
const LOCAL = "solana:localnet";
const TRADE = ["standard:connect", "standard:disconnect", "standard:events", "solana:signTransaction"];
const MESSAGE = "solana:signMessage";
const NO_MESSAGE = "wallet cannot sign a message, so Sign-In With Solana is unavailable";
const FIRST = "1".repeat(31) + "2";
const SECOND = "1".repeat(31) + "3";
const THIRD = "2".repeat(44);

function account(address: string, ...chains: string[]): WalletAccount {
  return { address, chains };
}

function wallet(overrides: Partial<WalletCapabilities> = {}): WalletCapabilities {
  return { name: "Synthetic", features: [...TRADE], accounts: [account(FIRST, DEV)], ...overrides };
}

test("the minimal trade contract works on both matrix chains", () => {
  assert.deepEqual(REQUIRED_FEATURES, TRADE);
  assert.deepEqual(DEFAULT_FEATURE_SETS, [{ id: "bark-trade", features: TRADE }]);
  assert.deepEqual(MATRIX_CHAINS, [DEV, LOCAL]);
  const both = account(FIRST, LOCAL, DEV);
  const candidate = wallet({ features: [...TRADE].reverse(), accounts: [both] });
  assert.deepEqual(validateWallet(candidate), []);
  for (const chain of [DEV, LOCAL]) {
    assert.deepEqual(checkCompatibility(candidate, chain), {
      ok: true, missing: [], usableAccounts: [both], warnings: [NO_MESSAGE],
    });
    assert.deepEqual(selectWallet([candidate], chain), [candidate]);
    assert.deepEqual(matrix([candidate], chain).choices, [0]);
  }
});

test("validation accumulates wallet and account errors in field order", () => {
  const candidate = wallet({
    name: "\t\u00a0", features: [],
    accounts: [account("bad"), account(SECOND), account("short", DEV)],
  });
  const expected: WalletError[] = [
    { code: "no-name", message: "a wallet must be named for the user to choose it" },
    { code: "no-features", message: "a wallet that advertises nothing cannot be used" },
    { code: "invalid-address", message: "account bad is not a valid address" },
    { code: "account-without-chains", message: "account bad declares no chains" },
    { code: "account-without-chains", message: "account " + SECOND + " declares no chains" },
    { code: "invalid-address", message: "account short is not a valid address" },
  ];
  assert.deepEqual(validateWallet(candidate), expected);
  assert.deepEqual(checkCompatibility(candidate, DEV), {
    ok: false, missing: TRADE, usableAccounts: [], warnings: ["wallet has no account on " + DEV, NO_MESSAGE],
  });
  assert.deepEqual(selectWallet([candidate], DEV), []);
});

test("address width and alphabet gate validation and ranking together", () => {
  // Both endpoints represent 32 bytes. Excess leading zeroes also count towards decoded width.
  for (const address of [FIRST, THIRD]) {
    const candidate = wallet({ accounts: [account(address, DEV)] });
    assert.deepEqual(validateWallet(candidate), []);
    assert.deepEqual(checkCompatibility(candidate, DEV).usableAccounts, [account(address, DEV)]);
    assert.deepEqual(selectWallet([candidate], DEV), [candidate]);
  }
  for (const address of [FIRST.slice(1), "1" + FIRST, "0".repeat(32), "z".repeat(44), "1" + THIRD]) {
    const candidate = wallet({ accounts: [account(address, DEV)] });
    assert.deepEqual(validateWallet(candidate).map(error => error.code), ["invalid-address"]);
    assert.deepEqual(checkCompatibility(candidate, DEV).usableAccounts, []);
    assert.deepEqual(selectWallet([candidate], DEV, { name: candidate.name, address }), []);
  }
});

test("every trade feature subset requires exact feature names", () => {
  for (let mask = 0; mask < 16; mask++) {
    const present = TRADE.filter((_, i) => mask & (1 << i));
    const missing = TRADE.filter((_, i) => !(mask & (1 << i)));
    const features = [
      ...present.reverse(), ...missing.map(feature => feature + "V2"), MESSAGE, "solana:signAndSendTransaction",
    ];
    const candidate = wallet({ features });
    assert.deepEqual(validateWallet(candidate), []);
    assert.deepEqual(checkCompatibility(candidate, DEV), {
      ok: mask === 15, missing, usableAccounts: [account(FIRST, DEV)], warnings: [],
    }, "feature mask " + mask);
    assert.deepEqual(selectWallet([candidate], DEV, { name: candidate.name, address: FIRST }),
      mask === 15 ? [candidate] : [], "feature mask " + mask);
  }
});

test("custom columns preserve repeated requirements without relaxing trade eligibility", () => {
  const candidate = wallet({ features: [MESSAGE] });
  const required = ["standard:events", MESSAGE, "standard:connect", "standard:events"];
  assert.deepEqual(checkCompatibility(candidate, DEV, required).missing,
    ["standard:events", "standard:connect", "standard:events"]);
  assert.equal(checkCompatibility(candidate, DEV, [MESSAGE]).ok, true);
  const result = matrix([candidate], DEV, { featureSets: [{ id: "message", features: [MESSAGE] }] });
  assert.equal(result.rows[0].cells[0].status, "pass");
  assert.deepEqual(result.rows[0].refusals, ["missing-required-features"]);
  assert.deepEqual(result.choices, []);
});

test("an accountless descriptor validates but cannot claim a preference", () => {
  const candidate = wallet({ accounts: [] });
  const preferred = { name: candidate.name, address: FIRST };
  assert.deepEqual(validateWallet(candidate), []);
  assert.deepEqual(checkCompatibility(candidate, DEV), {
    ok: false, missing: [], usableAccounts: [], warnings: ["wallet has no account on " + DEV, NO_MESSAGE],
  });
  assert.deepEqual(selectWallet([candidate], DEV, preferred), []);
  assert.deepEqual(matrix([candidate], DEV, { preferred }).preference, { outcome: "unmatched", candidates: [] });
});

test("an empty chain cannot match even an advertised empty chain", () => {
  const candidate = wallet({ accounts: [account(FIRST, "", DEV)] });
  assert.deepEqual(checkCompatibility(candidate, ""), {
    ok: false, missing: [], usableAccounts: [],
    warnings: ["no chain was named, so no account can be used", NO_MESSAGE],
  });
  assert.deepEqual(selectWallet([candidate], "", { name: candidate.name, address: FIRST }), []);
  assert.deepEqual(matrix([candidate], "").rows[0].refusals,
    ["no-usable-account", "feature-set-unmet", "chain-not-named"]);
});

test("an empty name can rank but cannot become a choice", () => {
  // Bare ranking checks compatibility alone. The matrix also enforces validation.
  const unnamed = wallet({ name: "" });
  const preferred = { name: "", address: FIRST };
  const rival = wallet({ features: [...TRADE, MESSAGE] });
  assert.deepEqual(validateWallet(unnamed).map(error => error.code), ["no-name"]);
  assert.equal(checkCompatibility(unnamed, DEV).ok, true);
  assert.deepEqual(selectWallet([rival, unnamed], DEV, preferred), [unnamed, rival]);
  const result = matrix([rival, unnamed], DEV, { preferred });
  assert.deepEqual(result.rows[1].refusals, ["descriptor-invalid"]);
  assert.deepEqual(result.choices, [0]);
});

test("non-array features cannot impersonate a list or claim preference", () => {
  let probes = 0;
  const impostor = {
    length: TRADE.length,
    includes() { probes++; return true; },
  };
  const preferred = { name: "Synthetic", address: FIRST };
  const candidates = [impostor, TRADE.join(" "), null].map(features => ({ ...wallet(), features }));
  const result = matrix([...candidates, wallet()], DEV, { preferred });
  assert.equal(probes, 0);
  assert.deepEqual(result.rows.map(row => row.fault),
    ["features-not-a-list", "features-not-a-list", "features-not-a-list", null]);
  assert.deepEqual(result.preference, { outcome: "matched", candidates: [3] });
  assert.deepEqual(result.ranking, [3]);
  assert.deepEqual(result.choices, [3]);
});

test("unexpected fields cannot override missing capabilities or supply accounts", () => {
  let reads = 0;
  const incomplete = {
    ...wallet({ features: [MESSAGE], accounts: [account(FIRST, LOCAL)] }),
    ok: true, choosable: true, rank: 0, usableAccounts: [account(SECOND, DEV)],
    get preferred(): never { reads++; throw new Error("unexpected access"); },
  };
  // Extra fields are ignored even on otherwise valid descriptors.
  const valid = { ...wallet(), usableAccounts: [account(SECOND, DEV)], choosable: false };
  assert.deepEqual(selectWallet([incomplete, valid], DEV), [valid]);
  const result = matrix([incomplete, valid], DEV, { preferred: { name: valid.name, address: SECOND } });
  assert.equal(reads, 0);
  assert.deepEqual(result.rows[0].refusals, ["missing-required-features", "no-usable-account", "feature-set-unmet"]);
  assert.deepEqual(result.preference, { outcome: "unmatched", candidates: [] });
  assert.deepEqual(result.choices, [1]);
});

test("an unreadable later account invalidates the entire descriptor", () => {
  const partial = wallet({
    accounts: [account(FIRST, DEV), {
      address: SECOND,
      get chains(): never { throw new Error("unreadable chains"); },
    }],
  });
  const preferred = { name: partial.name, address: FIRST };
  const result = matrix([partial], DEV, { preferred });
  assert.equal(result.rows[0].fault, "unreadable");
  assert.deepEqual(result.rows[0].refusals, ["descriptor-malformed"]);
  assert.deepEqual(result.rows[0].cells[0].usableAddresses, []);
  assert.deepEqual(result.preference, { outcome: "unmatched", candidates: [] });
  assert.deepEqual(result.ranking, []);
  assert.deepEqual(result.choices, []);
});

test("duplicate accounts keep their order and count as one wallet", () => {
  // Duplicates are accepted. Each declaration must independently support the requested chain.
  const local = account(FIRST, LOCAL);
  const dev = account(FIRST, DEV);
  const both = account(SECOND, LOCAL, DEV);
  const repeated = account(FIRST, DEV);
  const candidate = wallet({ accounts: [local, dev, both, repeated] });
  const preferred = { name: candidate.name, address: FIRST };
  const rival = wallet({ name: "Rival", features: [...TRADE, MESSAGE] });
  assert.deepEqual(validateWallet(candidate), []);
  assert.deepEqual(checkCompatibility(candidate, DEV).usableAccounts, [dev, both, repeated]);
  assert.deepEqual(checkCompatibility(candidate, LOCAL).usableAccounts, [local, both]);
  const result = matrix([rival, candidate], DEV, { preferred });
  assert.deepEqual(result.rows[1].cells[0].usableAddresses, [FIRST, SECOND, FIRST]);
  assert.deepEqual(result.preference, { outcome: "matched", candidates: [1] });
  assert.deepEqual(result.choices, [1, 0]);
});

test("a duplicate address cannot hide a missing chain declaration", () => {
  const candidate = wallet({ accounts: [account(FIRST, DEV), account(FIRST)] });
  const preferred = { name: candidate.name, address: FIRST };
  assert.deepEqual(validateWallet(candidate).map(error => error.code), ["account-without-chains"]);
  assert.deepEqual(checkCompatibility(candidate, DEV).usableAccounts, [account(FIRST, DEV)]);
  assert.deepEqual(selectWallet([candidate], LOCAL, preferred), []);
  const result = matrix([candidate], DEV, { preferred });
  assert.deepEqual(result.rows[0].refusals, ["descriptor-invalid"]);
  assert.deepEqual(result.choices, []);
});

test("only exposed usable accounts can promote the ranked wallet", () => {
  const first = account(FIRST, DEV);
  const second = account(SECOND, LOCAL, DEV);
  const candidate = wallet({ accounts: [account("bad", DEV), first, account(THIRD, LOCAL), second] });
  const rival = wallet({ name: "Rival", features: [...TRADE, MESSAGE] });
  const list = [rival, candidate];
  // Ranking retains the original descriptor. Only usableAccounts filters its accounts.
  const usable = checkCompatibility(candidate, DEV).usableAccounts;
  assert.deepEqual(usable, [first, second]);
  assert.equal(usable[0], first);
  assert.equal(usable[1], second);
  for (const address of ["bad", THIRD, "1".repeat(31) + "4"]) {
    const preferred = { name: candidate.name, address };
    assert.deepEqual(selectWallet(list, DEV, preferred), [rival, candidate]);
    assert.deepEqual(matrix(list, DEV, { preferred }).preference, { outcome: "unmatched", candidates: [] });
  }
  const result = matrix(list, DEV, { preferred: { name: candidate.name, address: SECOND } });
  assert.deepEqual(result.ranking, [1, 0]);
  assert.deepEqual(result.rows[1].validation, ["invalid-address"]);
  assert.deepEqual(result.choices, [0]);
});

test("a second usable account wins despite an incompatible namesake", () => {
  const chosen = wallet({ accounts: [account(FIRST, DEV), account(SECOND, DEV)] });
  const unsigned = wallet({ features: [MESSAGE], accounts: [account(SECOND, DEV)] });
  const rival = wallet({ name: "Rival", features: [...TRADE, MESSAGE], accounts: [account(SECOND, DEV)] });
  const preferred = { name: chosen.name, address: SECOND };
  const list = [unsigned, rival, chosen];
  assert.deepEqual(selectWallet(list, DEV), [rival, chosen]);
  assert.deepEqual(selectWallet(list, DEV, preferred), [chosen, rival]);
  const result = matrix(list, DEV, { preferred });
  assert.deepEqual(result.preference, { outcome: "matched", candidates: [2] });
  assert.deepEqual(result.choices, [2, 1]);
});

test("separate wallets cannot combine name and address into a match", () => {
  const byName = wallet({ name: "Alpha" });
  const byAddress = wallet({ name: "alpha", accounts: [account(SECOND, DEV)] });
  const rival = wallet({ name: "Rival", features: [...TRADE, MESSAGE] });
  const preferred = { name: "Alpha", address: SECOND };
  const list = [byName, byAddress, rival];
  assert.equal(selectWallet(list, DEV, preferred)[0], rival);
  assert.deepEqual(matrix(list, DEV, { preferred }).preference, { outcome: "unmatched", candidates: [] });
});

test("repeated rankings preserve tied identities and ignore duplicate feature claims", () => {
  const tied = wallet({ name: "Zulu", features: [...TRADE, "solana:signIn"] });
  const twin = structuredClone(tied);
  const noisy = wallet({ name: "Beta", features: [...TRADE, MESSAGE, MESSAGE, "unknown:bonus"] });
  const rich = wallet({ name: "Victor", features: [...TRADE, "solana:signAndSendTransaction", "solana:signIn"] });
  const plain = wallet({ name: "Alpha" });
  const list = [tied, plain, twin, noisy, rich];
  const preferred = { name: tied.name, address: FIRST };
  const before = structuredClone({ list, preferred });
  const expected = [rich, noisy, tied, twin, plain];
  for (let run = 0; run < 3; run++) {
    const ranked = selectWallet(list, DEV, preferred);
    assert.equal(ranked.length, expected.length);
    expected.forEach((candidate, i) => assert.equal(ranked[i], candidate));
    assert.deepEqual({ list, preferred }, before);
    const result = matrix(list, DEV, { preferred });
    assert.deepEqual(result.preference, { outcome: "ambiguous", candidates: [0, 2] });
    assert.deepEqual(result.choices, [4, 3, 0, 2, 1]);
  }
});
