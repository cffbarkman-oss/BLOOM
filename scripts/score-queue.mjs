#!/usr/bin/env node
/**
 * Write the unscored-mint queue from the matrix evidence, so a retry needs no ad-hoc parsing.
 *
 * Usage: node scripts/score-queue.mjs [--evidence docs/evidence/matrix-172.json] [--out /tmp/unscored-mints.json]
 */

import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const evidencePath = valueOf("--evidence", "docs/evidence/matrix-172.json");
const outPath = valueOf("--out", "/tmp/unscored-mints.json");

const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
const unscored = Array.isArray(evidence.unscored) ? evidence.unscored : [];
const mints = unscored.map((row) => row.mint).filter((mint) => typeof mint === "string" && mint.length > 0);
const unique = [...new Set(mints)];
writeFileSync(outPath, JSON.stringify(unique, null, 2) + String.fromCharCode(10));
process.stdout.write("queue: " + unique.length + " unscored mints from " + evidence.scored + "/" + evidence.decidable + " decidable, written to " + outPath + String.fromCharCode(10));
if (unique.length !== unscored.length) process.stdout.write("note: " + (unscored.length - unique.length) + " duplicate mint(s) collapsed" + String.fromCharCode(10));
