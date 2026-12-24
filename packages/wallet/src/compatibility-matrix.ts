import {
  REQUIRED_FEATURES,
  checkCompatibility,
  selectWallet,
  validateWallet,
  type WalletAccount,
  type WalletCapabilities,
  type WalletErrorCode,
} from "./standard.js";

/**
 * Wallet compatibility matrix: one row per candidate wallet, one column per required feature set.
 *
 * It wraps validateWallet, checkCompatibility and selectWallet and keeps their rules. It
 * records what each one says, in a fixed order, with a stable code for every refusal. Four
 * guards are added, and each one fails closed:
 *
 * - A descriptor is untrusted. Each one is copied field by field, and each field is read once,
 *   before any check runs. A wrong type, a throwing getter or a revoked proxy marks the row
 *   malformed. Nothing else is evaluated for that row, and the standard checks never see it.
 *   A string in place of a list is refused: a string's includes matches substrings.
 * - Only own fields and own list elements count. An inherited one is missing, so neither a
 *   polluted prototype nor a "__proto__" key can supply a name, a feature or an account. So a
 *   wallet class with prototype getters has to be mapped to a plain descriptor first.
 *   Names, features and chains are only compared as text. None of them is ever used as a key.
 * - A feature set that cannot be read, lists no features or shares its id is refused. An empty
 *   set would pass any wallet with a usable account. A refused set therefore leaves nothing to choose.
 *   An unreadable wallet list, options object or featureSets list leaves nothing to choose either.
 * - Only devnet and localnet give choices. Other chains are still evaluated as facts. No wallet is
 *   offered on them before the outside audit.
 *
 * The ranking is exactly the order selectWallet returns. The choices are that ranking minus every
 * row with a refusal. Like selectWallet, the matrix never picks a wallet; the user does.
 * Pure: no I/O, no clock and no randomness. The input is never changed. Malformed input gives a
 * refusal code, not an exception.
 */

/** The only chains on which the matrix offers a wallet. */
export const MATRIX_CHAINS: readonly string[] = Object.freeze(["solana:devnet", "solana:localnet"]);

/** A named column of features that a wallet must all list. */
export interface WalletFeatureSet {
  /** Column id, unique within one call. */
  id: string;
  features: readonly string[];
}

/**
 * By default one column: Bark's trade requirements, as selectWallet uses them. The list is a
 * frozen copy, because REQUIRED_FEATURES itself can change at run time.
 */
export const DEFAULT_FEATURE_SETS: readonly WalletFeatureSet[] = Object.freeze([
  Object.freeze({ id: "bark-trade", features: Object.freeze([...REQUIRED_FEATURES]) }),
]);

/**
 * The most entries read from any one list except the wallet list itself. A proxy can report any
 * length, even Infinity, so it is checked before the list is walked.
 */
export const MATRIX_LIST_LIMIT = 1_000;

/** Why a descriptor could not be copied. The first fault in field order wins. */
export type DescriptorFault =
  | "not-an-object"
  | "unreadable"
  /** A list whose length is not a whole number from 0 to MATRIX_LIST_LIMIT. */
  | "list-length-invalid"
  | "name-not-a-string"
  | "features-not-a-list"
  | "feature-not-a-string"
  | "accounts-not-a-list"
  | "account-not-an-object"
  | "address-not-a-string"
  | "chains-not-a-list"
  | "chain-not-a-string";

/** Why a feature set was refused. */
export type FeatureSetFault =
  | "not-an-object"
  | "unreadable"
  /** A list whose length is not a whole number from 0 to MATRIX_LIST_LIMIT. */
  | "list-length-invalid"
  | "id-missing"
  | "features-not-a-list"
  | "feature-invalid"
  | "features-empty"
  | "id-duplicate";

export interface MatrixFeatureSet {
  /** Position in the featureSets option; cells name columns by it. */
  column: number;
  /** The id as given; null when it is not a non-empty string or the set is unreadable. */
  id: string | null;
  status: "accepted" | "refused";
  /** Empty exactly when accepted. */
  faults: FeatureSetFault[];
  /** A copy of the features; empty when refused. */
  features: string[];
}

