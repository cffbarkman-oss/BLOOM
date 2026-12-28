import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_FEATURE_SETS,
  MATRIX_CHAINS,
  MATRIX_LIST_LIMIT,
  summarizeWalletCompatibilityMatrix,
  type ChoiceRefusal,
  type MatrixOptions,
  type PreferenceOutcome,
  type WalletCompatibilityMatrix,
} from "../src/compatibility-matrix.js";
import {
  checkCompatibility,
  selectWallet,
  validateWallet,
  type WalletCapabilities,
  type WalletErrorCode,
} from "../src/standard.js";

// These tests run the bare checks and the matrix on the same wallets, and follow the stored choice
// through both. The sibling files cover each fault code and each layer alone.
//
// Each layer refuses only what it documents:
// - validateWallet judges what the descriptor says about itself. A missing trade feature, an empty
//   account list or an unsupported chain is not an error there.
// - checkCompatibility and selectWallet refuse those. They have no list of supported chains, so a
//   wallet that declares solana:mainnet is compatible with it as a fact.
// - The matrix alone withholds the offer on every chain except devnet and localnet.
//
// Synthetic descriptors only: no keys, no signing, no network. The trade list is a literal, so an
// edit to the production requirements cannot move the expectations with it.
const DEV = "solana:devnet";
const LOCAL = "solana:localnet";
const TESTNET = "solana:testnet";
const MAINNET = "solana:mainnet";
const SIGN = "solana:signTransaction";
const TRADE = ["standard:connect", "standard:disconnect", "standard:events", SIGN];
const MESSAGE = "solana:signMessage";
const SIGN_IN = "solana:signIn";
const FIRST = "1".repeat(31) + "2";
const SECOND = "1".repeat(31) + "3";
const STORED = { name: "Usual", address: FIRST };

function wallet(overrides: Partial<WalletCapabilities> = {}): WalletCapabilities {
  return { name: "Usual", features: [...TRADE], accounts: [{ address: FIRST, chains: [DEV] }], ...overrides };
}

/** Outranks a plain wallet on features, so a promoted stored choice is always visible. */
function rival(...chains: string[]): WalletCapabilities {
  return wallet({ name: "Rival", features: [...TRADE, MESSAGE], accounts: [{ address: FIRST, chains }] });
}

/** Calls the matrix as untyped code would. */
function summarize(wallets: readonly unknown[], options?: unknown, chain: unknown = DEV): WalletCompatibilityMatrix {
  return summarizeWalletCompatibilityMatrix(wallets, chain as string, options as MatrixOptions);
}

/** The order selectWallet gives, as input positions. Each position must hold its own object. */
function bareRanking(list: readonly WalletCapabilities[], chain: unknown, preferred?: typeof STORED): number[] {
  return selectWallet([...list], chain as string, preferred).map((ranked) => list.indexOf(ranked));
}

/** Every object reachable from a value, the value included. */
function objectsIn(value: unknown, seen = new Set<object>()): Set<object> {
  if (typeof value !== "object" || value === null || seen.has(value)) return seen;
  seen.add(value);
  for (const held of Object.values(value)) objectsIn(held, seen);
  return seen;
}

