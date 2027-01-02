/**
 * `marketplaceSellPreviewCmd`: prints one saved marketplace sell preview. The CLI entry does not route to it yet.
 *
 * The file is the JSON of a `MarketSellPreview`, as `previewMarketSell` in packages/launch/src/market-sell-ticket.ts
 * returns it. A host that has no quote writes null, {"state":"unknown"} or {"state":"unavailable"} in its place.
 * The CLI does not depend on that package, so this file restates its rules. The tests compare both.
 *
 * - Devnet only. Every other network is refused, and no flag or environment variable changes that.
 * - Offline and read-only. It opens one file for reading. It has no network, wallet or transaction code.
 *   It refuses a file with an extra field, such as a transaction or signature.
 * - The quote has one state: observed, stale, unknown or unavailable. What the seller would receive is printed
 *   only while the quote is observed. Otherwise the state stands in place of the amount.
 * - Time comes from this computer, never from the file. When the caller asks about another time, the output says so.
 * - Amounts stay exact. A precision that nobody established is not guessed.
 * - The file is unsigned, so it is only a claim. No refusal repeats a value or the path.
 */
import { decodeBase58, isBase58, quoteDenomination } from "@bark/solana";
import { formatAmount } from "./format.js";
import { readStableFile } from "./replay.js";

/** A real preview has less than 1 KB. */
export const MAX_PREVIEW_BYTES = 16 * 1024;

export const MARKETPLACE_SELL_PREVIEW_USAGE = [
  "Marketplace sell preview (devnet only, offline; nothing is signed or sent):",
  "  bark-recon marketplace-sell-preview <preview.json> [<unix seconds>]",
  "The second argument asks about a time other than now.",
  "",
  "The exit code is 0 only for an observed quote that has not expired. A wrong command line gives 2.",
  "Any other preview or file gives 1.",
].join("\n");

interface ObservedQuote {
  readonly quoteId: string;
  readonly expectedOutput: bigint;
  readonly worstOutput: bigint;
  readonly quotedAt: number;
  /** First second at which the quote no longer holds. */
  readonly expiresAt: number;
}
interface SellPreview {
  readonly requestId: string;
  readonly tokenMint: string;
  readonly quoteMint: string;
  readonly amount: bigint;
  readonly previewedAt: number;
  readonly quote: ObservedQuote | "unknown" | "unavailable";
}
type QuoteLabel = "observed" | "stale" | "unknown" | "unavailable";

const PREVIEW_FIELDS = ["network", "side", "requestId", "tokenMint", "quoteMint", "amount", "barkFeeBps", "quote", "previewedAt"];
const QUOTE_FIELDS = ["state", "quoteId", "expectedOutput", "worstOutput", "quotedAt", "expiresAt"];
/** The default limit of the sell review, which calls a quote unknown when it claims to hold for longer. */
const MAX_QUOTE_SECONDS = 30;
const U64_MAX = (1n << 64n) - 1n;
/** The last second that a Date can show. */
const LAST_SECOND = 8_640_000_000_000;

/** Ends the command. The message is fixed text, never a value from the file. */
class Refused extends Error {}
function need(condition: boolean, problem: string): asserts condition {
  if (!condition) throw new Refused(problem);
}

/** The object, when it has exactly these fields. */
function fieldsOf(value: unknown, names: readonly string[]): Readonly<Record<string, unknown>> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name)) ? value as Record<string, unknown> : null;
}

const isSecond = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= LAST_SECOND;
const isIdentifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);

/** 32 bytes of base58. All zeros is the system program, which is no token. */
function isMint(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44 || !isBase58(value)) return false;
  const bytes = decodeBase58(value);
  return bytes.length === 32 && bytes.some(byte => byte !== 0);
}

/** Positive base units within u64, as decimal text. A JSON number is refused: it may be rounded. */
function unitsOf(value: unknown): bigint {
  need(typeof value === "string" && /^[1-9]\d{0,19}$/.test(value), "An amount is not a positive whole number of base units, written as text.");
  const units = BigInt(value);
  need(units <= U64_MAX, "An amount is larger than any token amount.");
  return units;
}

function readQuote(value: unknown, previewedAt: number): SellPreview["quote"] {
  if (value === null) return "unknown";
  const missing = fieldsOf(value, ["state"])?.state;
  if (missing === "unknown" || missing === "unavailable") return missing;
  const quote = fieldsOf(value, QUOTE_FIELDS);
  need(quote !== null && quote.state === "observed", "The quote has a missing field, an unexpected field or an unknown state.");
  const { quoteId, quotedAt, expiresAt } = quote;
  need(isIdentifier(quoteId), "The quote id is malformed.");
  need(isSecond(quotedAt) && isSecond(expiresAt) && quotedAt <= previewedAt && previewedAt < expiresAt, "The times do not fit together.");
  const expectedOutput = unitsOf(quote.expectedOutput), worstOutput = unitsOf(quote.worstOutput);
  need(worstOutput <= expectedOutput, "The least output is above the expected output.");
  return { quoteId, expectedOutput, worstOutput, quotedAt, expiresAt };
}

