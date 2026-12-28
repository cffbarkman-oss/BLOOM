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

/** A wallet as an extension can really register it: any field can hold anything. */
function untyped(fields: Record<string, unknown>, base = wallet()): WalletCapabilities {
  return { ...base, ...fields } as unknown as WalletCapabilities;
}

function malformedFeatures(features: unknown): WalletCapabilities {
  return untyped({ features });
}

/** Lists every optional feature, so without a fault it outranks a plain wallet. */
function rich(name: string): WalletCapabilities {
  return wallet({ name, features: [...TRADE, ...OPTIONAL] });
}

/** A list with a hole after the given entries. Its includes still finds each of them. */
function holed(...entries: unknown[]): unknown[] {
  const list = [...entries];
  list.length += 1;
  return list;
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

test("non-array features return typed validation errors", () => {
  const inputs = [
    TRADE.join(","), { includes: () => true }, { length: 4, includes: () => true }, null, undefined, 4,
    [...TRADE, 9], holed(...TRADE), Object.assign([], { includes: () => true }),
  ];
  const actual = inputs.map(features => codes(malformedFeatures(features)));
  assert.deepEqual(actual, inputs.map(() => ["no-features"]));
});

test("non-array features cannot impersonate a signer", () => {
  const spoof = malformedFeatures({ length: TRADE.length, includes: () => true });
  assert.deepEqual([checkCompatibility(spoof, DEV).ok, selectWallet([spoof], DEV)], [false, []]);
  // Nothing in the spoof counts as advertised, so every requirement is reported as missing.
  assert.deepEqual(checkCompatibility(spoof, DEV), {
    ok: false, missing: TRADE, usableAccounts: [account(A, DEV)],
    warnings: ["wallet cannot sign a message, so Sign-In With Solana is unavailable"],
  });
  // A real list of strings can carry its own includes too. Only its entries count.
  const forged = (list: string[]): string[] => Object.assign(list, { includes: () => true });
  const unsigned = wallet({ features: forged(TRADE.filter(feature => feature !== SIGN)) });
  assert.deepEqual(checkCompatibility(unsigned, DEV).missing, [SIGN]);
  const elsewhere = wallet({ accounts: [{ address: B, chains: forged([LOCAL]) }] });
  assert.deepEqual(checkCompatibility(elsewhere, DEV).usableAccounts, []);
  assert.deepEqual(selectWallet([unsigned, elsewhere], DEV), []);
});

test("null features fail closed without throwing", () => {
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

test("one malformed descriptor cannot hide or outrank a complete wallet", () => {
  const good = wallet({ name: "Good" });
  const rival = wallet({ name: "Rival", features: [...TRADE, MESSAGE] });
  const intact = rich("Bad");
  // Without a fault this wallet ranks first. Only its fault can explain why it is gone below.
  assert.deepEqual(selectWallet([good, intact], DEV), [intact, good]);

  const names: [string, unknown][] = [
    ["null", null], ["absent", undefined], ["a number", 1], ["a list", ["Bad"]],
    ["a lookalike", { trim: () => "Bad", localeCompare: () => -1 }],
  ];
  const features: [string, unknown][] = [
    ["null", null], ["absent", undefined], ["joined text", intact.features.join(" ")],
    ["a forged list", { length: 4, includes: () => true }],
    ["a list with a forged includes", Object.assign([null], { includes: () => true })],
    ["a list with a number", [...intact.features, 9]], ["a list with a hole", holed(...intact.features)],
  ];
  const accounts: [string, unknown][] = [
    ["null", null], ["absent", undefined], ["text", A], ["one account outside a list", account(A, DEV)],
    ["a forged list", { length: 1, filter: () => [account(A, DEV)], [Symbol.iterator]: () => [account(A, DEV)].values() }],
    ["a list with a forged filter", Object.assign([null], { filter: () => [account(A, DEV)] })],
    ["a null account", [null]], ["a text account", [A]], ["only a hole", holed()],
    ["an account without an address", [{ chains: [DEV] }]], ["a boxed address", [{ address: Object(A), chains: [DEV] }]],
    ["a function account", [Object.assign(() => undefined, account(A, DEV))]],
  ];
  const chains: [string, unknown][] = [
    ["null", null], ["absent", undefined], ["the chain as text", DEV], ["text around the chain", "not-" + DEV + "-at-all"],
    ["a forged list", { length: 1, includes: () => true }], ["a list with a null", [DEV, null]],
    ["a list with a hole", holed(DEV)],
  ];
  const everything: WalletErrorCode[] = ["no-name", "no-features", "invalid-address"];
  type Case = [string, WalletCapabilities, WalletErrorCode[]];
  const cases: Case[] = [
    ...names.map(([label, value]): Case =>
      ["name: " + label, untyped({ name: value }, intact), ["no-name"]]),
    ...features.map(([label, value]): Case =>
      ["features: " + label, untyped({ features: value }, intact), ["no-features"]]),
    ...accounts.map(([label, value]): Case =>
      ["accounts: " + label, untyped({ accounts: value }, intact), ["invalid-address"]]),
    ...chains.map(([label, value]): Case =>
      ["chains: " + label, untyped({ accounts: [{ address: A, chains: value }] }, intact), ["account-without-chains"]]),
    ...[null, undefined, 7, "Bad", true].map((value): Case =>
      ["wallet: " + String(value), value as unknown as WalletCapabilities, everything]),
    // A function has a text name of its own, so with these fields it only lacks being an object.
    ["wallet: a function", Object.assign(function Bad() {}, { features: intact.features, accounts: intact.accounts }), everything],
  ];

  for (const [label, bad, expected] of cases) {
    assert.deepEqual(codes(bad), expected, label);
    // A name is not a capability, so only that fault leaves the check passing.
    assert.equal(checkCompatibility(bad, DEV).ok, expected.join() === "no-name", label);
    for (const preferred of [undefined, { name: "Bad", address: A }]) {
      for (const list of [[bad, good], [good, bad], [bad, good, bad]]) {
        const ranked = selectWallet(list, DEV, preferred);
        assert.deepEqual(ranked.map(entry => entry.name), ["Good"], label);
        assert.equal(ranked[0], good, label);
      }
    }
    // Under the stored name it is no second claimant. The honest wallet still moves to the top.
    const namesake = expected.includes("no-name") ? bad : untyped({ name: "Good" }, bad);
    assert.deepEqual(selectWallet([rival, namesake, good], DEV, { name: "Good", address: A }), [good, rival], label);
  }
  // All of them together still leave the complete wallets in their usual order.
  const crowd = cases.map(([, bad]) => bad);
  assert.deepEqual(selectWallet([...crowd, good, ...crowd, rival], DEV), [rival, good]);
});

test("unreadable account entries are dropped while a readable account still ranks", () => {
  const usable = account(B, DEV);
  const local = account(C, LOCAL);
  const accounts = [
    null, B, { chains: [DEV] }, { address: 5, chains: [DEV] }, [usable],
    account("nope", DEV), local, usable, { address: A, chains: DEV },
  ];
  const mixed = Object.freeze(untyped({ name: "Mixed", accounts: Object.freeze(accounts) }));
  assert.deepEqual(validateWallet(mixed), [
    ...[0, 1, 2, 3, 4].map(position => ({ code: "invalid-address", message: "account entry " + position + " has no readable address" })),
    { code: "invalid-address", message: "account nope is not a valid address" },
    { code: "account-without-chains", message: "account " + A + " declares no chains" },
  ]);
  const check = checkCompatibility(mixed, DEV);
  assert.equal(check.ok, true);
  assert.equal(check.usableAccounts.length, 1);
  assert.equal(check.usableAccounts[0], usable);

  // The caller gets its own object back, with every declared entry. Only a usable address promotes it.
  const richer = rich("Richer");
  const byUsable = selectWallet([richer, mixed], DEV, { name: "Mixed", address: B });
  assert.deepEqual(byUsable.map(entry => entry.name), ["Mixed", "Richer"]);
  assert.equal(byUsable[0], mixed);
  assert.equal(mixed.accounts, accounts);
  for (const address of [A, C, "nope"]) {
    assert.deepEqual(selectWallet([richer, mixed], DEV, { name: "Mixed", address }), [richer, mixed], address);
  }
});

test("a wallet that throws when read loses only its own place", () => {
  const good = wallet({ name: "Good" });
  const fail = (): never => { throw new Error("hostile getter"); };
  const throwing = (base: object, field: string): never => Object.defineProperty({ ...base }, field, { get: fail }) as never;
  const revoked = Proxy.revocable(rich("Bad"), {});
  revoked.revoke();
  const revokedList = Proxy.revocable([...TRADE], {});
  revokedList.revoke();
  const hostile: [string, WalletCapabilities][] = [
    ...["name", "features", "accounts"].map((field): [string, WalletCapabilities] => [field, throwing(rich("Bad"), field)]),
    ...["address", "chains"].map((field): [string, WalletCapabilities] =>
      ["account " + field, wallet({ accounts: [account(A, DEV), throwing(account(B, DEV), field)] })]),
    ["revoked wallet", revoked.proxy],
    ["revoked features", wallet({ features: revokedList.proxy })],
    ["one feature", malformedFeatures(Object.defineProperty([...TRADE], 0, { get: fail }))],
  ];
  for (const [label, bad] of hostile) {
    // The fault is real: the check itself throws. Only the ranking has other wallets to protect.
    if (label !== "name") assert.throws(() => checkCompatibility(bad, DEV), label);
    for (const list of [[bad, good], [good, bad]]) {
      const ranked = selectWallet(list, DEV, { name: "Bad", address: A });
      assert.equal(ranked.length, 1, label);
      assert.equal(ranked[0], good, label);
    }
  }
});

test("each field is read once and that one answer decides everything", () => {
  const good = wallet({ name: "Good" });
  let reads = 0;
  /** Replaces one field or entry with a getter that gives the first answer once and then the later one. */
  const turning = (holder: object, key: string, first: unknown, later: unknown): never => {
    reads = 0;
    return Object.defineProperty(holder, key, { get: () => reads++ === 0 ? first : later }) as never;
  };
  type Turn = (holder: object, key: string, intact: unknown) => never;
  const full = [...TRADE, ...OPTIONAL];
  const places: [string, (turn: Turn) => WalletCapabilities][] = [
    ["name", turn => turn(rich("Zed"), "name", "Zed")],
    ["features", turn => turn(rich("Zed"), "features", full)],
    ["accounts", turn => turn(rich("Zed"), "accounts", [account(A, DEV)])],
    ["one feature", turn => ({ ...rich("Zed"), features: turn([...full], "3", SIGN) })],
    ["one account", turn => ({ ...rich("Zed"), accounts: turn([null], "0", account(A, DEV)) })],
    ["address", turn => ({ ...rich("Zed"), accounts: [turn(account(A, DEV), "address", A)] })],
    ["chains", turn => ({ ...rich("Zed"), accounts: [turn(account(A, DEV), "chains", [DEV])] })],
    ["one chain", turn => ({ ...rich("Zed"), accounts: [{ address: A, chains: turn([DEV], "0", DEV) }] })],
  ];
  const zed = { name: "Zed", address: A };
  for (const [label, build] of places) {
    const sound = (): WalletCapabilities => build((holder, key, intact) => turning(holder, key, intact, null));
    const faulty = (): WalletCapabilities => build((holder, key, intact) => turning(holder, key, null, intact));

    const kept = sound();
    const ranked = selectWallet([good, kept], DEV, zed);
    assert.equal(reads, 1, label);
    assert.equal(ranked.length, 2, label);
    assert.equal(ranked[0], kept, label);
    assert.deepEqual(codes(sound()), [], label);
    assert.equal(reads, 1, label);
    assert.equal(checkCompatibility(sound(), DEV).ok, true, label);
    assert.equal(reads, label === "name" ? 0 : 1, label);

    // An answer that turns good later is too late.
    const refused = selectWallet([good, faulty()], DEV, zed);
    assert.equal(reads, 1, label);
    assert.equal(refused.length, 1, label);
    assert.equal(refused[0], good, label);
    assert.equal(codes(faulty()).length, 1, label);
    assert.equal(reads, 1, label);
  }

  // Only the address that was checked can claim the stored choice.
  const rival = rich("Rival");
  const order = (list: WalletCapabilities[], address: string): string[] =>
    selectWallet(list, DEV, { name: "Zed", address }).map(entry => list.indexOf(entry) === 0 ? "other" : "turning");
  for (const later of [B, "nope", null]) {
    const moved = (): WalletCapabilities => wallet({ name: "Zed", accounts: [turning(account(A, DEV), "address", A, later)] });
    assert.deepEqual(order([rival, moved()], A), ["turning", "other"], String(later));
    assert.deepEqual(order([rival, moved()], later ?? "null"), ["other", "turning"], String(later));
  }
  // Optional features listed only on a later read earn no place, and dropping them later costs none.
  const listing = (first: string[], later: string[]): WalletCapabilities => turning(wallet({ name: "Zed" }), "features", first, later);
  assert.deepEqual(order([good, listing(TRADE, full)], C), ["other", "turning"]);
  assert.deepEqual(order([good, listing(full, TRADE)], C), ["turning", "other"]);
  // Both errors of one account name the same address.
  assert.deepEqual(validateWallet(wallet({ accounts: [turning(account("nope"), "address", "nope", A)] })), [
    { code: "invalid-address", message: "account nope is not a valid address" },
    { code: "account-without-chains", message: "account nope declares no chains" },
  ]);
});

test("neither inherited entries nor a forged iterator can fill a hole in a list", () => {
  const good = wallet({ name: "Good" });
  const usable = account(A, DEV);
  const full = [...TRADE, ...OPTIONAL];
  const inheriting = (list: unknown[], entries: unknown[]): unknown[] =>
    Object.setPrototypeOf(list, Object.assign(Object.create(Array.prototype) as object, entries)) as unknown[];
  const iterating = (list: unknown[], entries: unknown[]): unknown[] =>
    Object.assign(list, { [Symbol.iterator]: () => entries.values() });
  /** Lists with a hole. Each seems to hold all the given entries when it is asked another way. */
  const gapped = (entries: unknown[]): [string, unknown[]][] => [
    ["only inherited entries", inheriting(new Array<unknown>(entries.length), entries)],
    ["one inherited entry", inheriting(holed(...entries), [...entries, entries[0]])],
    ["an iterator over nothing", iterating(new Array<unknown>(entries.length), entries)],
    ["an iterator that skips the hole", iterating(holed(...entries), entries)],
    // A key that is not the plain number of a place inside the list is no entry.
    ...["extra", "-1", "0" + entries.length, entries.length + ".0", String(2 ** 32 - 1)].map((key): [string, unknown[]] =>
      ["a stray key " + key, Object.assign(holed(...entries), { [key]: entries[0] })]),
    // Walking this length would take many seconds, or all the memory there is.
    ["billions of holes", Object.assign(new Array<unknown>(2 ** 32 - 1), entries)],
  ];

  for (const [label, features] of gapped(full)) {
    const bad = untyped({ features }, rich("Bad"));
    assert.deepEqual(codes(bad), ["no-features"], label);
    assert.deepEqual(checkCompatibility(bad, DEV).missing, TRADE, label);
    assert.deepEqual(selectWallet([bad, good], DEV, { name: "Bad", address: A }), [good], label);
  }
  for (const [label, chains] of gapped([DEV])) {
    const bad = untyped({ accounts: [{ address: A, chains }] }, rich("Bad"));
    assert.deepEqual(codes(bad), ["account-without-chains"], label);
    assert.deepEqual(checkCompatibility(bad, DEV).usableAccounts, [], label);
    assert.deepEqual(selectWallet([bad, good], DEV, { name: "Bad", address: A }), [good], label);
  }
  // An account the list does hold stays usable beside a hole. The others only seem to be there.
  for (const [label, accounts] of gapped([account(B, DEV), account(C, DEV)])) {
    const own = Object.hasOwn(accounts, 0);
    const mixed = untyped({ accounts }, rich("Mixed"));
    assert.deepEqual(validateWallet(mixed), [
      { code: "invalid-address", message: "accounts has a hole, so not every address can be read" },
    ], label);
    assert.equal(checkCompatibility(mixed, DEV).usableAccounts.length, own ? 2 : 0, label);
    assert.deepEqual(selectWallet([mixed, good], DEV).map(entry => entry.name), own ? ["Mixed", "Good"] : ["Good"], label);
  }
  const beside = untyped({ accounts: inheriting(holed(usable), [usable, account(B, DEV)]) });
  const check = checkCompatibility(beside, DEV);
  assert.equal(check.usableAccounts.length, 1);
  assert.equal(check.usableAccounts[0], usable);
  const rival = rich("Rival");
  assert.equal(selectWallet([rival, beside], DEV, { name: beside.name, address: A })[0], beside);
  assert.equal(selectWallet([rival, beside], DEV, { name: beside.name, address: B })[0], rival);

  // A complete list needs no iterator, and an extra key takes nothing from it.
  const fail = (): never => { throw new Error("hostile iterator"); };
  const odd = <Entry>(list: Entry[]): Entry[] => Object.assign(list, { [Symbol.iterator]: fail, extra: 9 });
  const complete = wallet({ features: odd([...full]), accounts: odd([{ address: A, chains: odd([DEV]) }]) });
  assert.deepEqual(codes(complete), []);
  assert.equal(checkCompatibility(complete, DEV).ok, true);
  assert.equal(selectWallet([good, complete], DEV)[0], complete);
});

test("every malformed field is reported at once in field order", () => {
  const broken = untyped({
    name: 5, features: TRADE.join(" "), accounts: [{ address: "bad", chains: null }, null, { address: A, chains: DEV }],
  });
  assert.deepEqual(codes(broken), [
    "no-name", "no-features", "invalid-address", "account-without-chains", "invalid-address", "account-without-chains",
  ]);
  // Without a list there is no account to judge, so only the list itself is reported.
  assert.deepEqual(validateWallet(untyped({ name: null, features: {}, accounts: null })), [
    { code: "no-name", message: "a wallet must be named for the user to choose it" },
    { code: "no-features", message: "a wallet that advertises nothing cannot be used" },
    { code: "invalid-address", message: "accounts is not a list, so no address can be read" },
  ]);
});
