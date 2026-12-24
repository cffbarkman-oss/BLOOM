#!/usr/bin/env node
/**
 * The build plan's [done] items must cite a path that exists.
 *
 * A plan that marks work done is making a claim; a claim with no path is a memory. This reads
 * docs/research/bark-map.md, finds every item marked [done], and fails when one cites nothing or
 * cites something the repository does not contain.
 *
 * An item includes the lines wrapped under it. A marker this check cannot place, or a path it cannot
 * read, is a failure too: skipping one would report the plan clean without looking.
 *
 * Usage: node scripts/plan-check.mjs
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const LIST_ITEM = /^\s*(?:\d+[.)]|[-*+])\s/;

/** [done], and what people type instead of it: [Done], [ done ], [**done**], [done 4 Dec], [done with no end. */
const MARKER = /\[[^\w[\]]*done\b[^[\]]*\]?/gi;

/** Markdown punctuation ends a word, so a path in a link, a code span or bold text is still found. */
const WORD = /[^\s()[\]<>"'`,;|*]+/g;

const NAMES_A_CHECKED_FOLDER = /(?:packages|scripts|docs)\//;

/**
 * A word this check can read: a path from the repository root, with an optional ./ or ../ of a link
 * before it and an optional :line, #heading and end of sentence after it. No name may be only dots,
 * so docs/../x is not one. Web addresses and globs are not either.
 */
const CITATION =
  /^(?:\.{0,2}\/)*((?:packages|scripts|docs)(?:\/\.*[\w-]+(?:\.+[\w-]+)*)+\/?)(?::\d+(?:-\d+)?)?(?:#[\w-]+)?[.:!?]*$/;

/** Every list item with its wrapped lines, and every other line on its own. */
function blocksOf(mapText) {
  const blocks = [];
  let item;
  let afterBlank = false;
  for (const [index, line] of mapText.split(/\r\n?|\n/).entries()) {
    if (line.trim() === "") {
      afterBlank = true;
      continue;
    }
    const listed = LIST_ITEM.test(line);
    // Markdown lets an unindented line continue an item, but only directly under it.
    if (!listed && item !== undefined && (/^\s/.test(line) || (!afterBlank && !/^#{1,6}\s/.test(line)))) {
      item.text += "\n" + line;
    } else {
      const block = { line: index + 1, listed, text: line };
      blocks.push(block);
      item = listed ? block : undefined;
    }
    afterBlank = false;
  }
  return blocks;
}

/**
 * The number of done items in the plan, and one sentence for each thing wrong with them.
 * Paths are looked up under rootDir. Nothing is printed and nothing else is read.
 */
export function checkPlan(mapText, rootDir) {
  if (typeof mapText !== "string" || typeof rootDir !== "string" || rootDir === "") {
    throw new TypeError("checkPlan needs the plan text and the repository folder");
  }
  const problems = [];
  let done = 0;
  const blocks = blocksOf(mapText);
  if (blocks.length === 0) problems.push("the plan is empty");
  for (const { line, listed, text } of blocks) {
    const markers = text.match(MARKER) ?? [];
    if (markers.length === 0) continue;
    const at = " (line " + line + ")";
    const start = text.split("\n")[0].trim().slice(0, 90);
    if (markers.some((marker) => marker !== "[done]")) problems.push("a done marker must read exactly [done]: " + start + at);
    if (!listed) {
      problems.push("a done marker is not on a list item: " + start + at);
      continue;
    }
    done += 1;
    const cited = (text.match(WORD) ?? []).filter((word) => NAMES_A_CHECKED_FOLDER.test(word));
    if (cited.length === 0) {
      problems.push("a done item cites no path: " + start + at);
      continue;
    }
    const unreadable = cited.filter((word) => !CITATION.test(word));
    if (unreadable.length > 0) problems.push("a done item cites a path this check cannot read: " + unreadable.join(", ") + at);
    const missing = cited.flatMap((word) => CITATION.exec(word)?.[1] ?? []).filter((path) => !existsSync(join(rootDir, path)));
    if (missing.length > 0) problems.push("a done item cites a path that does not exist: " + missing.join(", ") + at);
  }
  return { done, problems };
}

// Both sides are resolved, because a run through a symlink would otherwise check nothing and exit 0.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const ROOT = process.cwd();
  const map = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");
  const { done, problems } = checkPlan(map, ROOT);
  if (problems.length > 0) {
    console.log("plan check failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  console.log("plan check ok: " + done + " done item(s), all citing existing paths");
}
