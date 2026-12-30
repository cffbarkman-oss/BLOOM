/** The text that a user reads, or hears, right before confirming a trade, a bridge transfer or a perp order.
 *
 *   confirmationDisclosure({ kind: "bridge-transfer", ...transfer, maximumDebit, barkFeeBps: 0n, control }, "sv");
 *
 * One call gives every term twice: `value` for the screen and `spoken` for a screen reader. Both hold the
 * same exact amounts and addresses. Only the notation differs (see NumberStyle in format.ts).
 *
 * - Nothing is rounded, summed, converted or estimated. An amount has every decimal place of its asset.
 * - A term that the caller does not have reads "Unknown", "Unavailable" or "Out of date", and `missing`
 *   lists it. It never reads as zero. An empty `missing` does not mean that the action is safe.
 * - Terms that contradict each other, a mainnet, a Bark fee above zero and escrow that Bark controls throw.
 *   Without a disclosure there is nothing to confirm. The error names the term and never repeats its content.
 * - A token name is a claim of its creator. It stands in quotation marks, next to the exact address. Any
 *   character that could forge a line, hide or reorder text, or act as markup is written as its code point.
 *   The result needs no further escaping in HTML text or in a double-quoted attribute.
 *
 * It reads no clock, network or storage, and it cannot sign or send. The caller checks that a quote is still
 * valid, passes "stale" for a value that is too old, and decides whether a missing term blocks the action.
 *
 * Known limits: addresses are checked for their shape only. A name that imitates
 * another one with letters of a different script passes. Names in right-to-left scripts appear as code points, because they could
 * reorder the digits beside them. The Swedish wording is a machine draft. */
import { formatAmount, formatExact, formatSpokenAmount, readDecimal, supportedLocale, type MessageParameters } from "./format.js";
import { currentLocale, type Locale } from "./locale.js";
import { renderMessage } from "./message.js";

/** Why a term has no value. stale: there is one, but it is too old to show. */
export type DisclosureGap = "unknown" | "unavailable" | "stale";

/** The `AssetIdentity` of @bark/quote, and the "chainAsset" of @bark/project, with an optional name. */
export interface DisclosureAsset {
  /** A test network, such as "solana:devnet" or "eip155:84532". */
  readonly chain: string;
  /** The mint or token contract, or "native" for the network's own coin. */
  readonly assetId: string;
  readonly decimals: number;
  /** As the token's creator wrote it. It is not trusted. */
  readonly name?: string | null;
}

export interface DisclosureAmount {
  readonly asset: DisclosureAsset;
  /** Base units. */
  readonly units: bigint;
}

interface SharedTerms {
  /** All that can leave the wallet, with network fees and rent: one amount per asset, never a sum over two. */
  readonly maximumDebit: readonly DisclosureAmount[] | DisclosureGap;
  readonly minimumReceived: { readonly asset: DisclosureAsset; readonly units: bigint | DisclosureGap };
  /** The account that is paid. */
  readonly recipient: string | DisclosureGap;
  readonly barkFeeBps: 0 | 0n | DisclosureGap;
}

export interface MarketTradeTerms extends SharedTerms {
  readonly kind: "market-trade";
  readonly side: "buy" | "sell";
  readonly pays: DisclosureAmount;
  /** The rate that the venue reported. */
  readonly venueFeeBps: number | DisclosureGap;
  /** The Unix second at which the quote ends. */
  readonly expiresAt: number | DisclosureGap;
}

/** A `BridgeTransfer` of @bark/lifecycle fits as it is. */
export interface BridgeTransferTerms extends SharedTerms {
  readonly kind: "bridge-transfer";
  readonly provider: "mayan-swift" | "debridge-dln";
  readonly sent: DisclosureAmount;
  /** The account that pays, and that a refund goes to. */
  readonly sender: string | DisclosureGap;
  /** The last Unix second in which the order can be filled. A Mayan Swift order always has one, so its null is
   * read as unknown. A deBridge DLN order has none: null says so, and a date is refused. */
  readonly deadline: bigint | null | DisclosureGap;
  /** The `BridgeRecoveryControl` of @bark/messaging: who controls each account, as the host found out itself. */
  readonly control: {
    readonly escrow: "provider" | "bark" | "unknown";
    readonly recipient: "user" | "bark" | "unknown";
    readonly refund: "user" | "bark" | "unknown";
  };
}

/** A `HyperliquidOrderPreview` of @bark/orderentry fits as it is. Amounts are plain decimals in USDC. */
export interface PerpOrderTerms {
  readonly kind: "perp-order";
  readonly network: "testnet";
  readonly coin: string;
  readonly side: "buy" | "sell";
  /** In coins. */
  readonly size: string;
  readonly limitPrice: string;
  readonly orderValue: string;
  readonly venueFee:
    | { readonly status: "estimated"; readonly taker: string; /** Negative for a rebate. */ readonly maker: string }
    | { readonly status: "unknown" | "unavailable"; readonly reason: string } | DisclosureGap;
  readonly barkFeeBps: 0 | 0n | DisclosureGap;
  /** The account that holds the position. */
  readonly account: string | DisclosureGap;
  /** What the venue locks for this order. */
  readonly margin: string | DisclosureGap;
  readonly marginMode: "cross" | "isolated" | DisclosureGap;
  /** The `HyperliquidLiquidationPrice` of @bark/simulate, for the position as it is before this order. The
   * venue sends none before a position is open. */
  readonly liquidationPrice:
    | { readonly state: "observed"; readonly price: string } | { readonly state: "unknown"; readonly reason: string } | DisclosureGap;
}

