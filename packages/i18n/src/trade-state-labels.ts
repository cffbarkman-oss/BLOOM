/** The word that a trade row shows for its state, in English or Swedish.
 *
 *   tradeStateLabel("partial", "sv"); // "Delvis"
 *
 * - It names only the state that it is given. The caller must pass the state of that exact trade.
 * - "unknown" means that nobody can say. "unavailable" means that the source gave nothing. Neither one ever reads
 *   as a finished trade, and "partial" never reads as filled.
 * - Any other key throws, "filled" and "Unknown" included. There is no fallback label. A new state needs its own
 *   row in the table first. The error does not repeat the key.
 *
 * "Buy" and "Sell" name the side of a trade. Neither says that the trade is possible now or that it ever happened.
 * The Swedish wording is a machine draft. */
import { supportedLocale } from "./format.js";
import { currentLocale, type Locale } from "./locale.js";

/** Each state has one row with both languages, so none can lack a translation. The table is not in `locales/`:
 * that gate wants a literal `translate` call from another package for each message. */
const LABELS = {
  buy: { en: "Buy", sv: "Köp" },
  sell: { en: "Sell", sv: "Sälj" },
  partial: { en: "Partial", sv: "Delvis" },
  unknown: { en: "Unknown", sv: "Okänt" },
  unavailable: { en: "Unavailable", sv: "Inte tillgängligt" },
} as const satisfies Readonly<Record<string, Readonly<Record<Locale, string>>>>;

export type TradeStateKey = keyof typeof LABELS;

/** Without a locale it uses the one of the current request. A key that is not a string throws TypeError. A string
 * outside the table throws RangeError. So does a locale other than "en" or "sv". */
export function tradeStateLabel(state: TradeStateKey, locale: Locale = currentLocale()): string {
  if (typeof state !== "string") throw new TypeError("trade state must be a string");
  // An own key only: "toString" and "__proto__" are not states.
  if (!Object.hasOwn(LABELS, state)) throw new RangeError("unknown trade state key");
  return LABELS[state][supportedLocale(locale)];
}
