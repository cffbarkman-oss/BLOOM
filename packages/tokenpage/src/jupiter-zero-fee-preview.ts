/**
 * The Jupiter section of a token page: what one swap would take and give, its route and its fees, as Jupiter's
 * Router `/build` answered it without a platform fee.
 *
 * The builder is pure. It takes one preview that the host already holds, and it fetches nothing. It cannot create,
 * sign or submit a transaction, and it refuses a preview that carries one. `jupiterPreviewFacts` turns the
 * result into rows for `PageHtmlView.facts`. The renderer escapes them. A bad preview never makes it throw.
 *
 * - Amounts are shown only in the state "preview". A stale, failed, partial or unknown one keeps that name and has none.
 * - The preview must answer its own request, and the request must trade the page's token on the page's network.
 * - Bark's fee is the constant 0 of the zero-fee policy. A preview that does not report exactly 0 is refused.
 * - A venue fee that nobody reported is unknown, never 0. Bark's own 0 says nothing about it.
 */
import { decimalText, isDecimals, isId, isLine, isTestNetwork, isUnits, own, readFact, readQuote } from "./tokenpage-graduation-progress.js";
import type { TradePanelFact, TradePanelNetwork, TradePanelPage, TradePanelSide } from "./tokenpage-trade-panel.js";
import { BARK_POOL_FEE_BPS, type PoolFact } from "./venues-section.js";

/** One step of Jupiter's route plan. The names are those of `JupiterV2RouteStep` in @bark/venues. Null is a gap in the answer. */
export interface JupiterPreviewStep {
  /** The venue, as Jupiter names it. "unknown" is a gap too. */
  label: string | null;
  inputMint: string | null;
  outputMint: string | null;
  /** The share of its input asset that takes this step, in basis points. */
  bps: number | null;
  /** The venue's own fee, an integer within 0..10000 bps. Omitted means that nobody reported it. */
  venueFeeBps?: PoolFact<number>;
}

/**
 * The quote part of a checked build. The names are those of `JupiterRouterBuild` in @bark/pumpswap, plus `routePlan`.
 * Any other field is refused. So the host copies these and leaves the instructions out.
 */
export interface JupiterPreviewBuild {
  inputMint: string;
  outputMint: string;
  swapMode: "ExactIn";
  /** Base units, like both amounts below. */
  inAmount: bigint;
  /** The expected output. */
  outAmount: bigint;
  /** The least output that the swap would accept. 0 means that it guarantees nothing. */
  otherAmountThreshold: bigint;
  barkFeeBps: 0;
  routePlan: readonly JupiterPreviewStep[];
}

/** What the host asked Jupiter, and what came back. */
export interface JupiterPreviewReading {
  network: TradePanelNetwork;
  inputMint: string;
  outputMint: string;
  /** The exact input that was asked for, in base units. */
  amount: bigint;
  /** The asset on the other side of the page's token. */
  quote: { mint: string; symbol: string; decimals: number };
  /** "unavailable" is a request that failed. */
  build: PoolFact<JupiterPreviewBuild>;
}

export interface JupiterPreviewInput {
  /** The network that the page is about. */
  network: TradePanelNetwork;
  /** The host's last preview, or null while it has none. */
  reading: JupiterPreviewReading | null;
}

/** What the page itself knows. It never comes from the preview. */
export interface JupiterPreviewPage extends TradePanelPage {
  tokenDecimals: number;
}

export interface JupiterPreviewAmount {
  mint: string;
  units: bigint;
  /** Exact, such as "1.5 SOL". The page's own token is always "tokens", because its symbol can imitate another asset. */
  text: string;
}

export interface JupiterPreviewRouteStep {
  venue: string;
  inputMint: string;
  outputMint: string;
  shareBps: number;
  venueFeeBps: TradePanelFact<number>;
}

export interface JupiterPreview {
  /** "buy" when the page's token is the output. */
  side: TradePanelSide;
  quote: { symbol: string; mint: string };
  input: JupiterPreviewAmount;
  output: JupiterPreviewAmount;
  minimumOutput: JupiterPreviewAmount;
  /** In Jupiter's order. Every step starts from the input or from the output of an earlier step. */
  route: JupiterPreviewRouteStep[];
  barkFeeBps: typeof BARK_POOL_FEE_BPS;
  source: string;
  ageSeconds: number;
}