export type ConfirmationTerms = MarketTradeTerms | BridgeTransferTerms | PerpOrderTerms;

export type DisclosureField =
  | "network" | "provider" | "pays" | "outgoing-token" | "maximum-debit" | "minimum-received" | "incoming-token" | "recipient"
  | "size" | "limit-price" | "order-value" | "margin" | "margin-mode" | "bark-fee" | "venue-fee" | "expiry" | "refund-recipient"
  | "recovery" | "liquidation-price" | "risk";

export interface DisclosureLine {
  readonly field: DisclosureField;
  /** not-applicable: this kind of action has no such value, and the line says why. */
  readonly status: "known" | "not-applicable" | DisclosureGap;
  readonly label: string;
  readonly value: string;
  /** Whole sentences with the label, for a screen reader. */
  readonly spoken: string;
}

export interface ConfirmationDisclosure {
  readonly kind: ConfirmationTerms["kind"];
  /** Also the `lang` of the element that shows the text. */
  readonly locale: Locale;
  /** True when nobody has reviewed the translation yet. The view should say so. */
  readonly machineDraft: boolean;
  readonly title: string;
  /** In display order. "maximum-debit" and "risk" can occur more than once. Show all of them. */
  readonly lines: readonly DisclosureLine[];
  /** The terms without a value. */
  readonly missing: readonly DisclosureField[];
  /** The title and one line per term. */
  readonly visualText: string;
  readonly screenReaderText: string;
}

const EN = {
  "disclosure.title.buy": "Buy {received} with {paid}",
  "disclosure.title.sell": "Sell {paid} for {received}",
  "disclosure.title.bridge": "Send {paid} from {from} to {to}",
  "disclosure.title.perp-buy": "Buy {coin} perpetual",
  "disclosure.title.perp-sell": "Sell {coin} perpetual",
  "disclosure.label.network": "Network",
  "disclosure.label.provider": "Bridge provider",
  "disclosure.label.pays-buy": "You pay",
  "disclosure.label.pays-sell": "You sell",
  "disclosure.label.pays-bridge": "You send",
  "disclosure.label.outgoing-token": "Outgoing token on {network}",
  "disclosure.label.incoming-token": "Incoming token on {network}",
  "disclosure.label.maximum-debit": "Maximum debit",
  "disclosure.label.maximum-debit-part": "Maximum debit ({part, number} of {parts, number})",
  "disclosure.label.minimum-received": "Minimum received",
  "disclosure.label.recipient": "Recipient",
  "disclosure.label.account": "Account",
  "disclosure.label.refund-recipient": "Refund recipient",
  "disclosure.label.size": "Order size",
  "disclosure.label.limit-price": "Limit price",
  "disclosure.label.order-value": "Order value",
  "disclosure.label.margin": "Margin",
  "disclosure.label.margin-mode": "Margin mode",
  "disclosure.label.bark-fee": "Bark fee",
  "disclosure.label.venue-fee": "Venue fee",
  "disclosure.label.expiry": "Quote valid until",
  "disclosure.label.deadline": "Order time limit",
  "disclosure.label.recovery": "Recovery",
  "disclosure.label.liquidation-price": "Liquidation price before this order",
  "disclosure.label.risk": "Risk",
  "disclosure.gap.unknown": "Unknown",
  "disclosure.gap.unavailable": "Unavailable",
  "disclosure.gap.stale": "Out of date, so it is not shown",
  "disclosure.value.route": "{from} to {to}",
  "disclosure.value.token": "{name}, address {address}",
  "disclosure.value.coin": "{coin}, the coin of the network",
  "disclosure.value.bark-fee": "0% (0 bps). Bark adds no fee.",
  "disclosure.value.bark-fee-spoken": "0 percent. Bark adds no fee.",
  "disclosure.value.rate": "{percent}% ({bps} bps)",
  "disclosure.value.rate-spoken": "{percent} percent",
  "disclosure.value.no-deadline": "None. The order stays open until someone fills or cancels it.",
  "disclosure.value.limit-buy": "{price} for each {coin}, or lower",
  "disclosure.value.limit-sell": "{price} for each {coin}, or higher",
  "disclosure.value.perp-minimum": "None. This order changes a position and pays out no token.",
  "disclosure.value.perp-fee": "Estimate: {taker} if it fills at once, {maker} if it rests first",
  "disclosure.value.rebate": "a rebate of {amount}",
  "disclosure.value.cross": "Cross",
  "disclosure.value.isolated": "Isolated",
  "disclosure.value.recovery": "A refund is possible, but not certain.",
  "disclosure.risk.market": "Prices and liquidity can change. You can lose everything you pay.",
  "disclosure.risk.names": "Creators choose the names of their tokens. Check the address.",
  "disclosure.risk.minimum-zero": "The minimum is zero. You can receive nothing.",
  "disclosure.risk.mayan-swift": "Mayan Swift refunds an order only after its time limit, if nobody filled it.",
  "disclosure.risk.mayan-swift-cost": "The refund costs come out of the refund, so it can be less than you sent.",
  "disclosure.risk.debridge-dln": "deBridge DLN refunds an order only after you cancel it.",
  "disclosure.risk.debridge-dln-cost": "You cancel on {to}, and that costs a fee.",
  "disclosure.risk.validators": "A refund also needs signatures from validators outside Bark.",
  "disclosure.risk.escrow": "Bark does not hold the escrow and cannot move these funds.",
  "disclosure.risk.recovery-unproven": "It is not proven who controls the escrow and the refund.",
  "disclosure.risk.recipient-unproven": "It is not proven that you control the recipient account.",
  "disclosure.risk.liquidation": "The venue can close your position if its margin runs low.",
  "disclosure.risk.liquidation-estimate": "The venue estimates the liquidation price. This order and funding can move it.",
  "disclosure.risk.liquidation-unknown": "Without a known liquidation price, you can still be liquidated.",
  "disclosure.risk.cross": "With cross margin, you can lose all collateral in this account.",
  "disclosure.risk.isolated": "With isolated margin, you can lose all margin of this position.",
  "disclosure.risk.margin-mode-unknown": "If the margin is cross, you can lose all collateral in this account.",
  "disclosure.risk.final": "You cannot undo this after it is confirmed.",
  "disclosure.risk.outcome": "If the outcome is unknown, do not send it again.",
  "disclosure.risk.missing": "Unknown does not mean zero, and it does not mean safe.",
} as const;