export type CellReason =
  | "descriptor-malformed"
  | "feature-set-refused"
  | "missing-features"
  | "no-usable-account";

export interface MatrixCell {
  column: number;
  status: "pass" | "fail" | "not-evaluated";
  /** Column features the wallet does not list, in column order. */
  missing: string[];
  /** Account addresses that can sign on the chain, in account order. */
  usableAddresses: string[];
  /** checkCompatibility's warnings for this column. */
  warnings: string[];
  /** Empty exactly when the status is pass. */
  reasons: CellReason[];
}

/**
 * Why a wallet is not offered. A row lists them in this order. The codes from wallet-list-malformed
 * on are shared: they apply to every row at once and also appear on the matrix itself.
 */
export type ChoiceRefusal =
  | "descriptor-malformed"
  | "descriptor-invalid"
  | "missing-required-features"
  | "no-usable-account"
  | "not-ranked"
  | "feature-set-unmet"
  /** The wallets argument is not a readable list, so the empty matrix does not mean "no wallets". */
  | "wallet-list-malformed"
  /** The options are not a readable object, so no column and no stored choice is known. */
  | "options-malformed"
  /** The featureSets option is not a readable list of its own within the limit, so no column is known. */
  | "feature-sets-malformed"
  | "feature-set-refused"
  | "chain-not-named"
  | "chain-outside-matrix-scope";

export interface MatrixRow {
  /** Position in the wallets argument. */
  index: number;
  /** The self-declared name, or null when the descriptor is malformed. */
  name: string | null;
  fault: DescriptorFault | null;
  /** validateWallet's error codes in its order; empty when malformed. */
  validation: WalletErrorCode[];
  /** One cell per feature set, in column order. */
  cells: MatrixCell[];
  /** Position in selectWallet's ranking, or null when it did not rank this wallet. */
  rank: number | null;
  /** True exactly when refusals is empty. */
  choosable: boolean;
  refusals: ChoiceRefusal[];
}

/**
 * What became of the stored choice. Matched: exactly one ranked wallet has the stored name and a
 * usable account at the stored address. selectWallet then moved that wallet to the top. Ambiguous
 * means several do, so none moved: one of them may be impersonating the user's usual wallet.
 */
export type PreferenceOutcome = "none" | "malformed" | "matched" | "ambiguous" | "unmatched";

export interface MatrixPreference {
  outcome: PreferenceOutcome;
  /** Rows that claim the stored choice, in input order. */
  candidates: number[];
}

export interface MatrixChain {
  /** The chain as given, or null for a non-string. */
  value: string | null;
  status: "in-scope" | "not-named" | "outside-scope";
}

export interface WalletCompatibilityMatrix {
  chain: MatrixChain;
  /** One entry per column; empty when the options or their featureSets list are malformed. */
  featureSets: MatrixFeatureSet[];
  /** Refusals that apply to every row; any one of them leaves no choices. */
  refusals: ChoiceRefusal[];
  rows: MatrixRow[];
  /** Row indices in selectWallet's order; malformed descriptors never reach it. */
  ranking: number[];
  /** The ranking without the rows that have a refusal. */
  choices: number[];
  preference: MatrixPreference;
  totals: { wallets: number; malformed: number; invalid: number; ranked: number; choosable: number };
}

export interface MatrixOptions {
  /** Columns to evaluate; DEFAULT_FEATURE_SETS only when omitted or undefined. */
  featureSets?: readonly WalletFeatureSet[];
  /** The stored choice from last time; only undefined means none. */
  preferred?: { name: string; address: string };
}

type Copied = { wallet: WalletCapabilities; fault: null } | { wallet: null; fault: DescriptorFault };

/** One option as read. An omitted option is not given; a malformed one is given with null. */
interface Option { given: boolean; value: unknown }

interface CopiedPreference { given: boolean; value: { name: string; address: string } | null }

