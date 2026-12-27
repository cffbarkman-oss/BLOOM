import { translate, type Locale } from "@bark/i18n";

/**
 * An alert on confident negative sentiment.
 *
 * A sentiment score with two posts is noise. This rule fires only when the score is negative past a threshold,
 * the author-diversity confidence is high enough, and there are enough posts to mean anything. The thresholds
 * are stated options, not hidden constants.
 */

export interface SentimentSummaryLike {
  score: number;
  posts: number;
  authors: number;
  confidence: number;
  bullish: number;
  bearish: number;
}

export interface SentimentAlertOptions {
  /** Minimum negativity, 0..1. Default 0.5. */
  minScoreDrop?: number;
  /** Minimum author-diversity confidence, 0..1. Default 0.5. */
  minConfidence?: number;
  /** Minimum posts before an alert, a nonnegative integer. Default 5. */
  minPosts?: number;
  /** Trusted display preference; does not affect sentiment evaluation. */
  locale?: Locale;
}

export interface SentimentAlert {
  kind: "sentiment";
  mint: string;
  score: number;
  confidence: number;
  posts: number;
  authors: number;
  message: string;
}

// NaN compares false with everything, so an unchecked NaN would pass every gate in sentimentAlert below.
function requireFraction(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(name + " must be a finite number within 0..1");
}

function requireCount(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(name + " must be a nonnegative integer");
}

export function sentimentAlert(
  mint: string,
  summary: SentimentSummaryLike,
  options: SentimentAlertOptions = {},
): SentimentAlert | null {
  const minScoreDrop = options.minScoreDrop ?? 0.5;
  const minConfidence = options.minConfidence ?? 0.5;
  const minPosts = options.minPosts ?? 5;
  requireFraction("minScoreDrop", minScoreDrop);
  requireFraction("minConfidence", minConfidence);
  requireCount("minPosts", minPosts);
  if (!Number.isFinite(summary.score) || summary.score < -1 || summary.score > 1) throw new Error("sentiment score must be within -1..1");
  if (!Number.isFinite(summary.confidence) || summary.confidence < 0 || summary.confidence > 1) throw new Error("confidence must be within 0..1");
  requireCount("posts", summary.posts);
  if (summary.score > -minScoreDrop) return null;
  if (summary.confidence < minConfidence) return null;
  if (summary.posts < minPosts) return null;
  const locale = options.locale ?? "en";
  const localizedFixed = (value: number): string => locale === "en" ? value.toFixed(2) :
    new Intl.NumberFormat(locale, { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  return {
    kind: "sentiment",
    mint,
    score: summary.score,
    confidence: summary.confidence,
    posts: summary.posts,
    authors: summary.authors,
    message: translate("alert.sentiment.summary", {
      mint, score: localizedFixed(summary.score), confidence: localizedFixed(summary.confidence),
      posts: String(summary.posts), authors: String(summary.authors),
    }, locale),
  };
}