function readPreview(text: string): SellPreview {
  let file: unknown;
  try { file = JSON.parse(text); } catch { throw new Refused("The file is not JSON."); }
  need((file as { network?: unknown } | null)?.network === "devnet",
    "The file is not for devnet. This command does not preview mainnet or any other network.");
  // Without the space between its parts, the text must be its own JSON.stringify. Repeated fields and rounded numbers break that.
  const compact = text.replace(/"(?:[^"\\]|\\[^])*"|[ \t\r\n]+/g, part => part.startsWith("\"") ? part : "");
  need(compact === JSON.stringify(file), "A field is repeated, or a value is written in an unusual way.");
  const row = fieldsOf(file, PREVIEW_FIELDS);
  need(row !== null, "A field is missing, or a field has no place in a sell preview.");
  const { side, requestId, tokenMint, quoteMint, barkFeeBps, previewedAt } = row;
  need(side === "sell", "The preview is not for a sell.");
  need(barkFeeBps === 0, "The Bark fee is not known to be 0.");
  need(isIdentifier(requestId), "The request id is malformed.");
  need(isMint(tokenMint) && isMint(quoteMint) && tokenMint !== quoteMint, "The two mints are malformed or the same.");
  need(isSecond(previewedAt), "The time of the preview is malformed.");
  return { requestId, tokenMint, quoteMint, amount: unitsOf(row.amount), previewedAt, quote: readQuote(row.quote, previewedAt) };
}

const instant = (second: number) => new Date(second * 1000).toISOString().replace(".000Z", "Z");

/** The state of this preview's own quote at `now`, and why. */
function labelOf({ quote, previewedAt }: SellPreview, now: number): readonly [QuoteLabel, string] {
  if (quote === "unknown") return ["unknown", "The file has no quote."];
  if (quote === "unavailable") return ["unavailable", "The host could not read a quote."];
  if (previewedAt > now) return ["unknown", "The preview is from after the time of this check."];
  if (quote.expiresAt - quote.quotedAt > MAX_QUOTE_SECONDS)
    return ["unknown", "It claims to hold for more than " + MAX_QUOTE_SECONDS + " seconds."];
  return now < quote.expiresAt ? ["observed", "It expires at " + instant(quote.expiresAt) + "."]
    : ["stale", "It expired at " + instant(quote.expiresAt) + "."];
}

function describe(preview: SellPreview, [state, why]: readonly [QuoteLabel, string], now: number, chosen: boolean): string {
  const { requestId, tokenMint, quoteMint, amount, previewedAt, quote } = preview;
  // Nine digits are the full precision of SOL, the only asset whose precision is known here. Nothing is cut off.
  const exact = (units: bigint, mint: string) => formatAmount(units, quoteDenomination(mint), 9);
  const received = (field: "expectedOutput" | "worstOutput") =>
    state === "observed" && typeof quote === "object" ? exact(quote[field], quoteMint) : state;
  return [
    "Marketplace sell preview: devnet",
    "Checked at: " + instant(now) + (chosen ? " (the time that you gave, not the current time)" : ""),
    "Previewed at: " + instant(previewedAt),
    "Request: " + requestId,
    "Quote: " + state + ". " + why,
    ...(typeof quote === "object" ? ["Quote id: " + quote.quoteId] : []),
    "Sell: " + exact(amount, tokenMint),
    "Receive, expected: " + received("expectedOutput"),
    "Receive, at least: " + received("worstOutput"),
    "Bark fee: 0 bps",
    "Venue and network fees: unknown. The preview does not report them.",
    "Nothing was signed or sent. The file is unsigned, so this is only what it claims.",
  ].join("\n") + "\n";
}

/** The file, then optionally the time to ask about. Null otherwise. A path that begins with "-" needs "./". */
function parseArgs([path = "", second, ...extra]: readonly string[]): { readonly path: string; readonly at: number | null } | null {
  if (path.trim() === "" || path.startsWith("-") || extra.length > 0) return null;
  if (second === undefined) return { path, at: null };
  const at = /^\d{1,13}$/.test(second) ? Number(second) : null;
  return isSecond(at) ? { path, at } : null;
}

/**
 * Prints the preview in one file to stdout. A refusal goes to stderr, and stdout then stays empty.
 * Returns the exit code that the usage text describes.
 *
 * @param clock Unix seconds. It is not read when `argv` gives a time.
 */
export function marketplaceSellPreviewCmd(argv: readonly string[], clock: () => number = () => Math.floor(Date.now() / 1000)): number {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    process.stdout.write(MARKETPLACE_SELL_PREVIEW_USAGE + "\n");
    return 0;
  }
  const args = parseArgs(argv);
  if (args === null) {
    process.stderr.write("marketplace-sell-preview takes one file and an optional time\n" + MARKETPLACE_SELL_PREVIEW_USAGE + "\n");
    return 2;
  }
  let report: string, state: QuoteLabel;
  try {
    const now = args.at ?? clock();
    need(isSecond(now), "The clock of this computer is not usable.");
    const preview = readPreview(new TextDecoder("utf-8", { fatal: true }).decode(readStableFile(args.path, MAX_PREVIEW_BYTES)));
    const label = labelOf(preview, now);
    [state] = label;
    report = describe(preview, label, now, args.at !== null);
  } catch (error) {
    // Any other error text can hold the path or a part of the file.
    process.stderr.write("Refused: " + (error instanceof Refused ? error.message
      : "The file must be readable UTF-8 text of at most " + MAX_PREVIEW_BYTES / 1024 + " KiB that nothing is writing.") + "\n");
    return 1;
  }
  process.stdout.write(report);
  return state === "observed" ? 0 : 1;
}