interface CopiedOptions {
  malformed: boolean;
  /** Null when no column list could be read. */
  featureSets: MatrixFeatureSet[] | null;
  preferred: CopiedPreference;
}

/**
 * Builds the matrix for candidate wallets on one chain.
 *
 * Rows keep input order and columns keep option order. A row is choosable only when it is
 * well formed, valid, ranked and passes every column, with no shared refusal. Ties in
 * the ranking follow selectWallet: stored choice, then known optional features, then name, then
 * input order. Reordering the wallets therefore reorders only rows that tie on all of those; every
 * other fact about a wallet stays the same.
 */
export function summarizeWalletCompatibilityMatrix(
  wallets: readonly unknown[],
  chain: string,
  options: MatrixOptions = {},
): WalletCompatibilityMatrix {
  const chainValue = typeof chain === "string" ? chain : null;
  const target = chainValue ?? "";
  const status: MatrixChain["status"] = target.length === 0
    ? "not-named"
    : MATRIX_CHAINS.includes(target) ? "in-scope" : "outside-scope";

  // No limit here: with one, a page full of hostile wallets could remove every honest choice.
  // The caller builds this list, so its length is trusted.
  const walletCount = outerCount(wallets, Number.MAX_SAFE_INTEGER);
  const given = copyOptions(options);
  const featureSets = given.featureSets ?? [];
  const shared: ChoiceRefusal[] = [];
  if (walletCount === null) shared.push("wallet-list-malformed");
  if (given.malformed) shared.push("options-malformed");
  else if (given.featureSets === null) shared.push("feature-sets-malformed");
  if (featureSets.some((set) => set.status === "refused")) shared.push("feature-set-refused");
  if (status === "not-named") shared.push("chain-not-named");
  if (status === "outside-scope") shared.push("chain-outside-matrix-scope");

  // Each descriptor is read exactly once, here; everything below works on the copies.
  // A counted loop, not map: map skips the holes of a sparse list, and each is a malformed row.
  const copies: Copied[] = [];
  for (let i = 0; i < (walletCount ?? 0); i += 1) copies.push(copyDescriptor(wallets, i));
  const copied = copies.map((copy) => copy.wallet);
  const preferred = given.preferred;
  const stored = preferred.value;
  const ranked = selectWallet(
    copied.filter((wallet): wallet is WalletCapabilities => wallet !== null),
    target,
    stored ?? undefined,
  );

  const candidates: number[] = [];
  const table = copies.map((copy, index): MatrixRow => {
    const wallet = copy.wallet;
    if (wallet === null) {
      return {
        index,
        name: null,
        fault: copy.fault,
        validation: [],
        cells: featureSets.map((set) => notEvaluated(set.column, "descriptor-malformed")),
        rank: null,
        choosable: false,
        refusals: ["descriptor-malformed", ...shared],
      };
    }

    const validation = validateWallet(wallet).map((error) => error.code);
    const trade = checkCompatibility(wallet, target);
    const cells = featureSets.map((set) => set.status === "refused"
      ? notEvaluated(set.column, "feature-set-refused")
      : evaluate(wallet, target, set));
    const position = ranked.indexOf(wallet);
    const rank = position < 0 ? null : position;

    const refusals: ChoiceRefusal[] = [];
    if (validation.length > 0) refusals.push("descriptor-invalid");
    if (rank === null) {
      if (trade.missing.length > 0) refusals.push("missing-required-features");
      if (trade.usableAccounts.length === 0) refusals.push("no-usable-account");
      // selectWallet ranks exactly the wallets this check passes; anything else is refused too.
      if (trade.ok) refusals.push("not-ranked");
    }
    if (cells.some((cell) => cell.status === "fail")) refusals.push("feature-set-unmet");
    refusals.push(...shared);

    // The same test selectWallet applies to the stored choice, over the same ranked wallets.
    if (stored !== null && trade.ok && wallet.name === stored.name
      && trade.usableAccounts.some((account) => account.address === stored.address)) {
      candidates.push(index);
    }

    return { index, name: wallet.name, fault: null, validation, cells, rank, choosable: refusals.length === 0, refusals };
  });

  const ranking = ranked.map((wallet) => copied.indexOf(wallet));
  const choices = ranking.filter((index) => table[index]?.choosable === true);

  return {
    chain: { value: chainValue, status },
    featureSets,
    refusals: shared,
    rows: table,
    ranking,
    choices,
    preference: { outcome: preferenceOutcome(preferred, candidates.length), candidates },
    totals: {
      wallets: table.length,
      malformed: table.filter((row) => row.fault !== null).length,
      invalid: table.filter((row) => row.validation.length > 0).length,
      ranked: ranking.length,
      choosable: choices.length,
    },
  };
}

