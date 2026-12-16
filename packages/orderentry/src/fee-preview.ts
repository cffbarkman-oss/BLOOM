/**
 * All-in cost preview for order entry (devnet and localnet path).
 *
 * Before a user signs, the confirmation shows every cost of the order on its own row: Bark's fee,
 * each venue fee, the network fee, the priority fee inside it and any rent deposit, then the total
 * (docs/bark/engineering/cost-disclosure/SPEC.md sections 2-4; docs/bark/engineering/zero-fee/SPEC.md
 * section 3). The rules this module keeps:
 *
 * - **Bark's fee is 0 bps** (Bark fee policy: zero fees, owner t228u). The row is always shown, with
 *   amount 0 and state "configured". Any other rate is refused with {@link FeePreviewError}
 *   (`bark-fee-not-zero`). Any share Bark takes of a venue, platform or creator fee is a Bark fee
 *   too (owner pick C3), so a venue row whose label or recipient names Bark must be a known 0 and is
 *   refused the same way otherwise (unknown included). Labels and recipients are compared after
 *   folding compatibility forms (NFKC), dropping invisible format characters, collapsing whitespace
 *   and ignoring case. Nothing here can charge or display a non-zero Bark fee.
 * - **A zero is never inferred.** Every venue fee is a row the caller states: a known amount
 *   (observed or configured, 0 included) or "unknown" / "unavailable" with the reason. A venue that
 *   did not report its fee is "unknown", never 0 bps (owner pick F5). An empty venue-fee list is
 *   refused rather than read as "no venue fees".
 * - **An unknown row makes the total incomplete.** The total is then `complete: false`: it names
 *   each missing row and gives only a lower bound per asset (`atLeast`), never a total.
 * - **The priority fee is inside the network fee.** The network fee is the full message fee
 *   (`getFeeForMessage` on the built message), which already contains the priority fee; the priority
 *   row is an itemisation and is never added a second time.
 * - **Assets are never mixed.** Totals are per asset, in integer base units. `"lamports"` is native
 *   SOL; any other asset is a mint address.
 *
 * The total is a cost total, not the wallet debit: the trade amount is not in it, and a fee taken
 * from the output lowers what the user receives rather than what the wallet sends.
 *
 * Nothing here signs, sends, reads a clock or calls the network; the caller supplies every number
 * (for example the priority fee from @bark/solana's compute-budget reader). A preview is not
 * consent, signing authority or a qualified financial calculation, and it is not cleared for
 * mainnet or real funds.
 */

/** How a cost row's amount is known. "unknown" and "unavailable" stay distinct and never read as 0. */
export type CostStatus = "observed" | "configured" | "unknown" | "unavailable";

/** A cost in integer base units of the row's asset, or the reason it is not known. */
export type CostAmount =
  /** Read from a venue response, the chain or the built transaction (observed), or from Bark's own configuration (configured). */
  | { readonly status: "observed" | "configured"; readonly units: bigint }
  /** "unknown": a check was made and could not resolve it. "unavailable": there was no way to attempt it. */
  | { readonly status: "unknown" | "unavailable"; readonly reason: string };

/**
 * One venue charge (venue or protocol fee, pool (LP) fee, venue creator fee), as the venue reported it.
 * A row named after or paid to Bark is Bark's share and must be a known 0.
 */
export interface VenueFeeInput {
  /** Plain name, for example "Venue fee", "Pool (LP) fee" or "Venue creator fee". */
  readonly label: string;
  /** Who receives it; "unknown" when not known. */
  readonly recipient: string;
  /** `"lamports"` for native SOL, otherwise the mint the fee is taken in. */
  readonly asset: string;
  readonly cost: CostAmount;
  /** Venue response field, on-chain account, configuration file and version, or "none". */
  readonly source: string;
}

export interface FeePreviewInput {
  /** The only clusters this preview serves. */
  readonly cluster: "devnet" | "localnet";
  /** Bark's fee. The rate must be exactly `0n` bps; anything else is refused. */
  readonly barkFee: {
    readonly bps: bigint;
    /** The asset Bark's fee would be taken in (the order's quote asset). */
    readonly asset: string;
    /** Where the 0 comes from, for example the loaded fee profile file and version. */
    readonly source: string;
  };
  /** Every venue charge on the route. At least one row; a known zero is a row with 0 units. */
  readonly venueFees: readonly VenueFeeInput[];
  /** Full message fee of the built transaction in lamports (signature fee plus priority fee). */
  readonly networkFee: CostAmount;
  /** Priority fee in lamports (compute-unit limit times price, rounded up), already inside `networkFee`. */
  readonly priorityFee: CostAmount;
  /** Rent deposits for accounts the transaction creates, in lamports; a known 0 when it creates none. */
  readonly rentDeposit: CostAmount;
  /** Where the network, priority and rent numbers come from, for example "built message, getFeeForMessage". */
  readonly transactionSource: string;
}

