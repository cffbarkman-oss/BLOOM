/**
 * A baseline sentiment scorer for KOL posts, with the ingestion kept out.
 *
 * The BUILD list asks for X/KOL sentiment ingestion. Reading X requires an API key or scraping, the first
 * needs an account and the second violates the platform terms - neither belongs in this repository. What can
 * be built and tested offline is the scoring: a lexicon, a negation check, author deduplication and a
 * confidence that comes from how many independent authors said it, not from how loud one account was.
 *
 * This is a baseline, not a model. A lexicon is wrong in ways a model is wrong differently, and the doc says
 * so rather than implying the number is validated.
 */

export interface SentimentPost {
  id: string;
  author: string;
  followers: number;
  /** Unix seconds. */
  at: number;
  text: string;
}

const POSITIVE: Record<string, number> = {
  moon: 0.8, pump: 0.5, launch: 0.4, based: 0.6, bullish: 0.7, buy: 0.4, gem: 0.6, sending: 0.5,
};

const NEGATIVE: Record<string, number> = {
  rug: 0.9, scam: 0.9, dump: 0.7, jeet: 0.6, exit: 0.5, sell: 0.4, bearish: 0.7, honeypot: 1.0,
};

/** Closed list, spelled without apostrophes. A term is flipped by one of these in the two words before it. */
const NEGATIONS: readonly string[] = [
  "not", "no", "never", "isnt", "aint", "dont", "doesnt", "didnt", "wont", "cant", "arent", "wasnt", "werent",
  "shouldnt", "wouldnt",
];

/** Being unable to do one of these is the honeypot warning itself, so "cant" before one flips nothing. */
const WAYS_OUT: readonly string[] = ["sell", "exit"];

/**
 * The ending of a contracted negation, with a straight or a curly apostrophe.
 * Only this ending is joined before the split: "isn't" must read as one word,
 * while "rug's" must still split and match "rug".
 */
const CONTRACTED_NOT = /n['\u2019]t(?![a-z])/g;

export interface PostScore {
  score: number;
  hits: string[];
  negated: boolean;
}

export function scorePost(text: string): PostScore {
  const words = text.toLowerCase().replace(CONTRACTED_NOT, "nt").split(/[^a-z]+/).filter((word) => word.length > 0);
  let score = 0;
  const hits: string[] = [];
  let negated = false;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] as string;
    const flipped = [1, 2].some((back) => {
      const negation = words[index - back] ?? "";
      if (!NEGATIONS.includes(negation)) return false;
      return negation !== "cant" || !words.slice(index - back + 1, index + 1).some((next) => WAYS_OUT.includes(next));
    });
    // Own properties only: an inherited name such as "constructor" is not a lexicon word.
    if (Object.hasOwn(POSITIVE, word)) {
      const value = POSITIVE[word] as number;
      score += flipped ? -value : value;
      hits.push((flipped ? "not-" : "") + word);
      negated ||= flipped;
    } else if (Object.hasOwn(NEGATIVE, word)) {
      const value = NEGATIVE[word] as number;
      score += flipped ? value : -value;
      hits.push((flipped ? "not-" : "") + word);
      negated ||= flipped;
    }
  }
  return { score: Math.max(-1, Math.min(1, score / 2)), hits, negated };
}

export interface SentimentSummary {
  score: number;
  posts: number;
  authors: number;
  /** 0..1 from independent authors, capped at five. */
  confidence: number;
  bullish: number;
  bearish: number;
}

export interface AggregateOptions {
  minFollowers?: number;
  /** Keep only posts at or after this unix second. */
  since?: number;
}

export function aggregateSentiment(posts: SentimentPost[], options: AggregateOptions = {}): SentimentSummary {
  const minFollowers = options.minFollowers ?? 0;
  const since = options.since ?? 0;
  const kept = posts.filter((post) => post.followers >= minFollowers && post.at >= since);
  const byAuthor = new Map<string, SentimentPost>();
  for (const post of kept) {
    const current = byAuthor.get(post.author);
    if (current === undefined || post.at > current.at) byAuthor.set(post.author, post);
  }
  const latest = [...byAuthor.values()];
  if (latest.length === 0) return { score: 0, posts: 0, authors: 0, confidence: 0, bullish: 0, bearish: 0 };
  const scores = latest.map((post) => scorePost(post.text).score);
  const score = scores.reduce((sum, value) => sum + value, 0) / scores.length;
  return {
    score,
    posts: latest.length,
    authors: latest.length,
    confidence: Math.min(1, latest.length / 5),
    bullish: scores.filter((value) => value > 0).length,
    bearish: scores.filter((value) => value < 0).length,
  };
}