function evaluate(wallet: WalletCapabilities, target: string, set: MatrixFeatureSet): MatrixCell {
  const check = checkCompatibility(wallet, target, set.features);
  const reasons: CellReason[] = [];
  if (check.missing.length > 0) reasons.push("missing-features");
  if (check.usableAccounts.length === 0) reasons.push("no-usable-account");
  return {
    column: set.column,
    status: check.ok ? "pass" : "fail",
    missing: check.missing,
    usableAddresses: check.usableAccounts.map((account) => account.address),
    warnings: check.warnings,
    reasons,
  };
}

function notEvaluated(column: number, reason: CellReason): MatrixCell {
  return { column, status: "not-evaluated", missing: [], usableAddresses: [], warnings: [], reasons: [reason] };
}

function preferenceOutcome(preferred: CopiedPreference, matches: number): PreferenceOutcome {
  if (!preferred.given) return "none";
  if (preferred.value === null) return "malformed";
  if (matches === 1) return "matched";
  return matches > 1 ? "ambiguous" : "unmatched";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads an own field or list element once, and gives undefined for any other. */
function readOwn(holder: object, key: string | number): unknown {
  return Object.hasOwn(holder, key) ? (holder as Record<string | number, unknown>)[key] : undefined;
}

/** The length of a list, or null when it is not a whole number from 0 to the limit. */
function listCount(list: readonly unknown[], limit: number): number | null {
  const count = list.length;
  return Number.isSafeInteger(count) && count >= 0 && count <= limit ? count : null;
}

/** The length of a list that the caller passes, or null when it is unreadable or over the limit. */
function outerCount(value: unknown, limit: number): number | null {
  try {
    return Array.isArray(value) ? listCount(value, limit) : null;
  } catch {
    return null;
  }
}

/** Copies a list whose every element is an own string, reading each element once. */
function copyTextList(value: unknown): string[] | "not-a-list" | "bad-length" | "not-text" {
  if (!Array.isArray(value)) return "not-a-list";
  const count = listCount(value, MATRIX_LIST_LIMIT);
  if (count === null) return "bad-length";
  const copy: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const item = readOwn(value, i);
    if (typeof item !== "string") return "not-text";
    copy.push(item);
  }
  return copy;
}

/**
 * Copies the three fields the standard checks read into a fresh plain object. Each field is read
 * once, so a getter cannot answer one check differently from the next.
 */
function copyDescriptor(wallets: readonly unknown[], index: number): Copied {
  const malformed = (fault: DescriptorFault): Copied => ({ wallet: null, fault });
  try {
    const value = readOwn(wallets, index);
    if (!isRecord(value)) return malformed("not-an-object");
    const name = readOwn(value, "name");
    if (typeof name !== "string") return malformed("name-not-a-string");
    const features = copyTextList(readOwn(value, "features"));
    if (features === "not-a-list") return malformed("features-not-a-list");
    if (features === "bad-length") return malformed("list-length-invalid");
    if (features === "not-text") return malformed("feature-not-a-string");
    const accounts = readOwn(value, "accounts");
    if (!Array.isArray(accounts)) return malformed("accounts-not-a-list");
    const count = listCount(accounts, MATRIX_LIST_LIMIT);
    if (count === null) return malformed("list-length-invalid");
    const accountList: WalletAccount[] = [];
    for (let i = 0; i < count; i += 1) {
      const account = readOwn(accounts, i);
      if (!isRecord(account)) return malformed("account-not-an-object");
      const address = readOwn(account, "address");
      if (typeof address !== "string") return malformed("address-not-a-string");
      const chains = copyTextList(readOwn(account, "chains"));
      if (chains === "not-a-list") return malformed("chains-not-a-list");
      if (chains === "bad-length") return malformed("list-length-invalid");
      if (chains === "not-text") return malformed("chain-not-a-string");
      accountList.push({ address, chains });
    }
    return { wallet: { name, features, accounts: accountList }, fault: null };
  } catch {
    return malformed("unreadable");
  }
}

