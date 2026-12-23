import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REQUIRED_FEATURES,
  checkCompatibility,
  selectWallet,
  validateWallet,
  type WalletAccount,
  type WalletCapabilities,
  type WalletError,
  type WalletErrorCode,
} from "../src/standard.js";

// Synthetic addresses with 31 leading zero bytes and distinct final bytes.
const A = "1".repeat(31) + "2";
const B = "1".repeat(31) + "3";
const C = "1".repeat(31) + "4";
const DEV = "solana:devnet";
const LOCAL = "solana:localnet";
const SIGN = "solana:signTransaction";
const MESSAGE = "solana:signMessage";
const TRADE = ["standard:connect", "standard:disconnect", "standard:events", SIGN];
const OPTIONAL = [MESSAGE, "solana:signIn", "solana:signAndSendTransaction"];
const PROTOTYPE_KEYS = ["__proto__", "constructor", "prototype"];
const ERROR_CODES: Record<WalletErrorCode, true> = {
  "no-name": true,
  "no-features": true,
  "invalid-address": true,
  "account-without-chains": true,
};

function account(address: string, ...chains: string[]): WalletAccount {
  return { address, chains };
}

function wallet(overrides: Partial<WalletCapabilities> = {}): WalletCapabilities {
  return { name: "Synthetic", features: [...TRADE], accounts: [account(A, DEV)], ...overrides };
}

function codes(declaration: WalletCapabilities): WalletErrorCode[] {
  const errors: WalletError[] = validateWallet(declaration);
  return errors.map(({ code, message }) => {
    assert.ok(Object.hasOwn(ERROR_CODES, code));
    assert.match(message, /\S/);
    return code;
  });
}

function omissions(missing: string): string[][] {
  const rest = TRADE.filter(feature => feature !== missing);
  return [rest, [...rest, "vendor:extra", missing + ":v2", missing.toUpperCase(), " " + missing]];
}

function malformedFeatures(features: unknown): WalletCapabilities {
  return { ...wallet(), features } as WalletCapabilities;
}

test("the trade requirements pin four exact feature identifiers", () => {
  assert.deepEqual(REQUIRED_FEATURES, TRADE);
});

test("unknown extensions preserve a complete localnet declaration", () => {
  const declared = wallet({
    features: ["vendor:extra", ...TRADE, SIGN + ":v2"],
    accounts: [account(B, LOCAL)],
  });
  assert.deepEqual(codes(declared), []);
  assert.deepEqual(selectWallet([wallet(), declared], LOCAL), [declared]);
});

test("each single omission defeats extensions and stored preferences", () => {
  const fallback = wallet({ name: "Fallback" });
  for (const missing of TRADE) {
    for (const features of omissions(missing)) {
      const partial = wallet({ features });
      const check = checkCompatibility(partial, DEV);
      assert.equal(check.ok, false, missing);
      assert.deepEqual(check.missing, [missing]);
      assert.deepEqual(selectWallet([partial, fallback], DEV, { name: partial.name, address: A }), [fallback]);
    }
  }
});

test("all optional signers together cannot replace transaction signing", () => {
  const features = [...TRADE.filter(feature => feature !== SIGN), ...OPTIONAL];
  const partial = wallet({ features });
  assert.deepEqual(checkCompatibility(partial, DEV), {
    ok: false, missing: [SIGN], usableAccounts: [account(A, DEV)], warnings: [],
  });
  assert.deepEqual(selectWallet([partial], DEV), []);
});

test("every feature subset reports omissions in contract order", () => {
  for (let mask = 0; mask < 2 ** TRADE.length; mask++) {
    const present = TRADE.filter((_, index) => mask & (1 << index));
    const missing = TRADE.filter(feature => !present.includes(feature));
    const expected = {
      ok: missing.length === 0, missing, usableAccounts: [account(A, DEV)], warnings: [],
    };
    const noisy = [MESSAGE, ...present, "vendor:extra", ...present];
    for (const features of [noisy, [...noisy].reverse()]) {
      const declaration = wallet({ features });
      const before = [...features];
      const first = checkCompatibility(declaration, DEV);
      assert.deepEqual(first, expected);
      assert.deepEqual(checkCompatibility(declaration, DEV), first);
      assert.deepEqual(declaration.features, before);
    }
  }
});