/** Without a preview there is only the state and its reason. The network is null when no supported one was named. */
export type JupiterPreviewSection =
  | { kind: "read-only-preview"; state: "preview"; network: TradePanelNetwork; preview: JupiterPreview; reason: null }
  | { kind: "read-only-preview"; state: "stale" | "failed" | "partial" | "unknown" | "refused"; network: TradePanelNetwork | null; preview: null;
      reason: string };

/** Shorter than the 60 s for a curve or a pool reading, because a quote changes with every trade on its route. */
export const JUPITER_PREVIEW_STALE_AFTER_SECONDS = 30;

/** A longer route is not used at all: a silently shortened one would pass for complete. */
const MAX_STEPS = 32;
const MAX_LABEL = 64;
const FULL_BPS = 10_000;
const READING_FIELDS = ["network", "inputMint", "outputMint", "amount", "quote", "build"];
const BUILD_FIELDS = ["inputMint", "outputMint", "swapMode", "inAmount", "outAmount", "otherAmountThreshold", "barkFeeBps", "routePlan"];
const STEP_FIELDS = ["label", "inputMint", "outputMint", "bps", "venueFeeBps", "percent", "usdValue", "ammKey", "inAmount", "outAmount"];
const REFUSED = {
  network: "This section supports devnet and localnet only.",
  page: "This page does not name a readable token address and decimals.",
  otherNetwork: "The preview is for another network.",
  otherToken: "The preview is for another token.",
  extra: "The preview carries a field that has no place in it, such as a transaction or a second fee.",
  fee: "The preview does not report a Bark fee of 0.",
  mode: "The preview is not for an exact input.",
  otherTrade: "The preview answers another trade than the one asked for.",
} as const;
const NOT_SHOWN = {
  none: "There is no Jupiter preview for this token.",
  malformed: "The preview is malformed and is not used.",
  partial: "The preview lacks a part of its amounts or route and is not used.",
  time: "The preview's time does not match the page's own time.",
} as const;

type Refusal = { readonly refused: string };
type Asked = Pick<JupiterPreviewReading, "inputMint" | "outputMint" | "amount">;
type Checked = Pick<JupiterPreview, "route"> & { readonly outAmount: bigint; readonly minimum: bigint };

const absent = (value: unknown): boolean => value === undefined || value === null;

/** Names only, so that no getter runs. What is not a record has no fields. */
function hasOnly(record: unknown, names: readonly string[]): boolean {
  return typeof record !== "object" || record === null || Reflect.ownKeys(record).every((key) => typeof key === "string" && names.includes(key));
}

/** A share or a fee in basis points, within `least` and 100%, both included. */
function isBps(value: unknown, least: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= least && value <= FULL_BPS;
}

// Both readers below look for a refusal before a gap, and return null for what is malformed or contradicts itself.

/** The route from the asked input to the asked output. */
function readRoute(plan: unknown, asked: Asked, page: TradePanelPage): JupiterPreviewRouteStep[] | "partial" | Refusal | null {
  const length = Array.isArray(plan) ? own(plan, "length") : null;
  if (typeof length !== "number" || length > MAX_STEPS) return null;
  // Every position is read by its number, so a hole in a sparse list is a step without any field.
  const supplied = Array.from({ length }, (_, at) => own(plan, String(at)));
  if (!supplied.every((step) => hasOnly(step, STEP_FIELDS))) return { refused: REFUSED.extra };
  const steps = supplied.map((step) => ({
    venue: own(step, "label"), inputMint: own(step, "inputMint"), outputMint: own(step, "outputMint"), shareBps: own(step, "bps"),
    venueFeeBps: readFact(own(step, "venueFeeBps"), (fee) => (isBps(fee, 0) ? fee : null), page),
  }));
  if (length === 0 || steps.some((step) => step.venue === "unknown" || Object.values(step).some(absent))) return "partial";

  const route: JupiterPreviewRouteStep[] = [];
  const reached = [asked.inputMint];
  let share = 0;
  for (const { venue, inputMint, outputMint, shareBps, venueFeeBps } of steps) {
    if (!isLine(venue, MAX_LABEL) || !isId(inputMint) || !reached.includes(inputMint) || !isId(outputMint) || outputMint === inputMint ||
        outputMint === asked.inputMint || !isBps(shareBps, 1)) return null;
    if (inputMint === asked.inputMint) share += shareBps;
    reached.push(outputMint);
    route.push({ venue, inputMint, outputMint, shareBps, venueFeeBps });
  }
  // The whole input goes in, and nothing is left behind in an asset that no later step takes on.
  const arrives = route.every((step, at) => step.outputMint === asked.outputMint || route.slice(at + 1).some((later) => later.inputMint === step.outputMint));
  return share === FULL_BPS && arrives ? route : null;
}