test("a wallet that fails one requirement is refused by every later layer despite the stored choice", () => {
  const accounts = (address: string, ...chains: string[]): Partial<WalletCapabilities> => ({ accounts: [{ address, chains }] });
  const noFeature: ChoiceRefusal[] = ["missing-required-features", "feature-set-unmet"];
  const noAccount: ChoiceRefusal[] = ["no-usable-account", "feature-set-unmet"];
  /** What the wallet gets wrong, then its validation codes, missing features and row refusals. */
  type Case = [string, Partial<WalletCapabilities>, WalletErrorCode[], string[], ChoiceRefusal[]];
  const cases: Case[] = [
    ...TRADE.map((gone): Case =>
      ["without " + gone, { features: [...TRADE.filter((feature) => feature !== gone), MESSAGE, SIGN_IN] }, [], [gone], noFeature]),
    ["no features", { features: [] }, ["no-features"], TRADE, ["descriptor-invalid", ...noFeature]],
    ["no accounts", { accounts: [] }, [], [], noAccount],
    // An address is compared as declared: surrounding space is never trimmed away to make it valid.
    ...["", "nope", " " + FIRST, FIRST + " ", FIRST + "\n", "0" + FIRST.slice(1)].map((address): Case =>
      ["address " + JSON.stringify(address), accounts(address, DEV), ["invalid-address"], [], ["descriptor-invalid", ...noAccount]]),
    ["no chains", accounts(FIRST), ["account-without-chains"], [], ["descriptor-invalid", ...noAccount]],
    // Only the exact chain text counts, whatever the account declares instead.
    ...[MAINNET, TESTNET, LOCAL, "SOLANA:DEVNET", " " + DEV, DEV + " ", DEV + "2", "solana", "solana:*", "devnet", ""]
      .map((chain): Case => ["chain " + JSON.stringify(chain), accounts(FIRST, chain), [], [], noAccount]),
  ];
  const fallback = wallet({ name: "Fallback" });
  for (const [label, overrides, codes, missing, refusals] of cases) {
    const refused = wallet(overrides);
    assert.deepEqual(validateWallet(refused).map((error) => error.code), codes, label);
    const check = checkCompatibility(refused, DEV);
    assert.equal(check.ok, false, label);
    assert.deepEqual(check.missing, missing, label);
    assert.deepEqual(check.usableAccounts, missing.length > 0 ? refused.accounts : [], label);
    assert.deepEqual(bareRanking([refused, fallback], DEV, STORED), [1], label);

    const matrix = summarize([refused, fallback], { preferred: STORED });
    assert.deepEqual(matrix.rows.map((row) => row.refusals), [refusals, []], label);
    assert.deepEqual(matrix.preference, { outcome: "unmatched", candidates: [] }, label);
    assert.deepEqual(matrix.choices, [1], label);
  }
});

test("each chain judges the same wallets and stored choice again", () => {
  const list = [
    rival(DEV, LOCAL, TESTNET, MAINNET),
    wallet({ accounts: [{ address: FIRST, chains: [DEV, LOCAL, MAINNET] }] }),
    // The same name again. It holds the stored address on localnet only, and another one on devnet.
    wallet({ accounts: [{ address: SECOND, chains: [DEV] }, { address: FIRST, chains: [LOCAL] }] }),
  ];
  const cases: [unknown, PreferenceOutcome, number[], number[]][] = [
    [DEV, "matched", [1], [1, 0, 2]],
    [LOCAL, "ambiguous", [1, 2], [0, 1, 2]],
    [TESTNET, "unmatched", [], [0]],
    [MAINNET, "matched", [1], [1, 0]],
    ["SOLANA:DEVNET", "unmatched", [], []],
    ["", "unmatched", [], []],
    [null, "unmatched", [], []],
  ];
  for (const [chain, outcome, candidates, ranking] of cases) {
    const label = String(chain);
    const matrix = summarize(list, { preferred: STORED }, chain);
    assert.deepEqual(matrix.preference, { outcome, candidates }, label);
    assert.deepEqual(matrix.ranking, ranking, label);
    assert.deepEqual(bareRanking(list, chain, STORED), ranking, label);
    assert.deepEqual(list.map((declared) => checkCompatibility(declared, chain as string).ok), list.map((_, at) => ranking.includes(at)), label);

    // A match on mainnet stays a fact about the wallet. Nothing is offered there, with any columns.
    const offered = chain === DEV || chain === LOCAL;
    assert.equal(MATRIX_CHAINS.includes(label), offered, label);
    for (const featureSets of [undefined, [], [{ id: "connect", features: ["standard:connect"] }]]) {
      assert.deepEqual(summarize(list, { preferred: STORED, featureSets }, chain).choices, offered ? ranking : [], label);
    }
  }
});