test("custom feature checks cannot relax the next trade check", () => {
  const messageOnly = wallet({ features: [MESSAGE, "standard:connect"] });
  const login = ["standard:connect", MESSAGE];
  assert.equal(checkCompatibility(messageOnly, DEV, login).ok, true);
  assert.deepEqual(checkCompatibility(messageOnly, DEV).missing, ["standard:disconnect", "standard:events", SIGN]);
  assert.deepEqual(selectWallet([messageOnly], DEV), []);
  assert.deepEqual(checkCompatibility(wallet(), DEV, login).missing, [MESSAGE]);
});

test("usable accounts preserve declaration order within each chain", () => {
  const local = account(B, LOCAL);
  const dual = account(C, DEV, LOCAL);
  const dev = account(A, DEV);
  const declared = wallet({ accounts: [local, dual, dev] });
  assert.deepEqual(checkCompatibility(declared, DEV).usableAccounts, [dual, dev]);
  assert.deepEqual(checkCompatibility(declared, LOCAL).usableAccounts, [local, dual]);
});

test("editing one compatibility report cannot change subsequent reports", () => {
  const partial = wallet({ features: ["standard:events"] });
  const report = checkCompatibility(partial, DEV);
  report.missing.length = 0;
  report.usableAccounts.push(account(B, DEV));
  report.warnings.length = 0;
  assert.deepEqual(checkCompatibility(partial, DEV), {
    ok: false,
    missing: ["standard:connect", "standard:disconnect", SIGN],
    usableAccounts: [account(A, DEV)],
    warnings: ["wallet cannot sign a message, so Sign-In With Solana is unavailable"],
  });
});

test("a preference cannot supply a missing usable account", () => {
  const fallback = wallet({ name: "Fallback" });
  for (const accounts of [[], [account(B, LOCAL)], [account("bad", DEV)]]) {
    const rich = wallet({ accounts, features: [...TRADE, ...OPTIONAL] });
    const preferred = { name: rich.name, address: B };
    assert.deepEqual(checkCompatibility(rich, DEV).usableAccounts, []);
    assert.deepEqual(selectWallet([rich, fallback], DEV, preferred), [fallback]);
  }
});

test("stored name and address cannot come from different wallets", () => {
  const rich = wallet({ name: "Rich", features: [...TRADE, MESSAGE], accounts: [account(B, DEV)] });
  const plain = wallet();
  const list = [plain, rich];
  const before = structuredClone(list);
  const ranked = selectWallet(list, DEV, { name: plain.name, address: B });
  assert.deepEqual(ranked, [rich, plain]);
  assert.deepEqual(list, before);
});

test("an unsigned namesake cannot obscure a second usable account", () => {
  const preferred = { name: "Saved", address: B };
  const saved = wallet({ name: preferred.name, accounts: [account(A, DEV), account(B, DEV)] });
  const unsigned = wallet({ ...saved, features: [...TRADE.filter(feature => feature !== SIGN), ...OPTIONAL] });
  const rich = wallet({ features: [...TRADE, MESSAGE] });
  const ranked = selectWallet([unsigned, rich, saved], DEV, preferred);
  assert.deepEqual(ranked, [saved, rich]);
  assert.equal(ranked[0], saved);
});

test("equal inputs retain exact wallet identities across ranking ties", () => {
  const list = [
    wallet({ accounts: [account(B, DEV)] }),
    wallet({ features: [...TRADE, MESSAGE] }),
    wallet({ features: [...TRADE].reverse(), accounts: [account(C, DEV)] }),
  ];
  const before = structuredClone(list);
  for (const input of [list, list, structuredClone(list)]) {
    const ranked = selectWallet(input, DEV);
    assert.deepEqual(ranked.map(candidate => input.indexOf(candidate)), [1, 0, 2]);
    assert.deepEqual(input, before);
  }
});