type MessageId = keyof typeof EN;

const SV: Readonly<Record<MessageId, string>> = {
  "disclosure.title.buy": "Köp {received} med {paid}",
  "disclosure.title.sell": "Sälj {paid} mot {received}",
  "disclosure.title.bridge": "Skicka {paid} från {from} till {to}",
  "disclosure.title.perp-buy": "Köp perpetualkontrakt på {coin}",
  "disclosure.title.perp-sell": "Sälj perpetualkontrakt på {coin}",
  "disclosure.label.network": "Nätverk",
  "disclosure.label.provider": "Bryggleverantör",
  "disclosure.label.pays-buy": "Du betalar",
  "disclosure.label.pays-sell": "Du säljer",
  "disclosure.label.pays-bridge": "Du skickar",
  "disclosure.label.outgoing-token": "Utgående token på {network}",
  "disclosure.label.incoming-token": "Inkommande token på {network}",
  "disclosure.label.maximum-debit": "Högsta belopp som dras",
  "disclosure.label.maximum-debit-part": "Högsta belopp som dras ({part, number} av {parts, number})",
  "disclosure.label.minimum-received": "Minsta belopp du får",
  "disclosure.label.recipient": "Mottagare",
  "disclosure.label.account": "Konto",
  "disclosure.label.refund-recipient": "Mottagare av återbetalning",
  "disclosure.label.size": "Orderstorlek",
  "disclosure.label.limit-price": "Limitpris",
  "disclosure.label.order-value": "Ordervärde",
  "disclosure.label.margin": "Marginalsäkerhet",
  "disclosure.label.margin-mode": "Marginalläge",
  "disclosure.label.bark-fee": "Barks avgift",
  "disclosure.label.venue-fee": "Handelsplatsens avgift",
  "disclosure.label.expiry": "Offerten gäller till",
  "disclosure.label.deadline": "Orderns tidsgräns",
  "disclosure.label.recovery": "Återbetalning",
  "disclosure.label.liquidation-price": "Likvidationspris före den här ordern",
  "disclosure.label.risk": "Risk",
  "disclosure.gap.unknown": "Okänt",
  "disclosure.gap.unavailable": "Inte tillgängligt",
  "disclosure.gap.stale": "Inaktuellt, så det visas inte",
  "disclosure.value.route": "{from} till {to}",
  "disclosure.value.token": "{name}, adress {address}",
  "disclosure.value.coin": "{coin}, nätverkets egen valuta",
  "disclosure.value.bark-fee": "0 % (0 bps). Bark lägger inte till någon avgift.",
  "disclosure.value.bark-fee-spoken": "0 procent. Bark lägger inte till någon avgift.",
  "disclosure.value.rate": "{percent} % ({bps} bps)",
  "disclosure.value.rate-spoken": "{percent} procent",
  "disclosure.value.no-deadline": "Ingen. Ordern är öppen tills någon utför eller avbryter den.",
  "disclosure.value.limit-buy": "{price} för varje {coin}, eller lägre",
  "disclosure.value.limit-sell": "{price} för varje {coin}, eller högre",
  "disclosure.value.perp-minimum": "Inget. Ordern ändrar en position och betalar inte ut någon token.",
  "disclosure.value.perp-fee": "Uppskattning: {taker} om ordern utförs direkt, {maker} om den först väntar",
  "disclosure.value.rebate": "en rabatt på {amount}",
  "disclosure.value.cross": "Korsmarginal",
  "disclosure.value.isolated": "Isolerad marginal",
  "disclosure.value.recovery": "En återbetalning är möjlig, men inte säker.",
  "disclosure.risk.market": "Priser och likviditet kan ändras. Du kan förlora allt du betalar.",
  "disclosure.risk.names": "Skaparna väljer namnen på sina token. Kontrollera adressen.",
  "disclosure.risk.minimum-zero": "Minsta belopp är noll. Du kan bli helt utan.",
  "disclosure.risk.mayan-swift": "Mayan Swift återbetalar först efter tidsgränsen, om ingen har utfört ordern.",
  "disclosure.risk.mayan-swift-cost": "Kostnaderna dras från återbetalningen, så den kan bli mindre än du skickade.",
  "disclosure.risk.debridge-dln": "deBridge DLN återbetalar en order först när du avbryter den.",
  "disclosure.risk.debridge-dln-cost": "Du avbryter på {to}, och det kostar en avgift.",
  "disclosure.risk.validators": "En återbetalning kräver också signaturer från validerare utanför Bark.",
  "disclosure.risk.escrow": "Bark håller inte de låsta pengarna och kan inte flytta dem.",
  "disclosure.risk.recovery-unproven": "Det är inte bevisat vem som styr låsningen och återbetalningen.",
  "disclosure.risk.recipient-unproven": "Det är inte bevisat att du styr mottagarkontot.",
  "disclosure.risk.liquidation": "Handelsplatsen kan stänga din position om säkerheten blir för låg.",
  "disclosure.risk.liquidation-estimate": "Handelsplatsen uppskattar likvidationspriset. Ordern och finansieringen kan flytta det.",
  "disclosure.risk.liquidation-unknown": "Även utan känt likvidationspris kan du bli likviderad.",
  "disclosure.risk.cross": "Med korsmarginal kan du förlora all säkerhet på kontot.",
  "disclosure.risk.isolated": "Med isolerad marginal kan du förlora positionens hela säkerhet.",
  "disclosure.risk.margin-mode-unknown": "Med korsmarginal kan du förlora all säkerhet på kontot, och läget är okänt.",
  "disclosure.risk.final": "Du kan inte ångra detta efter att det har bekräftats.",
  "disclosure.risk.outcome": "Om utfallet är okänt, skicka inte igen.",
  "disclosure.risk.missing": "Okänt betyder inte noll, och det betyder inte säkert.",
};

