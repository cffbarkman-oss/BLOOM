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
  /** Minimum negativity, as a positive number. Default 0.5. */
  minScoreDrop?: number;
  /** Minimum author-diversity confidence, 0..1. Default 0.5. */
  minConfidence?: number;
  /** Minimum posts before an alert is allowed. Default 5. */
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

export function sentimentAlert(
  mint: string,
  summary: SentimentSummaryLike,
  options: SentimentAlertOptions = {},
): SentimentAlert | null {
  const minScoreDrop = options.minScoreDrop ?? 0.5;
  const minConfidence = options.minConfidence ?? 0.5;
  const minPosts = options.minPosts ?? 5;
  if (!Number.isFinite(summary.score) || summary.score < -1 || summary.score > 1) throw new Error("sentiment score must be within -1..1");
  if (!Number.isFinite(summary.confidence) || summary.confidence < 0 || summary.confidence > 1) throw new Error("confidence must be within 0..1");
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