function readBuild(build: unknown, asked: Asked, page: TradePanelPage): Checked | "partial" | Refusal | null {
  if (typeof build !== "object" || build === null) return null;
  const swapMode = own(build, "swapMode");
  const inputMint = own(build, "inputMint");
  const outputMint = own(build, "outputMint");
  const inAmount = own(build, "inAmount");
  const outAmount = own(build, "outAmount");
  const minimum = own(build, "otherAmountThreshold");
  const routePlan = own(build, "routePlan");
  const answers = (value: unknown, wanted: unknown): boolean => absent(value) || value === wanted;
  // Object.is also refuses -0, "0", 0n and a missing fee. Only the reported number shows it.
  const refused = !Object.is(own(build, "barkFeeBps"), BARK_POOL_FEE_BPS) ? REFUSED.fee
    : !hasOnly(build, BUILD_FIELDS) ? REFUSED.extra
    : !answers(swapMode, "ExactIn") ? REFUSED.mode
    : !answers(inputMint, asked.inputMint) || !answers(outputMint, asked.outputMint) || !answers(inAmount, asked.amount) ? REFUSED.otherTrade : null;
  if (refused !== null) return { refused };

  const route = absent(routePlan) ? "partial" : readRoute(routePlan, asked, page);
  if (route !== null && typeof route === "object" && "refused" in route) return route;
  if (route === "partial" || [swapMode, inputMint, outputMint, inAmount, outAmount, minimum].some(absent)) return "partial";
  return route === null || !isUnits(outAmount, 1n) || !isUnits(minimum, 0n) || minimum > outAmount ? null : { route, outAmount, minimum };
}

function readSection(input: JupiterPreviewInput, page: JupiterPreviewPage): JupiterPreviewSection {
  const named = own(input, "network");
  const network = isTestNetwork(named) ? named : null;
  const none = (state: Exclude<JupiterPreviewSection["state"], "preview">, reason: string): JupiterPreviewSection =>
    ({ kind: "read-only-preview", state, network, preview: null, reason });
  if (network === null) return none("refused", REFUSED.network);
  if (!isId(page.mint) || !isDecimals(page.tokenDecimals)) return none("refused", REFUSED.page);
  const reading = own(input, "reading");
  if (absent(reading)) return none("unknown", NOT_SHOWN.none);
  const inputMint = own(reading, "inputMint");
  const outputMint = own(reading, "outputMint");
  const amount = own(reading, "amount");
  const quote = readQuote(own(reading, "quote"), page.mint);
  if (own(reading, "network") !== network) return none("refused", REFUSED.otherNetwork);
  const side = outputMint === page.mint ? "buy" : "sell";
  const paired = side === "buy" ? inputMint : outputMint;
  if ((side === "sell" && inputMint !== page.mint) || paired === page.mint) return none("refused", REFUSED.otherToken);
  if (!hasOnly(reading, READING_FIELDS)) return none("refused", REFUSED.extra);

  const asked = quote?.mint === paired && isId(inputMint) && isId(outputMint) && isUnits(amount, 1n) ? { inputMint, outputMint, amount } : null;
  const { status, value, reason, source, ageSeconds } = readFact(own(reading, "build"), (build) => asked && readBuild(build, asked, page), page);
  if (status === "unavailable") return none("failed", reason ?? NOT_SHOWN.malformed);
  if (value === null || asked === null || quote === null) return none("unknown", reason ?? NOT_SHOWN.malformed);
  if (typeof value === "object" && "refused" in value) return none("refused", value.refused);
  if (status === "stale") return none("stale", "The preview is more than " + page.staleAfterSeconds + " s old.");
  if (status !== "current" || source === null || ageSeconds === null) return none("unknown", NOT_SHOWN.time);
  if (value === "partial") return none("partial", NOT_SHOWN.partial);

  const amountOf = (mint: string, units: bigint): JupiterPreviewAmount => ({
    mint, units, text: mint === page.mint ? decimalText(units, page.tokenDecimals) + " tokens" : decimalText(units, quote.decimals) + " " + quote.symbol,
  });
  return { kind: "read-only-preview", state: "preview", network, reason: null, preview: {
    side, quote: { symbol: quote.symbol, mint: quote.mint },
    input: amountOf(asked.inputMint, asked.amount), output: amountOf(asked.outputMint, value.outAmount),
    minimumOutput: amountOf(asked.outputMint, value.minimum),
    route: value.route, barkFeeBps: BARK_POOL_FEE_BPS, source, ageSeconds,
  } };
}