/** Kept here and not in `locales/`, whose gate wants a literal `translate` call from another package for each
 * message. The form is the same, so `validateCatalogues` checks these two as well. */
export const DISCLOSURE_CATALOGUES = {
  en: { "machine-draft": false, messages: EN },
  sv: { "machine-draft": true, messages: SV },
} as const satisfies Readonly<Record<Locale, unknown>>;

/** The test networks of @bark/lifecycle. A mainnet has no row and is refused. */
const NETWORKS = {
  "solana:devnet": { name: "Solana devnet", family: "solana", coin: "SOL" },
  "solana:testnet": { name: "Solana testnet", family: "solana", coin: "SOL" },
  "solana:localnet": { name: "Solana localnet", family: "solana", coin: "SOL" },
  "eip155:11155111": { name: "Ethereum Sepolia", family: "evm", coin: "ETH" },
  "eip155:97": { name: "BNB Smart Chain testnet", family: "evm", coin: "BNB" },
  "eip155:421614": { name: "Arbitrum Sepolia", family: "evm", coin: "ETH" },
  "eip155:84532": { name: "Base Sepolia", family: "evm", coin: "ETH" },
  "eip155:998": { name: "HyperEVM testnet", family: "evm", coin: "HYPE" },
} as const;
type Network = typeof NETWORKS[keyof typeof NETWORKS];

const FAMILIES = {
  solana: { address: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, coinDecimals: 9 },
  evm: { address: /^0x[0-9a-fA-F]{40}$/, coinDecimals: 18 },
} as const;

/** The refund rules are those of `bridge-recovery-notice.ts` in @bark/messaging. Change both together. */
const PROVIDERS = {
  "mayan-swift": { name: "Mayan Swift", timeLimit: true, rule: "disclosure.risk.mayan-swift", cost: "disclosure.risk.mayan-swift-cost" },
  "debridge-dln": { name: "deBridge DLN", timeLimit: false, rule: "disclosure.risk.debridge-dln", cost: "disclosure.risk.debridge-dln-cost" },
} as const;

/** Wrapped SOL has the same mint on every Solana network, so its name does not depend on a creator. */
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

const U256_MAX = 2n ** 256n - 1n;
/** More assets than any one action debits. */
const MAX_DEBITS = 8;
const MAX_NAME_LENGTH = 32;
/** 9999-12-31T23:59:59Z */
const LAST_SECOND = 253_402_300_799n;

const refused = (what: string): TypeError => new TypeError("disclosure refused: " + what);

/** One data field of the object itself. No getter runs, and nothing is inherited. */
function own(value: unknown, name: PropertyKey): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  const field = Object.getOwnPropertyDescriptor(value, name);
  return field !== undefined && Object.hasOwn(field, "value") ? field.value : undefined;
}

