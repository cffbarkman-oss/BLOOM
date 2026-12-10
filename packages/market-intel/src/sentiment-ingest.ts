/**
 * Parse an exported set of social posts into the scorer's input.
 *
 * This is an adapter, not a scraper: it reads a JSONL file the operator already has the right to use - their
 * own archive export, a licensed API dump, or a manually collected set - and refuses malformed lines instead of
 * guessing. No network call, no login, no rate limit to bypass.
 */

import type { SentimentPost } from "./sentiment.js";

export interface PostIngestResult {
  posts: SentimentPost[];
  /** Lines that were not valid posts, counted rather than silently dropped. */
  skipped: number;
  /** Records whose id had already appeared; the first one wins. */
  duplicates: number;
}

function validPost(value: unknown): SentimentPost | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || row.id.length === 0) return null;
  if (typeof row.author !== "string" || row.author.length === 0) return null;
  if (typeof row.text !== "string") return null;
  if (typeof row.followers !== "number" || !Number.isFinite(row.followers) || row.followers < 0) return null;
  if (typeof row.at !== "number" || !Number.isInteger(row.at) || row.at < 0) return null;
  return { id: row.id, author: row.author, followers: row.followers, at: row.at, text: row.text };
}

export function parseSentimentPosts(jsonl: string): PostIngestResult {
  const byId = new Map<string, SentimentPost>();
  let skipped = 0;
  let duplicates = 0;
  for (const line of jsonl.split(String.fromCharCode(10))) {
    if (line.trim().length === 0) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(line); } catch { skipped += 1; continue; }
    const post = validPost(parsed);
    if (post === null) { skipped += 1; continue; }
    if (byId.has(post.id)) { duplicates += 1; continue; }
    byId.set(post.id, post);
  }
  return { posts: [...byId.values()], skipped, duplicates };
}