/** One itemised row of the preview. */
export interface FeePreviewRow {
  readonly label: string;
  readonly recipient: string;
  readonly asset: string;
  readonly cost: CostAmount;
  readonly source: string;
  /** "in-total" rows are summed; the priority fee is itemised inside the network fee and adds nothing. */
  readonly counted: "in-total" | "within-network-fee";
}

/** An amount of one asset in integer base units. */
export interface AssetUnits {
  readonly asset: string;
  readonly units: bigint;
}

/** A row whose amount is not known, with the reason shown to the user. */
export interface MissingCost {
  readonly label: string;
  readonly status: "unknown" | "unavailable";
  readonly reason: string;
}

/**
 * The all-in cost total. Complete only when every row is known; otherwise it carries no total at
 * all, only the missing rows and a per-asset lower bound made of the known rows.
 */
export type FeePreviewTotal =
  | { readonly complete: true; readonly byAsset: readonly AssetUnits[] }
  | { readonly complete: false; readonly missing: readonly MissingCost[]; readonly atLeast: readonly AssetUnits[] };

export interface FeePreview {
  readonly cluster: "devnet" | "localnet";
  /** Bark's fee rate: always 0. */
  readonly barkFeeBps: 0n;
  readonly rows: readonly FeePreviewRow[];
  readonly total: FeePreviewTotal;
  /** The cost line a confirmation shows, derived from the rows rather than written. */
  readonly sentence: string;
}

export type FeePreviewRefusal = "bark-fee-not-zero" | "cluster-not-allowed" | "invalid-input" | "inconsistent-network-fee";

/** A refused fee preview. `reason` says which rule refused it. */
export class FeePreviewError extends Error {
  constructor(public readonly reason: FeePreviewRefusal, message: string) {
    super(message);
    this.name = "FeePreviewError";
  }
}

const BARK_FEE = "Bark fee";
const NETWORK_FEE = "Network fee";
const PRIORITY_FEE = "Priority fee";
const RENT_DEPOSIT = "Rent deposit";
const LAMPORTS = "lamports";

function refuse(message: string): never {
  throw new FeePreviewError("invalid-input", message);
}

function requireText(value: unknown, what: string): string {
  if (typeof value !== "string" || value.trim().length === 0) refuse(what + " must be a non-empty string");
  return value;
}

// A label or recipient as a reader sees it: compatibility forms folded (a no-break or full-width
// space, full-width letters), invisible format characters dropped, whitespace runs made one space,
// case ignored. Name checks compare this form, so spacing, width or case cannot slip past them.
function plainText(text: string): string {
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/gu, " ").trim().toLowerCase();
}

// Fail closed on a partial or untyped amount: a missing number must not read as 0.
function checkedCost(cost: CostAmount, what: string): CostAmount {
  if (cost === null || typeof cost !== "object") refuse(what + " needs a status");
  if (cost.status === "observed" || cost.status === "configured") {
    if (typeof cost.units !== "bigint" || cost.units < 0n) refuse(what + " needs a non-negative bigint amount");
    return { status: cost.status, units: cost.units };
  }
  if (cost.status === "unknown" || cost.status === "unavailable") {
    return { status: cost.status, reason: requireText(cost.reason, what + " reason") };
  }
  return refuse(what + " has an unrecognised status");
}

function rowLine(row: FeePreviewRow): string {
  const cost = row.cost;
  const amount = "units" in cost
    ? cost.units.toString() + " " + row.asset + (row.label === BARK_FEE ? " (0 bps)" : "")
    : cost.status + " (" + cost.reason + ")";
  return row.label + " " + amount;
}

function listUnits(sums: readonly AssetUnits[]): string {
  return sums.map(sum => sum.units.toString() + " " + sum.asset).join(" and ");
}

/**
 * Builds the all-in cost preview. Refuses (with {@link FeePreviewError}) a Bark fee other than
 * 0 bps, a venue fee row named after or paid to Bark that is not a known 0, a cluster other than
 * devnet or localnet, malformed input, an empty venue-fee list and a priority fee larger than the
 * network fee that should contain it.
 */