test("only a single claimant is moved up, however many wallets claim the stored choice", () => {
  for (const claimants of [0, 1, 2, 3, 4, 5, MATRIX_LIST_LIMIT + 1]) {
    const claims = Array.from({ length: claimants }, () => wallet());
    const list = [rival(DEV), ...claims];
    const positions = claims.map((_, at) => at + 1);
    const ranking = claimants === 1 ? [1, 0] : [0, ...positions];
    const outcome: PreferenceOutcome = claimants === 0 ? "unmatched" : claimants === 1 ? "matched" : "ambiguous";

    const matrix = summarize(list, { preferred: STORED });
    // Each claimant is listed, so the user can be shown all of them.
    assert.deepEqual(matrix.preference, { outcome, candidates: positions }, claimants + " claimants");
    assert.deepEqual(matrix.ranking, ranking, claimants + " claimants");
    assert.deepEqual(matrix.choices, ranking, claimants + " claimants");
    assert.deepEqual(bareRanking(list, DEV, STORED), ranking, claimants + " claimants");
  }
});

test("a stored choice matches its exact text and nothing that only looks like it", () => {
  // Base58 is case sensitive: these two addresses differ only in case and are different accounts.
  const upper = "1".repeat(31) + "A";
  const lower = upper.toLowerCase();
  const at = (address: string): WalletCapabilities => wallet({ accounts: [{ address, chains: [DEV] }] });
  const twins = [rival(DEV), at(upper), at(lower)];
  assert.deepEqual(twins.flatMap(validateWallet), []);
  for (const [address, position] of [[upper, 1], [lower, 2]] as const) {
    const preferred = { name: "Usual", address };
    assert.deepEqual(summarize(twins, { preferred }).preference, { outcome: "matched", candidates: [position] });
    assert.equal(summarize(twins, { preferred }).ranking[0], position);
    assert.equal(bareRanking(twins, DEV, preferred)[0], position);
  }

  const unmatched = (list: WalletCapabilities[], preferred: typeof STORED): void => {
    const label = JSON.stringify(preferred);
    const matrix = summarize(list, { preferred });
    assert.deepEqual(matrix.preference, { outcome: "unmatched", candidates: [] }, label);
    assert.deepEqual(matrix.ranking, summarize(list).ranking, label);
    assert.deepEqual(bareRanking(list, DEV, preferred), bareRanking(list, DEV), label);
  };
  for (const name of ["usual", "USUAL", " Usual", "Usual ", "Usual\t", "Usual\u00a0", "Usual\u200b", "Usua", "Usuall"]) {
    // A near miss fails in both directions. The same odd text on both sides is an exact match.
    unmatched([rival(DEV), wallet()], { name, address: FIRST });
    unmatched([rival(DEV), wallet({ name })], STORED);
    const same = summarize([rival(DEV), wallet({ name })], { preferred: { name, address: FIRST } });
    assert.deepEqual(same.preference, { outcome: "matched", candidates: [1] }, JSON.stringify(name));
    assert.deepEqual(same.ranking, [1, 0], JSON.stringify(name));
  }
  for (const address of [" " + FIRST, FIRST + " ", FIRST + "\n", FIRST.slice(1), "1" + FIRST, SECOND, ""]) {
    unmatched([rival(DEV), wallet()], { name: "Usual", address });
  }
});

test("a claim that needs the last list entry holds at the limit and ends one entry later", () => {
  assert.equal(MATRIX_LIST_LIMIT, 1_000);
  const good = { address: FIRST, chains: [DEV] };
  const elsewhere = { address: SECOND, chains: [LOCAL] };
  // Each wallet needs its very last entry to sign or to hold the stored account on devnet.
  const builders: [string, (count: number) => WalletCapabilities][] = [
    ["features", (count) => wallet({ features: [...TRADE.slice(0, 3), ...new Array<string>(count - 4).fill("x:filler"), SIGN] })],
    ["accounts", (count) => wallet({ accounts: [...new Array<typeof good>(count - 1).fill(elsewhere), good] })],
    ["chains", (count) => wallet({ accounts: [{ address: FIRST, chains: [...new Array<string>(count - 1).fill(LOCAL), DEV] }] })],
  ];
  for (const [label, build] of builders) {
    const full = build(MATRIX_LIST_LIMIT);
    const over = build(MATRIX_LIST_LIMIT + 1);
    const outcomes = [[rival(DEV), full], [rival(DEV), over], [rival(DEV), wallet(), full], [rival(DEV), wallet(), over]].map((list) => {
      const { preference, choices, rows } = summarize(list, { preferred: STORED });
      return [preference.outcome, preference.candidates, choices, rows.at(-1)?.fault];
    });
    assert.deepEqual(outcomes, [
      ["matched", [1], [1, 0], null],
      ["unmatched", [], [0], "list-length-invalid"],
      // At the limit it contests the honest claim. Over the limit it is not read, so it cannot.
      ["ambiguous", [1, 2], [0, 1, 2], null],
      ["matched", [1], [1, 0], "list-length-invalid"],
    ], label);
    // The limit is the matrix's own rule. The bare ranking has none and still moves the wallet up.
    assert.deepEqual(bareRanking([rival(DEV), over], DEV, STORED), [1, 0], label);
  }
});