/** The row of a table for an unchecked key. */
function rowOf<T>(table: Readonly<Record<string, T>>, key: unknown, what: string): T {
  if (typeof key !== "string" || !Object.hasOwn(table, key)) throw refused(what);
  return table[key]!;
}

/** The gap that a value stands for, or nothing when there is something to read. Also takes the
 * `{ state, reason }` and `{ status, reason }` forms of the venue readers. */
function gapOf(value: unknown): DisclosureGap | undefined {
  if (value === undefined || value === null) return "unknown";
  const told = typeof value === "object" ? own(value, "state") ?? own(value, "status") : value;
  if (told !== "unknown" && told !== "unavailable" && told !== "stale") return undefined;
  return own(value, "reason") === "stale" ? "stale" : told;
}

/** A value on the screen and in a screen reader. */
interface Wording { readonly visual: string; readonly spoken: string }
const same = (text: string): Wording => ({ visual: text, spoken: text });

/** Matches each character of a token name that is not printed as it is:
 * - everything except letters, digits, pictographs, single inner spaces and a few harmless signs,
 * - a full stop that could end a sentence,
 * - characters without a glyph, and the blocks that Unicode reserves for right-to-left scripts. */
const UNSAFE_IN_NAME = new RegExp([
  "[^\\p{L}\\p{N}\\p{Extended_Pictographic} .$_+#-]",
  "(?<![\\p{L}\\p{N}])\\.", "\\.(?![\\p{L}\\p{N}])",
  "^ ", " $", " (?= )",
  "[\\p{Default_Ignorable_Code_Point}\\u0590-\\u08ff\\ufb1d-\\ufdff\\ufe70-\\ufeff\\u{10800}-\\u{10fff}\\u{1e800}-\\u{1efff}]",
].join("|"), "gu");

function printableName(name: string, locale: Locale): string {
  const text = name.replace(UNSAFE_IN_NAME, char => "\\u{" + char.codePointAt(0)!.toString(16).toUpperCase() + "}");
  return (locale === "sv" ? "”" : "“") + text + "”";
}

/** Two names with the same result are too easy to confuse. */
const looksOf = (name: string): string => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") || name;

interface Asset {
  readonly network: Network;
  /** Equal for two spellings of one address. */
  readonly identity: string;
  /** Null for the network's own coin. */
  readonly address: string | null;
  readonly decimals: number;
  /** Bark's own name for a coin that no creator named. */
  readonly knownAs: string | null;
  /** The creator's name for it. Null when there is none, or when it is too long to show whole. */
  readonly claimed: string | null;
}

function readAddress(network: Network, value: unknown, what: string): string {
  if (typeof value !== "string" || !FAMILIES[network.family].address.test(value)) throw refused(what);
  return value;
}

function readAsset(value: unknown, what: string): Asset {
  const network = rowOf<Network>(NETWORKS, own(value, "chain"), what + " network");
  const assetId = own(value, "assetId"), decimals = own(value, "decimals"), name = own(value, "name") ?? null;
  if (typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0 || decimals > 100) throw refused(what + " decimals");
  if (name !== null && typeof name !== "string") throw refused(what + " name");
  const native = assetId === "native", address = native ? null : readAddress(network, assetId, what + " address");
  const knownAs = native ? network.coin : network.family === "solana" && address === WRAPPED_SOL ? "wrapped SOL" : null;
  if (knownAs !== null && decimals !== FAMILIES[network.family].coinDecimals) throw refused(what + " decimals");
  return {
    network, address, decimals, knownAs,
    identity: network.name + " " + (address === null ? "native" : network.family === "evm" ? address.toLowerCase() : address),
    claimed: name === null || name === "" || name.length > 2 * MAX_NAME_LENGTH || [...name].length > MAX_NAME_LENGTH ? null : name,
  };
}

function readUnits(value: unknown, least: bigint, what: string): bigint {
  if (typeof value !== "bigint" || value < least || value > U256_MAX) throw refused(what);
  return value;
}

/** What an amount of the asset is counted in. A name that could be mistaken for the network's coin, or for
 * the other asset on the same network, gives way to the address. */
function unitOf(asset: Asset, other: Asset | null, locale: Locale): string {
  if (asset.knownAs !== null) return asset.knownAs;
  if (asset.claimed === null) return asset.address!;
  const taken = [asset.network.coin, "wrapped " + asset.network.coin];
  if (other !== null && other.network === asset.network) taken.push(other.knownAs ?? other.claimed ?? "");
  const looks = looksOf(asset.claimed);
  return taken.some(name => looksOf(name) === looks) ? asset.address! : printableName(asset.claimed, locale);
}