function copyOptions(options: unknown): CopiedOptions {
  try {
    if (isRecord(options)) {
      return {
        malformed: false,
        featureSets: describeFeatureSets(readOption(options, "featureSets")),
        preferred: copyPreference(readOption(options, "preferred")),
      };
    }
  } catch {
    // Only a revoked proxy gets here, and it is refused like any non-object.
  }
  return { malformed: true, featureSets: null, preferred: { given: true, value: null } };
}

/**
 * Reads one option once. An inherited option is malformed, not omitted: dropping it silently could
 * lose a column that the caller asked for, and using it would trust a polluted prototype.
 */
function readOption(options: Record<string, unknown>, key: keyof MatrixOptions): Option {
  try {
    if (!Object.hasOwn(options, key)) return { given: key in options, value: null };
    const value = options[key];
    return { given: value !== undefined, value };
  } catch {
    return { given: true, value: null };
  }
}

function copyPreference(option: Option): CopiedPreference {
  if (!option.given) return { given: false, value: null };
  try {
    if (!isRecord(option.value)) return { given: true, value: null };
    const name = readOwn(option.value, "name");
    const address = readOwn(option.value, "address");
    if (typeof name !== "string" || typeof address !== "string") return { given: true, value: null };
    return { given: true, value: { name, address } };
  } catch {
    return { given: true, value: null };
  }
}

/** Describes every column, or gives null when the option is not a readable list within the limit. */
function describeFeatureSets(option: Option): MatrixFeatureSet[] | null {
  const sets: unknown = option.given ? option.value : DEFAULT_FEATURE_SETS;
  const count = outerCount(sets, MATRIX_LIST_LIMIT);
  if (count === null) return null;
  // Counted for the same reason as the wallets: a skipped hole would silently drop a column.
  const described: MatrixFeatureSet[] = [];
  for (let i = 0; i < count; i += 1) described.push(describeFeatureSet(sets as readonly unknown[], i));
  const ids = described.map((set) => set.id);
  return described.map((set): MatrixFeatureSet => {
    if (set.id === null || ids.filter((id) => id === set.id).length === 1) return set;
    return { column: set.column, id: set.id, status: "refused", faults: [...set.faults, "id-duplicate"], features: [] };
  });
}

function describeFeatureSet(sets: readonly unknown[], column: number): MatrixFeatureSet {
  const refuse = (id: string | null, fault: FeatureSetFault): MatrixFeatureSet =>
    ({ column, id, status: "refused", faults: [fault], features: [] });
  try {
    const value = readOwn(sets, column);
    if (!isRecord(value)) return refuse(null, "not-an-object");
    const id = readOwn(value, "id");
    if (typeof id !== "string" || id.length === 0) return refuse(null, "id-missing");
    const features = copyTextList(readOwn(value, "features"));
    if (features === "not-a-list") return refuse(id, "features-not-a-list");
    if (features === "bad-length") return refuse(id, "list-length-invalid");
    if (features === "not-text" || features.some((feature) => feature.length === 0)) return refuse(id, "feature-invalid");
    if (features.length === 0) return refuse(id, "features-empty");
    return { column, id, status: "accepted", faults: [], features };
  } catch {
    return refuse(null, "unreadable");
  }
}