export function feePreview(input: FeePreviewInput): FeePreview {
  if (input === null || typeof input !== "object") refuse("a fee preview needs its input");
  const bark = input.barkFee;
  if (bark === null || typeof bark !== "object" || typeof bark.bps !== "bigint") {
    refuse("the Bark fee rate must be a bigint number of bps");
  }
  if (bark.bps !== 0n) {
    throw new FeePreviewError("bark-fee-not-zero",
      "the Bark fee must be 0 bps (Bark fee policy: zero fees); refused " + bark.bps.toString() + " bps");
  }
  if (input.cluster !== "devnet" && input.cluster !== "localnet") {
    throw new FeePreviewError("cluster-not-allowed",
      "fee previews serve devnet and localnet only; refused cluster " + String(input.cluster));
  }
  if (!Array.isArray(input.venueFees) || input.venueFees.length === 0) {
    refuse("state every venue fee, as a known amount (0 included) or as unknown; none were given");
  }
  const transactionSource = requireText(input.transactionSource, "transaction source");
  // A venue charge must not pose as Bark's fee or as a transaction cost.
  const reserved = [BARK_FEE, NETWORK_FEE, PRIORITY_FEE, RENT_DEPOSIT].map(plainText);

  const itemised: FeePreviewRow[] = [{
    label: BARK_FEE,
    recipient: "Bark",
    asset: requireText(bark.asset, "Bark fee asset"),
    cost: { status: "configured", units: 0n },
    source: requireText(bark.source, "Bark fee source"),
    counted: "in-total",
  }];
  for (const venue of input.venueFees) {
    if (venue === null || typeof venue !== "object") refuse("a venue fee row must be an object");
    const label = requireText(venue.label, "venue fee label");
    const recipient = requireText(venue.recipient, label + " recipient");
    const asset = requireText(venue.asset, label + " asset");
    const cost = checkedCost(venue.cost, label);
    // Any share Bark takes of a venue, platform or creator fee is a Bark fee (owner pick C3): a row
    // named after or paid to Bark must be a known 0, so an unknown amount is refused as well.
    if ((plainText(label).includes("bark") || plainText(recipient).includes("bark")) && !("units" in cost && cost.units === 0n)) {
      throw new FeePreviewError("bark-fee-not-zero",
        "a venue fee named after or paid to Bark is a Bark fee and must be a known 0 (Bark fee policy: zero fees); refused " +
        label.trim() + " to " + recipient.trim() + ": " + ("units" in cost ? cost.units.toString() + " " + asset : cost.status));
    }
    if (reserved.includes(plainText(label))) refuse("a venue fee cannot be labelled " + label.trim());
    itemised.push({ label, recipient, asset, cost, source: requireText(venue.source, label + " source"), counted: "in-total" });
  }
  const network = checkedCost(input.networkFee, NETWORK_FEE);
  const priority = checkedCost(input.priorityFee, PRIORITY_FEE);
  if ("units" in network && "units" in priority && priority.units > network.units) {
    throw new FeePreviewError("inconsistent-network-fee",
      "the priority fee (" + priority.units.toString() + " lamports) exceeds the full message fee (" +
      network.units.toString() + " lamports) that contains it");
  }
  const priorityRow: FeePreviewRow = {
    label: PRIORITY_FEE, recipient: "validators", asset: LAMPORTS, cost: priority, source: transactionSource,
    counted: "within-network-fee",
  };
  itemised.push(
    { label: NETWORK_FEE, recipient: "validators", asset: LAMPORTS, cost: network, source: transactionSource, counted: "in-total" },
    priorityRow,
    {
      label: RENT_DEPOSIT,
      recipient: "the accounts the transaction creates (refund on close not verified)",
      asset: LAMPORTS,
      cost: checkedCost(input.rentDeposit, RENT_DEPOSIT),
      source: transactionSource,
      counted: "in-total",
    },
  );

  // Per-asset sums in first-seen order; an unknown row adds its asset with nothing known.
  const sums: { asset: string; units: bigint }[] = [];
  const missing: MissingCost[] = [];
  for (const row of itemised) {
    const cost = row.cost;
    if (cost.status === "unknown" || cost.status === "unavailable") {
      missing.push({ label: row.label, status: cost.status, reason: cost.reason });
    }
    if (row.counted !== "in-total") continue;
    let sum = sums.find(entry => entry.asset === row.asset);
    if (sum === undefined) {
      sum = { asset: row.asset, units: 0n };
      sums.push(sum);
    }
    if ("units" in cost) sum.units += cost.units;
  }
  const byAsset: AssetUnits[] = sums.map(sum => ({ asset: sum.asset, units: sum.units }));
  const total: FeePreviewTotal = missing.length === 0
    ? { complete: true, byAsset }
    : { complete: false, missing, atLeast: byAsset };

  const parts = itemised.filter(row => row.counted === "in-total").map(row =>
    row.label === NETWORK_FEE ? rowLine(row) + ", including " + rowLine(priorityRow) : rowLine(row));
  const sentence = "all-in cost: " + parts.join("; ") + "; " + (total.complete
    ? "total " + listUnits(total.byAsset)
    : "total incomplete (" + total.missing.map(item => item.label + " " + item.status).join(", ") +
      "), at least " + listUnits(total.atLeast));
  return { cluster: input.cluster, barkFeeBps: 0n, rows: itemised, total, sentence };
}
