#!/usr/bin/env node
/**
 * Compare a filled audit sheet against its key.
 *
 * Refuses to run on an incomplete sheet, reports raw agreement, Cohen's kappa on the decidable pairs, and every
 * disagreement. A rate without the disagreements is a number nobody can check.
 *
 * Usage: node scripts/audit-agree.mjs [--sheet docs/audit/labels-audit-sheet.jsonl] [--key docs/audit/labels-audit-key.jsonl]
 */

import { readFileSync } from "node:fs";
import { auditAgreement } from "../packages/eval/dist/src/audit.js";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const sheetPath = valueOf("--sheet", "docs/audit/labels-audit-sheet.jsonl");
const keyPath = valueOf("--key", "docs/audit/labels-audit-key.jsonl");

const parse = (path) => readFileSync(path, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const sheet = parse(sheetPath);
const key = parse(keyPath);
if (sheet.length === 0) {
  process.stderr.write("the sheet is unfilled: set humanVerdict on each row first" + String.fromCharCode(10));
  process.exit(2);
}
let result;
try {
  result = auditAgreement(sheet.map((row) => ({ mint: row?.mint, verdict: row?.humanVerdict })), key);
} catch (error) {
  process.stderr.write("cannot compute audit agreement: " + error.message + String.fromCharCode(10));
  process.exit(2);
}
process.stdout.write("audited " + result.total + " rows, agreed on " + result.agree + " (" + (result.rate * 100).toFixed(1) + "%)" + String.fromCharCode(10));
process.stdout.write("kappa (decidable pairs): " + (result.kappa === null ? "n/a" : result.kappa.toFixed(2)) + String.fromCharCode(10));
for (const disagreement of result.disagreements) process.stdout.write("  " + disagreement.mint.slice(0, 8) + "... rule " + disagreement.rule + ", human " + disagreement.human + String.fromCharCode(10));