test("no layer writes to its input and no result shares an object with it", () => {
  const input = {
    list: [
      rival(LOCAL, DEV),
      wallet({ features: [SIGN_IN, ...TRADE, SIGN_IN], accounts: [{ address: SECOND, chains: [LOCAL, DEV] }, { address: FIRST, chains: [DEV] }] }),
      wallet({ features: [...TRADE].reverse() }),
      wallet({ name: " ", accounts: [{ address: "nope", chains: [] }] }),
    ],
    featureSets: [{ id: "trade", features: [...TRADE] }, { id: "refused", features: [] }],
    stored: [undefined, null, STORED, { name: "Rival", address: FIRST }, { name: "Usual", address: SECOND }, { name: "Gone", address: FIRST }],
  };
  // Frozen input turns any write into a TypeError. That catches even a change that is undone later.
  const frozen = structuredClone(input);
  const owned = objectsIn(frozen);
  for (const held of owned) Object.freeze(held);
  for (const held of objectsIn(DEFAULT_FEATURE_SETS)) owned.add(held);

  const outcomes: PreferenceOutcome[] = [];
  for (const [at, preferred] of frozen.stored.entries()) {
    for (const featureSets of [undefined, frozen.featureSets]) {
      const options = Object.freeze({ preferred, featureSets });
      const run = (): WalletCompatibilityMatrix => summarize(frozen.list, options);
      const first = run();
      const expected = structuredClone(first);
      assert.deepEqual(first, summarize(input.list, { preferred: input.stored[at], featureSets: featureSets && input.featureSets }));

      const returned = objectsIn(first);
      assert.deepEqual([...returned].filter((held) => owned.has(held) || Object.isFrozen(held)), []);
      // Emptying one result reaches neither the input nor the next result.
      for (const held of returned) {
        if (Array.isArray(held)) held.length = 0;
        else for (const key of Object.keys(held)) Reflect.deleteProperty(held, key);
      }
      assert.deepEqual(run(), expected);
      if (featureSets === undefined) outcomes.push(expected.preference.outcome);
    }
    if (preferred === null) continue;
    const list = frozen.list as WalletCapabilities[];
    const ranked = selectWallet(list, DEV, preferred);
    assert.ok(ranked.every((entry) => list.includes(entry)));
    const order = [...ranked];
    ranked.length = 0;
    assert.deepEqual(selectWallet(list, DEV, preferred), order);
  }
  assert.deepEqual(outcomes, ["none", "malformed", "ambiguous", "matched", "matched", "unmatched"]);

  for (const [at, declared] of frozen.list.entries()) {
    const plain = input.list[at] as WalletCapabilities;
    assert.deepEqual(validateWallet(declared), validateWallet(plain));
    for (const chain of [DEV, LOCAL, MAINNET, ""]) {
      assert.deepEqual(checkCompatibility(declared, chain), checkCompatibility(plain, chain));
    }
  }
});

