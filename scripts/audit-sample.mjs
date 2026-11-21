#!/usr/bin/env node
/**
 * Produce a blind 30-record audit sheet and its separate answer key.
 *
 * The sheet has the measurements and the capture time, never the rule verdict. A human writes a verdict and
 * a note per row; the key is for the agreement script afterwards. Seed is fixed so the sample is reproducible
 * and can be described in the doc.
 *
 * Usage: node scripts/audit-sample.mjs [--file labels.jsonl] [--size 30] [--seed 20261121] [--out docs/audit]
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { sampleForAudit } from "../packages/eval/dist/src/audit.js";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const size = Number(valueOf("--size", "30"));
const seed = Number(valueOf("--seed", "20261121"));
const outDir = valueOf("--out", "docs/audit");

const records = readFileSync(file, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const sample = sampleForAudit(records, size, seed);
mkdirSync(outDir, { recursive: true });
const sheetPath = outDir + "/labels-audit-sheet.jsonl";
const keyPath = outDir + "/labels-audit-key.jsonl";
writeFileSync(sheetPath, sample.sheet.map((row) => JSON.stringify({ mint: row.mint, capturedAt: row.capturedAt, liquidityUsd: row.liquidityUsd, volume24hUsd: row.volume24hUsd, evidence: row.evidence, humanVerdict: "", note: "" })).join(String.fromCharCode(10)) + String.fromCharCode(10));
writeFileSync(keyPath, sample.key.map((row) => JSON.stringify(row)).join(String.fromCharCode(10)) + String.fromCharCode(10));
process.stdout.write("wrote " + sample.sheet.length + " rows to " + sheetPath + " and the key to " + keyPath + String.fromCharCode(10));
process.stdout.write("fill humanVerdict with rug, survivor or unclear and a note; do not open the key first" + String.fromCharCode(10));