/** Builds the section for one page. The page's mint, decimals and time come from the page, never from the preview. */
export function buildJupiterPreviewSection(input: JupiterPreviewInput, page: JupiterPreviewPage): JupiterPreviewSection {
  try {
    return readSection(input, page);
  } catch {
    // A getter or a proxy inside the preview threw. The rest of the page still stands.
    return { kind: "read-only-preview", state: "unknown", network: null, preview: null, reason: NOT_SHOWN.malformed };
  }
}

const STATE_TEXT = { stale: "Stale", failed: "Failed", partial: "Partial", unknown: "Unknown", refused: "Not shown" } as const;
const percent = (bps: number): string => decimalText(BigInt(bps), 2) + "%";

function venueFeeText({ status, value, reason }: TradePanelFact<number>): string {
  if (value === null) return status === "unavailable" ? "Unavailable: " + reason : "Unknown";
  return percent(value) + (status === "current" ? "" : status === "stale" ? ", by a stale reading" : ", by a reading of unknown age");
}

/**
 * The section as rows for `PageHtmlView.facts`, in reading order. Values are plain text and the renderer
 * escapes them. Without a preview there is one row, which names the state and says why.
 */
export function jupiterPreviewFacts(section: JupiterPreviewSection): { label: string; value: string }[] {
  if (section.state !== "preview") return [{ label: "Jupiter preview", value: STATE_TEXT[section.state] + ". " + section.reason }];
  const { side, quote, input, output, minimumOutput, route, barkFeeBps, source, ageSeconds } = section.preview;
  const nameOf = (mint: string): string => mint === quote.mint ? quote.symbol : mint === (side === "buy" ? output : input).mint ? "this token" : mint;
  const perStep = (text: (step: JupiterPreviewRouteStep) => string): string => route.map((step, at) => "Step " + (at + 1) + ": " + text(step)).join(". ");
  return [
    { label: "Jupiter preview", value: "Preview only. It is not an order, and its amounts can change. Network: " + section.network +
      ". Read " + ageSeconds + " s before this page was made. Source: " + source },
    { label: "preview trade", value: (side === "buy" ? "Buy this token with " : "Sell this token for ") + quote.symbol +
      (quote.symbol === quote.mint ? "" : " (" + quote.mint + ")") },
    { label: "preview input", value: input.text },
    { label: "preview output", value: output.text + " expected, at least " + minimumOutput.text },
    { label: "preview route", value: perStep((step) => percent(step.shareBps) + " of " + nameOf(step.inputMint) + " to " +
      nameOf(step.outputMint) + " through " + step.venue) },
    { label: "Bark platform fee", value: percent(barkFeeBps) },
    { label: "venue fees", value: perStep((step) => venueFeeText(step.venueFeeBps)) },
    { label: "network fees", value: "Unknown. The preview does not report them." },
  ];
}