function readTime(value: unknown, what: string): Wording {
  const seconds = typeof value === "number" && Number.isSafeInteger(value) ? readDecimal(String(value))!.units : value;
  if (typeof seconds !== "bigint" || seconds < 1n || seconds > LAST_SECOND) throw refused(what);
  return same(new Date(Number(seconds) * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC"));
}

/** Collects the lines of one disclosure. */
function sheet(kind: ConfirmationTerms["kind"], locale: Locale) {
  const lines: DisclosureLine[] = [], missing: DisclosureField[] = [];
  const say = (id: MessageId, parameters?: MessageParameters): string =>
    renderMessage(DISCLOSURE_CATALOGUES[locale].messages[id], parameters, locale);
  const both = (id: MessageId, parameters: (style: keyof Wording) => MessageParameters): Wording =>
    ({ visual: say(id, parameters("visual")), spoken: say(id, parameters("spoken")) });
  const sentence = (text: string): string => text.endsWith(".") ? text : text + ".";

  function add(field: DisclosureField, label: string, value: Wording, status: DisclosureLine["status"] = "known"): void {
    lines.push(Object.freeze({ field, status, label, value: value.visual, spoken: sentence(label + ": " + value.spoken) }));
  }
  /** Adds the value that `read` makes of a term, or the reason why there is none. */
  function term<T>(field: DisclosureField, label: string, value: T, read: (value: Exclude<T, DisclosureGap>) => Wording): void {
    const gap = gapOf(value);
    if (gap === undefined) return add(field, label, read(value as Exclude<T, DisclosureGap>));
    missing.push(field);
    add(field, label, same(say(`disclosure.gap.${gap}`)), gap);
  }
  const risk = (id: MessageId, parameters?: MessageParameters): void =>
    add("risk", say("disclosure.label.risk"), same(say(id, parameters)));

  return {
    say, both, add, term, risk,
    amount: (units: bigint, decimals: number, unit: string): Wording =>
      ({ visual: formatAmount(units, decimals, unit, locale), spoken: formatSpokenAmount(units, decimals, unit, locale) }),
    /** F1, 8 Dec 2026: Bark charges nothing. A missing fee is not read as zero. */
    barkFee(value: unknown): void {
      term("bark-fee", say("disclosure.label.bark-fee"), value, fee => {
        if (fee !== 0 && fee !== 0n) throw refused("the Bark fee must be zero");
        return { visual: say("disclosure.value.bark-fee"), spoken: say("disclosure.value.bark-fee-spoken") };
      });
    },
    finish(title: string): ConfirmationDisclosure {
      risk("disclosure.risk.final");
      risk("disclosure.risk.outcome");
      if (missing.length > 0) risk("disclosure.risk.missing");
      return Object.freeze({
        kind, locale, machineDraft: DISCLOSURE_CATALOGUES[locale]["machine-draft"], title,
        lines: Object.freeze(lines), missing: Object.freeze(missing),
        visualText: [title, ...lines.map(line => line.label + ": " + line.value)].join("\n"),
        screenReaderText: [sentence(title), ...lines.map(line => line.spoken)].join(" "),
      });
    },
  };
}
type Sheet = ReturnType<typeof sheet>;

/** The assets and amounts of a trade or a bridge transfer. */
function readSwap(terms: unknown, pays: unknown, locale: Locale) {
  const paid = readAsset(own(pays, "asset"), "paid asset"), units = readUnits(own(pays, "units"), 1n, "paid amount");
  const minimum = own(terms, "minimumReceived"), received = readAsset(own(minimum, "asset"), "received asset");
  return {
    paid, units, received, minimum: own(minimum, "units"),
    paidUnit: unitOf(paid, received, locale), receivedUnit: unitOf(received, paid, locale),
  };
}
type Swap = ReturnType<typeof readSwap>;

/** One line per asset that can leave the wallet. */
function addMaximumDebit(out: Sheet, { paid, units, paidUnit }: Swap, value: unknown): void {
  const label = out.say("disclosure.label.maximum-debit"), field = "maximum-debit";
  if (gapOf(value) !== undefined) return out.term(field, label, value, () => { throw refused("maximum debit"); });
  if (!Array.isArray(value)) throw refused("maximum debit");
  const parts = value.length;
  if (!(parts >= 1 && parts <= MAX_DEBITS)) throw refused("maximum debit");
  const seen: string[] = [];
  let covered = false;
  for (let part = 1; part <= parts; part += 1) {
    const debit = own(value, part - 1), asset = readAsset(own(debit, "asset"), "debited asset");
    const debited = readUnits(own(debit, "units"), 0n, "debited amount");
    if (asset.network !== paid.network) throw refused("a debit on another network");
    if (seen.includes(asset.identity)) throw refused("two debits of one asset");
    seen.push(asset.identity);
    const isPaid = asset.identity === paid.identity;
    if (isPaid && asset.decimals !== paid.decimals) throw refused("debited asset decimals");
    if (isPaid && debited >= units) covered = true;
    // Only the paid asset has a line with its address. Any other token is counted by its address.
    out.add(field, parts === 1 ? label : out.say("disclosure.label.maximum-debit-part", { part, parts }),
      out.amount(debited, asset.decimals, isPaid ? paidUnit : asset.knownAs ?? asset.address!));
  }
  if (!covered) throw refused("the maximum debit does not cover the paid amount");
}

/** From the exact amounts to the Bark fee: the part that is the same for a trade and a bridge transfer. */
function addSwap(out: Sheet, swap: Swap, terms: unknown, paysLabel: MessageId): void {
  const { paid, units, paidUnit, received, receivedUnit, minimum } = swap;
  const token = (field: "outgoing-token" | "incoming-token", asset: Asset, unit: string): void =>
    out.add(field, out.say(`disclosure.label.${field}`, { network: asset.network.name }), same(
      asset.address === null ? out.say("disclosure.value.coin", { coin: unit })
        : unit === asset.address ? unit : out.say("disclosure.value.token", { name: unit, address: asset.address })));
  out.add("pays", out.say(paysLabel), out.amount(units, paid.decimals, paidUnit));
  token("outgoing-token", paid, paidUnit);
  addMaximumDebit(out, swap, own(terms, "maximumDebit"));
  out.term("minimum-received", out.say("disclosure.label.minimum-received"), minimum, value =>
    out.amount(readUnits(value, 0n, "minimum received"), received.decimals, receivedUnit));
  token("incoming-token", received, receivedUnit);
  out.term("recipient", out.say("disclosure.label.recipient"), own(terms, "recipient"), value =>
    same(readAddress(received.network, value, "recipient address")));
  out.barkFee(own(terms, "barkFeeBps"));
}

function addSwapRisks(out: Sheet, { paid, received, minimum }: Swap): void {
  if (minimum === 0n) out.risk("disclosure.risk.minimum-zero");
  if (paid.knownAs === null || received.knownAs === null) out.risk("disclosure.risk.names");
}

function marketTrade(terms: unknown, locale: Locale): ConfirmationDisclosure {
  const out = sheet("market-trade", locale), swap = readSwap(terms, own(terms, "pays"), locale), side = own(terms, "side");
  if (side !== "buy" && side !== "sell") throw refused("side");
  if (swap.paid.network !== swap.received.network) throw refused("a trade on two networks");
  if (swap.paid.identity === swap.received.identity) throw refused("a trade of one asset for itself");
  out.add("network", out.say("disclosure.label.network"), same(swap.paid.network.name));
  addSwap(out, swap, terms, `disclosure.label.pays-${side}`);
  out.term("venue-fee", out.say("disclosure.label.venue-fee"), own(terms, "venueFeeBps"), value => {
    const bps = typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000
      ? readDecimal(String(value)) : undefined;
    if (bps === undefined) throw refused("venue fee");
    return {
      visual: out.say("disclosure.value.rate", { percent: formatExact(bps.units, 2, locale), bps: formatExact(bps.units, 0, locale) }),
      spoken: out.say("disclosure.value.rate-spoken", { percent: formatExact(bps.units, 2, locale, "spoken") }),
    };
  });
  out.term("expiry", out.say("disclosure.label.expiry"), own(terms, "expiresAt"), value => readTime(value, "quote expiry"));
  out.risk("disclosure.risk.market");
  addSwapRisks(out, swap);
  return out.finish(out.say(`disclosure.title.${side}`, { paid: swap.paidUnit, received: swap.receivedUnit }));
}

function bridgeTransfer(terms: unknown, locale: Locale): ConfirmationDisclosure {
  const control = own(terms, "control");
  const escrow = own(control, "escrow"), recipient = own(control, "recipient"), refund = own(control, "refund");
  // B1, 8 Dec 2026: never custody of user funds. It is judged first, whatever else is wrong.
  if ([escrow, recipient, refund].includes("bark")) throw refused("Bark must not control the escrow, the recipient or the refund");
  const provider = rowOf<typeof PROVIDERS[keyof typeof PROVIDERS]>(PROVIDERS, own(terms, "provider"), "bridge provider");
  const out = sheet("bridge-transfer", locale), swap = readSwap(terms, own(terms, "sent"), locale);
  const { paid, received } = swap, from = paid.network.name, to = received.network.name;
  if (paid.network === received.network) throw refused("a bridge transfer within one network");
  out.add("network", out.say("disclosure.label.network"), same(out.say("disclosure.value.route", { from, to })));
  out.add("provider", out.say("disclosure.label.provider"), same(provider.name));
  addSwap(out, swap, terms, "disclosure.label.pays-bridge");
  const deadline = own(terms, "deadline");
  // Here a date would promise a refund that does not come by itself.
  if (!provider.timeLimit && gapOf(deadline) === undefined) throw refused("time limit");
  if (!provider.timeLimit && deadline === null)
    out.add("expiry", out.say("disclosure.label.deadline"), same(out.say("disclosure.value.no-deadline")));
  else out.term("expiry", out.say("disclosure.label.deadline"), deadline, value => readTime(value, "time limit"));
  out.term("refund-recipient", out.say("disclosure.label.refund-recipient"), own(terms, "sender"), value =>
    same(readAddress(paid.network, value, "sender address")));

  const recoverable = escrow === "provider" && refund === "user";
  out.term("recovery", out.say("disclosure.label.recovery"), recoverable ? true : "unknown", () => same(out.say("disclosure.value.recovery")));
  if (!recoverable) out.risk("disclosure.risk.recovery-unproven");
  if (recipient !== "user") out.risk("disclosure.risk.recipient-unproven");
  out.risk(provider.rule);
  out.risk(provider.cost, provider.cost === "disclosure.risk.debridge-dln-cost" ? { to } : undefined);
  out.risk("disclosure.risk.validators");
  if (escrow === "provider") out.risk("disclosure.risk.escrow");
  addSwapRisks(out, swap);
  return out.finish(out.say("disclosure.title.bridge", { paid: swap.paidUnit, from, to }));
}

/** The venue sends zero when it has no price. Shown as zero, it would read as "cannot be liquidated". */
function readLiquidation(reading: unknown): NonNullable<ReturnType<typeof readDecimal>> | DisclosureGap {
  const gap = gapOf(reading);
  if (gap !== undefined) return gap;
  const price = own(reading, "state") === "observed" ? readDecimal(own(reading, "price")) : undefined;
  if (price === undefined || price.units < 0n) throw refused("liquidation price");
  return price.units === 0n ? "unknown" : price;
}

function perpOrder(terms: unknown, locale: Locale): ConfirmationDisclosure {
  const out = sheet("perp-order", locale), coin = own(terms, "coin"), side = own(terms, "side");
  if (own(terms, "network") !== "testnet") throw refused("network");
  if (typeof coin !== "string" || !/^[A-Za-z0-9]{1,32}$/.test(coin)) throw refused("coin");
  if (side !== "buy" && side !== "sell") throw refused("side");
  const decimal = (value: unknown, least: bigint, what: string) => {
    const read = readDecimal(value);
    if (read === undefined || read.units < least) throw refused(what);
    return read;
  };
  const amount = (value: unknown, unit: string, least: bigint, what: string): Wording => {
    const { units, decimals } = decimal(value, least, what);
    return out.amount(units, decimals, unit);
  };

  out.add("network", out.say("disclosure.label.network"), same("Hyperliquid testnet"));
  out.add("size", out.say("disclosure.label.size"), amount(own(terms, "size"), coin, 1n, "size"));
  const price = amount(own(terms, "limitPrice"), "USDC", 1n, "limit price");
  out.add("limit-price", out.say("disclosure.label.limit-price"), out.both(`disclosure.value.limit-${side}`, style => ({ price: price[style], coin })));
  out.add("order-value", out.say("disclosure.label.order-value"), amount(own(terms, "orderValue"), "USDC", 1n, "order value"));
  out.term("margin", out.say("disclosure.label.margin"), own(terms, "margin"), value => amount(value, "USDC", 0n, "margin"));
  const mode = own(terms, "marginMode");
  out.term("margin-mode", out.say("disclosure.label.margin-mode"), mode, value => {
    if (value !== "cross" && value !== "isolated") throw refused("margin mode");
    return same(out.say(`disclosure.value.${value}`));
  });
  out.add("minimum-received", out.say("disclosure.label.minimum-received"), same(out.say("disclosure.value.perp-minimum")), "not-applicable");
  out.term("recipient", out.say("disclosure.label.account"), own(terms, "account"), value =>
    same(readAddress(NETWORKS["eip155:998"], value, "account address")));
  out.barkFee(own(terms, "barkFeeBps"));
  out.term("venue-fee", out.say("disclosure.label.venue-fee"), own(terms, "venueFee"), value => {
    if (own(value, "status") !== "estimated") throw refused("venue fee");
    const taker = amount(own(value, "taker"), "USDC", 0n, "taker fee"), makerFee = readDecimal(own(value, "maker"));
    if (makerFee === undefined) throw refused("maker fee");
    const { units, decimals } = makerFee, paid = out.amount(units < 0n ? -units : units, decimals, "USDC");
    const maker = units < 0n ? out.both("disclosure.value.rebate", style => ({ amount: paid[style] })) : paid;
    return out.both("disclosure.value.perp-fee", style => ({ taker: taker[style], maker: maker[style] }));
  });

  const liquidation = readLiquidation(own(terms, "liquidationPrice"));
  // Without a unit: the venue quotes some coins in USDT, others in USDC.
  out.term("liquidation-price", out.say("disclosure.label.liquidation-price"), liquidation, ({ units, decimals }) =>
    ({ visual: formatExact(units, decimals, locale), spoken: formatExact(units, decimals, locale, "spoken") }));
  out.risk("disclosure.risk.liquidation");
  out.risk(typeof liquidation === "string" ? "disclosure.risk.liquidation-unknown" : "disclosure.risk.liquidation-estimate");
  out.risk(mode === "cross" || mode === "isolated" ? `disclosure.risk.${mode}` : "disclosure.risk.margin-mode-unknown");
  return out.finish(out.say(`disclosure.title.perp-${side}`, { coin }));
}

/** Throws a TypeError for terms that must not be confirmed, and a RangeError for an unsupported locale. */
export function confirmationDisclosure(terms: ConfirmationTerms, locale: Locale = currentLocale()): ConfirmationDisclosure {
  const language = supportedLocale(locale);
  switch (own(terms, "kind")) {
    case "market-trade": return marketTrade(terms, language);
    case "bridge-transfer": return bridgeTransfer(terms, language);
    case "perp-order": return perpOrder(terms, language);
    default: throw refused("kind");
  }
}