test("every short list of conflicting wallets ranks as hand-written facts say", () => {
  // The facts are written by hand, not computed, so they do not repeat the code under test.
  interface Entry {
    value: unknown;
    /** The name and address it can claim, or null when it never ranks. */
    claim: string | null;
    chains: string[];
    optional: number;
    offered: boolean;
  }
  const on = (address: string, ...chains: string[]): WalletCapabilities["accounts"] => [{ address, chains }];
  const pool: Entry[] = [
    { value: wallet({ accounts: on(FIRST, DEV, LOCAL) }), claim: "Usual/first", chains: [DEV, LOCAL], optional: 0, offered: true },
    // Three descriptors under the same name: other features, another address, and an invalid account.
    { value: wallet({ features: [...TRADE, MESSAGE, SIGN_IN], accounts: on(FIRST, DEV, MAINNET) }), claim: "Usual/first", chains: [DEV, MAINNET], optional: 2, offered: true },
    { value: wallet({ features: [...TRADE, MESSAGE], accounts: on(SECOND, DEV) }), claim: "Usual/second", chains: [DEV], optional: 1, offered: true },
    { value: wallet({ accounts: [...on("nope", DEV), ...on(FIRST, DEV)] }), claim: "Usual/first", chains: [DEV], optional: 0, offered: false },
    { value: wallet({ name: "Alpha", features: [...TRADE, SIGN_IN] }), claim: "Alpha/first", chains: [DEV], optional: 1, offered: true },
    // Neither of these ranks, so neither contests a claim, although both state the stored name.
    { value: wallet({ features: TRADE.slice(0, 3) }), claim: null, chains: [], optional: 0, offered: false },
    { value: { ...wallet(), accounts: null }, claim: null, chains: [], optional: 0, offered: false },
  ];
  const broken = pool.at(-1);
  const preferences: [unknown, string | null][] = [
    [undefined, null], [null, null], [STORED, "Usual/first"], [{ name: "Usual", address: SECOND }, "Usual/second"],
    [{ name: "Alpha", address: SECOND }, "Alpha/second"],
  ];

  const pairs = pool.flatMap((a) => pool.map((b) => [a, b]));
  const lists: Entry[][] = [[], ...pool.map((a) => [a]), ...pairs, ...pairs.flatMap((pair) => pool.map((c) => [...pair, c]))];
  assert.equal(lists.length, 1 + 7 + 49 + 343);

  const tally: Record<PreferenceOutcome, number> = { none: 0, malformed: 0, matched: 0, ambiguous: 0, unmatched: 0 };
  for (const entries of lists) {
    // A fresh object for each position, so a repeated wallet is a duplicate and not the same object.
    const list = entries.map((entry) => ({ ...(entry.value as WalletCapabilities) }));
    const readable = entries.flatMap((entry, at) => entry === broken ? [] : [at]);
    for (const chain of [DEV, LOCAL, MAINNET]) {
      const ranks = entries.flatMap((entry, at) => entry.chains.includes(chain) ? [{ ...entry, at }] : []);
      for (const [preferred, wanted] of preferences) {
        const candidates = ranks.filter((entry) => wanted !== null && entry.claim === wanted).map((entry) => entry.at);
        const top = candidates.length === 1 ? candidates[0] : -1;
        const outcome: PreferenceOutcome = preferred === undefined ? "none" : preferred === null ? "malformed"
          : candidates.length === 0 ? "unmatched" : candidates.length === 1 ? "matched" : "ambiguous";
        // The stored choice first, then the most optional features, then Alpha, then input order.
        const ranking = [
          ...ranks.filter((entry) => entry.at === top),
          ...[2, 1, 0].flatMap((optional) => [true, false].flatMap((alpha) => ranks.filter((entry) =>
            entry.at !== top && entry.optional === optional && (entry.claim === "Alpha/first") === alpha))),
        ];

        const matrix = summarize(list, { preferred }, chain);
        assert.deepEqual(matrix.preference, { outcome, candidates });
        assert.deepEqual(matrix.ranking, ranking.map((entry) => entry.at));
        assert.deepEqual(matrix.choices, chain === MAINNET ? [] : ranking.filter((entry) => entry.offered).map((entry) => entry.at));
        const bare = selectWallet(readable.map((at) => list[at] as WalletCapabilities), chain, (preferred ?? undefined) as typeof STORED | undefined);
        assert.deepEqual(bare.map((ranked) => list.indexOf(ranked)), matrix.ranking);
        tally[matrix.preference.outcome] += 1;
      }
    }
  }
  // Counted by hand from how many of the seven wallets can claim each stored choice on each chain.
  assert.deepEqual(tally, { none: 1_200, malformed: 1_200, matched: 534, ambiguous: 204, unmatched: 2_862 });
});
