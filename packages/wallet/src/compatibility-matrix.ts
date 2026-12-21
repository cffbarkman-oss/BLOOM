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
 * records what each one says, in a fixed order, with a stable code for every refusal. Three
 * guards are added, and each one fails closed:
 *
 * - A descriptor is untrusted. Each one is copied field by field, and each field is read once,
 *   before any check runs. A wrong type, a throwing getter or a revoked proxy marks the row
 *   malformed. Nothing else is evaluated for that row, and the standard checks never see it.
 *   A string in place of a list is refused: a string's includes matches substrings.
 * - A feature set that cannot be read, lists no features or shares its id is refused. An empty
 *   set would pass any wallet with a usable account. A refused set therefore leaves nothing to choose.
 * - Only devnet and localnet give choices. Other chains are still evaluated as facts. No wallet is
 *   offered on them before the outside audit.
 *
 * The ranking is exactly the order selectWallet returns. The choices are that ranking minus every
 * row with a refusal. Like selectWallet, the matrix never picks a wallet; the user does.
 * Pure: no I/O, no clock and no randomness. The input is never changed.
 */

/** The only chains on which the matrix offers a wallet. */
export const MATRIX_CHAINS: readonly string[] = Object.freeze(["solana:devnet", "solana:localnet"]);

/** A named column of features that a wallet must all list. */
export interface WalletFeatureSet {
  /** Column id, unique within one call. */
  id: string;
  features: readonly string[];
}

/** By default one column: Bark's trade requirements, as selectWallet uses them. */
export const DEFAULT_FEATURE_SETS: readonly WalletFeatureSet[] = Object.freeze([
  Object.freeze({ id: "bark-trade", features: REQUIRED_FEATURES }),
]);

/** Why a descriptor could not be copied. The first fault in field order wins. */
export type DescriptorFault =
  | "not-an-object"
  | "unreadable"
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
  | "id-missing"
  | "features-not-a-list"
  | "feature-invalid"
  | "features-empty"
  | "id-duplicate";

export interface MatrixFeatureSet {
  /** Position in the featureSets option; cells name columns by it. */
  column: number;
  /** The id as given, or null when it could not be read as a non-empty string. */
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

/** Why a wallet is not offered. A row lists them in this order. */
export type ChoiceRefusal =
  | "descriptor-malformed"
  | "descriptor-invalid"
  | "missing-required-features"
  | "no-usable-account"
  | "not-ranked"
  | "feature-set-unmet"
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
  /** Columns to evaluate; DEFAULT_FEATURE_SETS when omitted. */
  featureSets?: readonly WalletFeatureSet[];
  /** The stored choice from last time; only undefined means none. */
  preferred?: { name: string; address: string };
}

type Copied = { wallet: WalletCapabilities; fault: null } | { wallet: null; fault: DescriptorFault };

/**
 * Builds the matrix for candidate wallets on one chain.
 *
 * Rows keep input order and columns keep option order. A row is choosable only when it is
 * well formed, valid, ranked and passes every column, with no shared refusal. Ties in
 * the ranking follow selectWallet: stored choice, then known optional features, then name, then
 * input order.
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

  const featureSets = describeFeatureSets(options.featureSets ?? DEFAULT_FEATURE_SETS);
  const shared: ChoiceRefusal[] = [];
  if (featureSets.some((set) => set.status === "refused")) shared.push("feature-set-refused");
  if (status === "not-named") shared.push("chain-not-named");
  if (status === "outside-scope") shared.push("chain-outside-matrix-scope");

  // Each descriptor is read exactly once, here; everything below works on the copies.
  const copies = wallets.map((value) => copyDescriptor(value));
  const copied = copies.map((copy) => copy.wallet);
  const preferred = copyPreference(options.preferred);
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

function preferenceOutcome(preferred: { given: boolean; value: unknown }, matches: number): PreferenceOutcome {
  if (!preferred.given) return "none";
  if (preferred.value === null) return "malformed";
  if (matches === 1) return "matched";
  return matches > 1 ? "ambiguous" : "unmatched";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Copies a list whose every element is a string, reading each element once. */
function copyTextList(value: unknown): string[] | "not-a-list" | "not-text" {
  if (!Array.isArray(value)) return "not-a-list";
  const count = value.length;
  const copy: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== "string") return "not-text";
    copy.push(item);
  }
  return copy;
}

/**
 * Copies the three fields the standard checks read into a fresh plain object. Each field is read
 * once, so a getter cannot answer one check differently from the next.
 */
function copyDescriptor(value: unknown): Copied {
  const malformed = (fault: DescriptorFault): Copied => ({ wallet: null, fault });
  try {
    if (!isRecord(value)) return malformed("not-an-object");
    const name: unknown = value.name;
    if (typeof name !== "string") return malformed("name-not-a-string");
    const features = copyTextList(value.features);
    if (features === "not-a-list") return malformed("features-not-a-list");
    if (features === "not-text") return malformed("feature-not-a-string");
    const accounts: unknown = value.accounts;
    if (!Array.isArray(accounts)) return malformed("accounts-not-a-list");
    const count = accounts.length;
    const accountList: WalletAccount[] = [];
    for (let i = 0; i < count; i += 1) {
      const account: unknown = accounts[i];
      if (!isRecord(account)) return malformed("account-not-an-object");
      const address: unknown = account.address;
      if (typeof address !== "string") return malformed("address-not-a-string");
      const chains = copyTextList(account.chains);
      if (chains === "not-a-list") return malformed("chains-not-a-list");
      if (chains === "not-text") return malformed("chain-not-a-string");
      accountList.push({ address, chains });
    }
    return { wallet: { name, features, accounts: accountList }, fault: null };
  } catch {
    return malformed("unreadable");
  }
}

function copyPreference(value: unknown): { given: boolean; value: { name: string; address: string } | null } {
  if (value === undefined) return { given: false, value: null };
  try {
    if (!isRecord(value)) return { given: true, value: null };
    const name: unknown = value.name;
    const address: unknown = value.address;
    if (typeof name !== "string" || typeof address !== "string") return { given: true, value: null };
    return { given: true, value: { name, address } };
  } catch {
    return { given: true, value: null };
  }
}

function describeFeatureSets(sets: readonly unknown[]): MatrixFeatureSet[] {
  const described = sets.map((value, column) => describeFeatureSet(value, column));
  const ids = described.map((set) => set.id);
  return described.map((set): MatrixFeatureSet => {
    if (set.id === null || ids.filter((id) => id === set.id).length === 1) return set;
    return { column: set.column, id: set.id, status: "refused", faults: [...set.faults, "id-duplicate"], features: [] };
  });
}

function describeFeatureSet(value: unknown, column: number): MatrixFeatureSet {
  const refuse = (id: string | null, fault: FeatureSetFault): MatrixFeatureSet =>
    ({ column, id, status: "refused", faults: [fault], features: [] });
  try {
    if (!isRecord(value)) return refuse(null, "not-an-object");
    const id: unknown = value.id;
    if (typeof id !== "string" || id.length === 0) return refuse(null, "id-missing");
    const features = copyTextList(value.features);
    if (features === "not-a-list") return refuse(id, "features-not-a-list");
    if (features === "not-text" || features.some((feature) => feature.length === 0)) return refuse(id, "feature-invalid");
    if (features.length === 0) return refuse(id, "features-empty");
    return { column, id, status: "accepted", faults: [], features };
  } catch {
    return refuse(null, "unreadable");
  }
}