test("an empty name remains a typed error with extensions", () => {
  for (const features of [TRADE, [...TRADE, ...OPTIONAL, "vendor:extra"]]) {
    assert.deepEqual(codes(wallet({ name: "", features })), ["no-name"]);
  }
});

test("extensions cannot hide independent errors on different accounts", () => {
  const accounts = [account(A, DEV), account("bad", DEV), account(B)];
  const declared = wallet({ features: [...TRADE, "vendor:extra"], accounts });
  assert.deepEqual(codes(declared), ["invalid-address", "account-without-chains"]);
});

test("prototype keys cannot supply a missing signing feature", () => {
  for (const key of PROTOTYPE_KEYS) {
    const unsigned = {
      ...wallet({ features: TRADE.filter(feature => feature !== SIGN) }),
      [key]: { features: [...TRADE] },
    };
    assert.deepEqual(checkCompatibility(unsigned, DEV).missing, [SIGN]);
    assert.deepEqual(selectWallet([unsigned], DEV), []);
    assert.equal(Object.getPrototypeOf(unsigned), Object.prototype);
  }
});

// The only feature-related WalletErrorCode is currently "no-features".
test("validation rejects every single omission with no-features", {
  todo: "F9 partial and unknown-only lists pass validation, packages/wallet/src/standard.ts:67",
}, () => {
  const partials = [...TRADE.flatMap(omissions), ["vendor:extra"]];
  const actual = partials.map(features => codes(wallet({ features })));
  assert.deepEqual(actual, partials.map(() => ["no-features"]));
});

test("validation rejects repeated account addresses", {
  todo: "F9 duplicate accounts pass validation, packages/wallet/src/standard.ts:70",
}, () => {
  const duplicate = wallet({ accounts: [account(A, DEV), account(A, DEV)] });
  assert.ok(codes(duplicate).length > 0);
});

test("validation rejects prototype pollution keys", {
  todo: "F9 prototype keys pass validation, packages/wallet/src/standard.ts:62",
}, () => {
  const hostile = PROTOTYPE_KEYS.map(key => ({
    ...wallet(), [key]: { prototype: { features: [SIGN] } },
  }));
  assert.deepEqual(hostile.map(item => codes(item).length > 0), [true, true, true]);
});

test("non-array features return typed validation errors", {
  todo: "F9 strings and objects pass feature validation, packages/wallet/src/standard.ts:67",
}, () => {
  const inputs = [TRADE.join(","), { includes: () => true }];
  const actual = inputs.map(features => codes(malformedFeatures(features)));
  assert.deepEqual(actual, inputs.map(() => ["no-features"]));
});

test("non-array features cannot impersonate a signer", {
  todo: "F9 forged includes grants compatibility and ranking, packages/wallet/src/standard.ts:105",
}, () => {
  const spoof = malformedFeatures({ length: TRADE.length, includes: () => true });
  assert.deepEqual([checkCompatibility(spoof, DEV).ok, selectWallet([spoof], DEV)], [false, []]);
});

test("null features fail closed without throwing", {
  todo: "F9 null features throw TypeError, packages/wallet/src/standard.ts:67 and :105",
}, () => {
  const invalid = malformedFeatures(null);
  // Exercise all three entry points even when the first throws.
  const probes = [
    () => codes(invalid),
    () => checkCompatibility(invalid, DEV).ok,
    () => selectWallet([invalid], DEV),
  ];
  const results = probes.map(probe => {
    try { return probe(); } catch (error) { return { thrown: error }; }
  });
  assert.deepEqual(results, [["no-features"], false, []]);
});

test("invalid descriptors stay out of the ranking", {
  todo: "F9 selection bypasses descriptor validation, packages/wallet/src/standard.ts:149",
}, () => {
  const unnamed = wallet({ name: "" });
  const duplicate = wallet({ accounts: [account(A, DEV), account(A, DEV)] });
  const hostile = { ...wallet(), ["__proto__"]: { features: [SIGN] } };
  const fallback = wallet({ name: "Fallback" });
  assert.deepEqual(selectWallet([unnamed, duplicate, hostile, fallback], DEV), [fallback]);
});
