#!/usr/bin/env node
/**
 * The CLI's own harness.
 *
 * Every command has unit tests for its parts and one golden file for the page, but nothing ran the
 * built binary end to end and asserted exit codes. A CLI is a contract in two halves - what it
 * prints and what it returns - and only the second is easy to leave untested.
 *
 * Offline: no RPC, no network, no keys. Fixtures are written to a temp directory in the same shapes
 * the real commands read.
 *
 * Usage: node scripts/cli-check.mjs
 */

import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { FileCommunityRepository, ModerationWorkspace } from "@bark/community";

const ROOT = process.cwd();
const CLI = join(ROOT, "packages/cli/dist/src/entry.js");
// Snapshot mode reuses every existing assertion plus additional cases, and
// pins the absolute fixture directory (project source IDs incorporate its path).
const snapshot = process.argv[2] === "--snapshot";
const DIR = snapshot ? process.argv[3] : resolve(mkdtempSync(join(tmpdir(), "bark-cli-check-")));
const snapshotPath = snapshot ? process.argv[4] : undefined;
if (snapshot) {
  if (!DIR || !snapshotPath) throw new Error("usage: --snapshot <fresh fixture directory> <output JSON>");
  mkdirSync(DIR);
}
const preload = snapshot ? [join(ROOT, "scripts/cli-snapshot.synthetic.mjs")] : [];
// This executable is an offline test harness using only dedicated synthetic
// fixtures. Its children are not Node test workers, so select the test
// profile explicitly rather than changing the ordinary process default.
const snapshotEnv = { ...process.env, BARK_FRONTIER_PROFILE: "test",
  ...(snapshot ? { SOLANA_RPC_URL: "", TZ: "UTC", USER: "synthetic" } : {}) };
const MINT = "8KWea9MNs6rzsTa1DczecKfEYtTBDx5S12H3jEbXpump";

const write = (name, content) => {
  const path = join(DIR, name);
  writeFileSync(path, content.endsWith(String.fromCharCode(10)) ? content : content + String.fromCharCode(10));
  return path;
};

const NL = String.fromCharCode(10);
const store = write("events.synthetic.jsonl", JSON.stringify({ synthetic: true, id: "sig:0", kind: "trade", source: "pumpfun", slot: 1, index: 0, blockTime: 1795000000, signature: "sig", mint: MINT, payload: { price: 0.000031, baseSize: "10", quoteSize: "20", quoteMint: "11111111111111111111111111111111", quoteDecimals: 6, trader: "7PHhAMyEFyxRuS2jt8WwYNQufX93QjFNmiNyj5NdciMW", side: "buy" } }));
const labels = write("labels.jsonl", JSON.stringify({ mint: MINT, verdict: "rug", verifier: "cli-check", labelledAt: "2026-11-19T15:00:00Z", notes: "fixture for the cli check", evidence: [] }));
const basis = write("basis.jsonl", [JSON.stringify({ at: "2026-11-19T15:00:00Z", metric: "basis", bps: 1, venuePrice: 75, chainPrice: 75 }), JSON.stringify({ at: "2026-11-19T15:00:06Z", metric: "basis", bps: 2, venuePrice: 75, chainPrice: 75 })].join(NL));
const lag = write("lag.jsonl", JSON.stringify({ at: "2026-11-19T15:00:00Z", metric: "lag", lagSeconds: 0, events: 1 }));
const rules = write("rules.json", JSON.stringify([{ id: "watch-mint", source: { kind: "token", mint: MINT } }]));
const risks = write("risks.json", JSON.stringify([{ id: "mint-authority", severity: "high", sentence: "the mint authority can still print tokens" }]));
const badRisks = write("bad-risks.json", JSON.stringify([{ id: "x", severity: "critical", sentence: "short" }]));
const launch = write("launch.json", JSON.stringify({ targetLamports: "85000000000", raisedLamports: "40000000000" }));
const holders = write("holders.json", JSON.stringify({ supply: "1000", holders: [{ owner: "A".repeat(32), amount: "420" }, { owner: "B".repeat(32), amount: "180" }] }));
const assets = write("assets.json", JSON.stringify([
  { symbol: "USDC", coingeckoId: "usd-coin", tokens: [{ blockchain: "Solana", contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }, { blockchain: "Base", contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }] },
  { symbol: "TWO", tokens: [{ blockchain: "Solana", contractAddress: "aaa" }, { blockchain: "Solana", contractAddress: "bbb" }] },
  { symbol: "BONK", tokens: [{ blockchain: "Solana", contractAddress: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" }] },
]));
const launchlabFixture = join(ROOT, "packages/venues/test/fixtures/raydium-launchlab-pool.json");
const quotesFixture = write("quotes.json", JSON.stringify({ quotes: [{ venue: "raydium-amm-v4", pool: "p1", price: 100 }, { venue: "orca-whirlpool", pool: "p2", price: 101 }] }));
const moonshotFixture = join(ROOT, "packages/venues/test/fixtures/moonshot-curve.json");
const believeFixture = join(ROOT, "packages/cli/test/fixtures/believe-record.json");
const liqIdentity = { synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "p",
  baseToken: { address: MINT }, quoteToken: { address: "synthetic-quote" } };
const liqHigh = write("liq-high.synthetic.json", JSON.stringify({ synthetic: true, pairs: [{ ...liqIdentity, liquidity: { usd: 100_000 } }] }));
const liqLow = write("liq-low.synthetic.json", JSON.stringify({ synthetic: true, pairs: [{ ...liqIdentity, liquidity: { usd: 10_000 } }] }));
const liqEmpty = write("liq-empty.synthetic.json", JSON.stringify({ synthetic: true, pairs: [] }));
const liqState = join(DIR, "liq-state.json");
const postsFixture = write("posts.jsonl", [
  JSON.stringify({ id: "1", author: "a", followers: 100, at: 100, text: "this will moon" }),
  JSON.stringify({ id: "2", author: "b", followers: 50, at: 200, text: "looks like a rug" }),
  JSON.stringify({ id: "3", author: "a", followers: 100, at: 300, text: "still bullish" }),
  "bad line",
].join(String.fromCharCode(10)) + String.fromCharCode(10));
const fillQuote = { synthetic: true, quoteMint: "synthetic-quote", quoteDecimals: 6 };
const fillsFixture = write("fills.synthetic.jsonl", [
  JSON.stringify({ ...fillQuote, id: "a1", wallet: "alice", mint: "MintA", side: "buy", baseSize: "10", quoteSize: "100", at: 1 }),
  JSON.stringify({ ...fillQuote, id: "a2", wallet: "alice", mint: "MintA", side: "sell", baseSize: "10", quoteSize: "150", at: 2 }),
  JSON.stringify({ ...fillQuote, id: "b1", wallet: "bob", mint: "MintA", side: "buy", baseSize: "10", quoteSize: "100", at: 1 }),
  JSON.stringify({ ...fillQuote, id: "b2", wallet: "bob", mint: "MintA", side: "sell", baseSize: "10", quoteSize: "90", at: 2 }),
].join(String.fromCharCode(10)) + String.fromCharCode(10));
const holdersFixture = write("holders-fixture.json", JSON.stringify({
  supply: { amount: "1000000", decimals: 6 },
  largest: [{ address: "A".repeat(32), amount: "420000" }, { address: "B".repeat(32), amount: "180000" }],
}));

// a real 166-byte bonding curve, imported from the decoder fixtures rather than invented here
const { TRADE_CAPTURE } = await import(pathToFileURL(join(ROOT, "packages/pumpfun/dist/test/fixtures.js")).href);
const curveFixture = write("curve-fixture.json", JSON.stringify({
  address: "DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB",
  data: Buffer.from(TRADE_CAPTURE.bondingCurveHex, "hex").toString("base64"),
}));
const freshCache = write("cache.json", JSON.stringify({ fetchedAt: new Date().toISOString(), assets: [
  { symbol: "USDC", coingeckoId: "usd-coin", tokens: [{ blockchain: "Solana", contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }] },
] }))
const dexIdentity = {
  chainId: "solana",
  baseToken: { address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  quoteToken: { address: "So11111111111111111111111111111111111111112" },
};
const dexFixture = write("dex-pairs.json", JSON.stringify({ pairs: [
  { ...dexIdentity, dexId: "orca", pairAddress: "p1", priceUsd: "0.000002056", liquidity: { usd: 392847 }, volume: { h24: 311355 } },
  { ...dexIdentity, dexId: "raydium", pairAddress: "p2", priceUsd: "0.000002719", liquidity: { usd: 63848 }, volume: { h24: 18477 } },
] }));;
const projectFixture = write("project-events.synthetic.json", JSON.stringify({
  synthetic: true,
  events: [{
    synthetic: true, id: "cli-project:0", signature: "cli-project", slot: 1, index: 0,
    blockTime: 1795000000, kind: "launch", source: "pumpfun", mint: "synthetic-mint",
    projectId: "synthetic-project", chain: "solana-localnet", programId: PUMP_PROGRAM_ID.toString(),
    commitment: "finalized", observedAt: "2026-11-19T15:00:00.000Z",
    payload: { type: "stage", stage: "curve-trading" },
  }],
}));
const projectData = join(DIR, "project-index");
const replayJournal = write("replay.synthetic.jsonl", JSON.parse(readFileSync(projectFixture, "utf8")).events.map(event => JSON.stringify(event)).join(NL));
const replayScratch = join(DIR, "replay-scratch");
const replayAbsent = join(DIR, "replay-live-unavailable");
mkdirSync(replayScratch);

// Use the same append-only codec as the synthetic moderation workspace.
const moderationJournal = join(DIR, "moderation.synthetic.jsonl");
const moderation = new ModerationWorkspace(new FileCommunityRepository(moderationJournal, () => "2026-12-04T12:00:00.000Z"), {
  synthetic: true, clock: () => 1796385600, ownerOf: () => "synthetic-owner", canReport: () => true,
  slaSeconds: { low: 3600, medium: 1800, high: 900 },
});
moderation.report({ credential: { id: "synthetic-credential", scopes: ["read"] },
  principalId: "synthetic-reporter", roles: [], chatProjects: [] }, {
  id: "synthetic-report", target: { kind: "post", id: "synthetic-post" }, reasonCode: "spam",
  policyArea: "community", severity: "medium", evidenceRefs: ["synthetic-evidence"],
});

const seedDir = join(DIR, "read-seed");
const seeded = spawnSync(process.execPath, [...preload, join(ROOT, "scripts/seed.mjs")], {
  cwd: ROOT, encoding: "utf8", env: { ...snapshotEnv, BARK_ENV: "simulation", BARK_DATA_DIR: seedDir },
  timeout: 60_000,
});
if (seeded.status !== 0) throw new Error("CLI harness synthetic seed failed");
const markerless = join(DIR, "markerless");
mkdirSync(markerless);
const markerlessData = JSON.parse(readFileSync(join(seedDir, "dataset.synthetic.json"), "utf8"));
delete markerlessData.synthetic;
writeFileSync(join(markerless, "dataset.synthetic.json"), JSON.stringify(markerlessData));
const seedProject = "SYNTHETIC-seed-13-project-curve-trading";
const seedMint = "SYNTHETIC-seed-13-token-curve-trading";
const seedDeveloper = "SYNTHETIC-seed-13-address-developer";
const seedBeneficiary = "SYNTHETIC-seed-13-beneficiary-launch";
const seedCase = "SYNTHETIC-seed-13-case-launch";

const operatorRepo = join(DIR, "operator.synthetic.repo");
mkdirSync(operatorRepo);
const cases = [
  { name: "doctor missing synthetic tree remains failed", args: ["doctor", "--json", "--synthetic"], cwd: operatorRepo, code: 1, jsonKeys: ["synthetic", "checks"] },
  { name: "status missing synthetic tree remains unknown", args: ["status", "--json", "--synthetic"], cwd: operatorRepo, code: 1, jsonKeys: ["synthetic", "gates", "frontier", "audit", "r3", "skips", "handoffs", "unavailable"] },
  { name: "help prints usage", args: ["--help"], code: 0, contains: "Usage:" },
  { name: "help includes the read-only project usage", args: ["--help"], code: 0, contains: "project-index --source fixtures|rpc" },
  { name: "help includes journal replay usage", args: ["--help"], code: 0, contains: "replay --from <slot> --to <slot>" },
  { name: "help includes synthetic checkpoint backup usage", args: ["--help"], code: 0, contains: "backup create --quiescent" },
  { name: "backup verify requires an expected checkpoint", args: ["backup", "verify", "--backup", join(DIR, "absent-backup")], code: 2, contains: "Required backup options are missing" },
  { name: "replay produces a report with an absent baseline", args: ["replay", "--from", "1", "--to", "1", "--target", "projection", "--dry-run", "--journal", replayJournal, "--live-dir", replayAbsent, "--source-id", "synthetic-source", "--scratch-parent", replayScratch, "--json"], code: 1, jsonKeys: ["version", "synthetic", "dryRun", "target", "from", "to", "sourceId", "scratchDir", "status", "journal", "pipelineProblems", "pipelineBackfill", "rebuiltCount", "liveCount", "partitions", "issues", "networkReads", "coverage", "liveModified"] },
  { name: "an unknown command with no target is a usage error", args: ["nonsense"], code: 2 },
  { name: "a malformed pair is refused", args: ["basis", "SOLUSDC"], code: 2, contains: "a pair looks like" },
  { name: "a lag file is not a basis series", args: ["basis", "--summary", lag], code: 2, contains: "not a basis series" },
  { name: "a basis file summarises", args: ["basis", "--summary", basis], code: 0, contains: "series report" },
  { name: "a basis file is not a lag series", args: ["lag", "--summary", basis], code: 2, contains: "not a lag series" },
  { name: "label status counts", args: ["label", "status", "--file", labels], code: 0, contains: "labelled" },
  { name: "a duplicate label is refused", args: ["label", "add", MINT, "--verdict", "survivor", "--notes", "a second opinion", "--file", labels], code: 1 },
  { name: "label export joins both halves", args: ["label", "export", "--store", store, "--labels", labels, "--out", join(DIR, "dataset.jsonl")], code: 0, contains: "rows" },
  { name: "a one-row dataset is not ready", args: ["label", "audit", "--dataset", join(DIR, "dataset.jsonl")], code: 1, contains: "not ready" },
  { name: "a non-discord webhook is refused as a usage error", args: ["alerts", "--rules", rules, "--store", store, "--channel", "discord", "--webhook", "https://example.com/x", "--json"], code: 2, contains: "not a Discord webhook URL" },
  { name: "alerts previews a discord payload with mentions suppressed", args: ["alerts", "--rules", rules, "--store", store, "--channel", "discord", "--webhook", "https://discord.com/api/webhooks/1/abc", "--json"], code: 0, contains: "allowed_mentions" },
  { name: "alerts previews a webhook payload with the rule and time", args: ["alerts", "--rules", rules, "--store", store, "--channel", "webhook", "--webhook", "https://example.com/hook", "--json"], code: 0, contains: "ruleId" },
  { name: "alerts previews a telegram payload without sending", args: ["alerts", "--rules", rules, "--store", store, "--channel", "telegram", "--chat", "123", "--json"], code: 0, contains: "\"chat_id\": \"123\"" },
  { name: "the dry run delivers nothing", args: ["alerts", "--rules", rules, "--store", store], code: 0, contains: "no delivery was attempted" },
  { name: "alerts from proposes rules", args: ["alerts", "from", MINT], code: 0, contains: "proposed rules for" },
  { name: "a page renders with configured facts", args: ["page", MINT, "--store", store, "--launch", launch, "--risks", risks, "--holders", holders], code: 0, contains: "supplied by file (not fetched)" },
  { name: "a malformed risks file refuses the page", args: ["page", MINT, "--store", store, "--risks", badRisks], code: 2 },
  { name: "believe renders a coin page with the product-label caveat", args: ["believe", believeFixture], code: 0, contains: "product labels" },
  { name: "believe --json has the record keys", args: ["believe", believeFixture, "--json"], code: 0, jsonKeys: ["mint", "ticker", "status", "verificationStatus", "coinHealth", "source", "vanityId", "version"] },
  { name: "a missing believe record is a usage error", args: ["believe", join(DIR, "no-record.json")], code: 2 },
  { name: "liqalert seeds a baseline without alerting", args: ["liqalert", MINT, "--state", liqState, "--fixture", liqHigh], code: 0, contains: "no alert" },
  { name: "liqalert alerts when the next reading collapses", args: ["liqalert", MINT, "--state", liqState, "--fixture", liqLow], code: 0, contains: "liquidity fell" },
  { name: "liqalert --json has liquidity and alert", args: ["liqalert", MINT, "--state", liqState, "--fixture", liqLow, "--json"], code: 0, jsonKeys: ["mint", "liquidityUsd", "alert"] },
  { name: "liqalert with no pair exits 1", args: ["liqalert", MINT, "--state", join(DIR, "liq-empty-state.json"), "--fixture", liqEmpty], code: 1 },
  { name: "leaderboard ranks wallets by realized PnL", args: ["leaderboard", fillsFixture, "--top", "2"], code: 0, contains: "alice" },
  { name: "leaderboard --json has count and rows", args: ["leaderboard", fillsFixture, "--json"], code: 0, jsonKeys: ["count", "rows"] },
  { name: "a missing fills file is a usage error", args: ["leaderboard", join(DIR, "no-fills.jsonl")], code: 2 },
  { name: "sentiment summarises an exported posts file", args: ["sentiment", postsFixture], code: 0, contains: "from 2 authors" },
  { name: "sentiment --json has summary and skip counts", args: ["sentiment", postsFixture, "--json"], code: 0, jsonKeys: ["summary", "skipped", "duplicates"] },
  { name: "a missing posts file is a usage error", args: ["sentiment", join(DIR, "no-posts.jsonl")], code: 2 },
  { name: "pnlcard renders an svg for the wallet", args: ["pnlcard", fillsFixture, "--wallet", "alice"], code: 0, contains: "<svg" },
  { name: "pnlcard writes to a file when asked", args: ["pnlcard", fillsFixture, "--wallet", "alice", "--out", join(DIR, "card.svg")], code: 0, contains: "wrote" },
  { name: "pnlcard without a wallet is a usage error", args: ["pnlcard", fillsFixture], code: 2 },
  { name: "believe renders a coin page with the product-label caveat", args: ["believe", believeFixture], code: 0, contains: "product labels" },
  { name: "believe --json has the record keys", args: ["believe", believeFixture, "--json"], code: 0, jsonKeys: ["mint", "ticker", "status", "verificationStatus", "coinHealth", "source", "vanityId", "version"] },
  { name: "a missing believe record is a usage error", args: ["believe", join(DIR, "no-record.json")], code: 2 },
  { name: "curve --json decodes a recorded account", args: ["curve", "DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB", "--account", curveFixture, "--json"], code: 0, jsonKeys: ["address", "layout", "complete", "virtualTokenReserves", "virtualQuoteReserves", "creator"] },
  { name: "moonshot --json reports sold share", args: ["moonshot", "11D2yp7vtZvoPHdkwy3jKT1yAJRw12Sokg2FAQLnreF", "--fixture", moonshotFixture, "--json"], code: 0, jsonKeys: ["curve", "mint", "decimals", "totalSupply", "soldBps", "soldPpm"] },
  { name: "launchlab --watch repeats a fixture without inventing signals", args: ["launchlab", "114cttHr3d3LTZJhMFxmta14tXRtAyhC4e3i6ZJz17E", "--fixture", launchlabFixture, "--watch", "1", "--iterations", "2"], code: 0, contains: "no new signal" },
  { name: "launchlab --json reports progress and state", args: ["launchlab", "114cttHr3d3LTZJhMFxmta14tXRtAyhC4e3i6ZJz17E", "--fixture", launchlabFixture, "--json"], code: 0, jsonKeys: ["pool", "progressPpm", "state", "eligible", "signal"] },
  { name: "holders --json works from a recorded fixture", args: ["holders", MINT, "--fixture", holdersFixture, "--json"], code: 0, jsonKeys: ["mint", "decimals", "covered", "topShares", "hhi", "gini"] },
  { name: "prices --json has quotes, summary and alert", args: ["prices", "SOL/USDC", "--fixture", quotesFixture, "--alert-bps", "50", "--json"], code: 0, jsonKeys: ["pair", "quotes", "low", "high", "spreadBps", "alert"] },
  { name: "prices --watch fires once and then stays quiet", args: ["prices", "SOL/USDC", "--fixture", quotesFixture, "--alert-bps", "50", "--watch", "1", "--iterations", "2"], code: 0, contains: "still above threshold" },
  { name: "demo writes the html artifact", args: ["demo", "--mint", MINT, "--out", join(DIR, "demo.html"), "--server", "http://127.0.0.1:8080", "--believe", believeFixture], code: 0, contains: "wrote" },
  { name: "a missing believe record is a demo usage error", args: ["demo", "--believe", join(DIR, "no-believe.json")], code: 2 },
  { name: "page writes the html artifact", args: ["page", MINT, "--store", store, "--html", join(DIR, "page.html")], code: 0, contains: "wrote" },
  { name: "basis --venues resolves a symbol from an asset fixture", args: ["basis", "BONK", "--venues", "--assets", assets, "--venues-file", dexFixture], code: 0, contains: "resolved BONK ->" },
  { name: "basis --venues reports the spread from a fixture", args: ["basis", "BONK", "--assets", assets, "--venues-file", dexFixture], code: 0, contains: "the spread is reported, not averaged" },
  { name: "resolve --json has the documented keys", args: ["resolve", "USDC", "--assets", assets, "--json"], code: 0, jsonKeys: ["symbol", "mode", "resolution", "capturedAt", "source"] },
  { name: "resolve serves a fresh cache and says so", args: ["resolve", "USDC", "--cache", freshCache], code: 0, contains: "assets    cache (" },
  { name: "resolve picks the policy chain", args: ["resolve", "USDC", "--assets", assets], code: 0, contains: "chain     solana" },
  { name: "resolve honours an exact chain", args: ["resolve", "USDC", "--chain", "base", "--assets", assets], code: 0, contains: "chain     base" },
  { name: "resolve exits 1 for an unknown symbol", args: ["resolve", "NOPE", "--assets", assets], code: 1, contains: "missing" },
  { name: "resolve exits 2 when one chain has two contracts", args: ["resolve", "TWO", "--assets", assets], code: 2, contains: "ambiguous" },
  { name: "a missing store is a usage error", args: ["page", MINT, "--store", join(DIR, "absent.jsonl")], code: 2, contains: "no such store" },
  // machine-readable outputs: a consumer parses these, so a renamed key is a breaking change
  { name: "page --json has the documented keys", args: ["page", MINT, "--store", store, "--json"], code: 0, jsonKeys: ["mint", "trades", "candles", "phase", "risks", "concentration", "missing", "chart"] },
  { name: "basis --summary --json has summary, gaps and malformed", args: ["basis", "--summary", basis, "--json"], code: 0, jsonKeys: ["summary", "gaps", "malformed"] },
  { name: "alerts --json has per-rule results", args: ["alerts", "--rules", rules, "--store", store, "--json"], code: 0, jsonKeys: ["events", "duplicates", "wouldDeliver", "failures", "perRule", "malformedStoreLines"] },
  { name: "project-index exposes its read-only coverage", args: ["project-index", "--source", "fixtures", "--from", "1", "--to", "1", "--data-dir", projectData, "--fixture", projectFixture, "--json"], code: 0, jsonKeys: ["synthetic", "sourceId", "checkpoints", "coverage", "unknownPrograms", "disabledPrograms", "records", "discovery", "lifecycleFinality"] },
  { name: "project-status reads persisted project evidence", args: ["project-status", "synthetic-project", "--data-dir", projectData, "--json"], code: 0, jsonKeys: ["synthetic", "projectId", "confirmed", "finalized", "coverage", "lifecycleFinality"] },
  { name: "project-status missing project is unknown", args: ["project-status", "missing-project", "--data-dir", projectData], code: 1, contains: "status unknown" },
  { name: "project-index RPC path fails closed", args: ["project-index", "--source", "rpc", "--from", "1", "--to", "1", "--data-dir", projectData], code: 1, contains: "no RPC read or checkpoint attempted" },
  { name: "help includes read tools", args: ["--help"], code: 0, contains: "seed inspect" },
  { name: "project list JSON", args: ["project", "list", "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "asOf", "coverage", "total", "rows"] },
  { name: "project show JSON", args: ["project", "show", seedProject, "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "asOf", "coverage", "project"] },
  { name: "discovery list JSON", args: ["discovery", "list", "--group", "near-graduation", "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "asOf", "coverage", "group", "basis", "total", "rows"] },
  { name: "token evidence JSON", args: ["evidence", "token", seedMint, "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "subject", "status", "bundles", "coverage"] },
  { name: "creator evidence JSON", args: ["evidence", "creator", seedDeveloper, "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "subject", "status", "bundles", "coverage"] },
  { name: "ledger status JSON", args: ["ledger", "status", seedProject, seedBeneficiary, "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "projectId", "beneficiary", "basis", "status", "facts", "coverage"] },
  { name: "support case JSON", args: ["support", "case", seedCase, "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "case", "coverage"] },
  { name: "harness selected offline scenario JSON", args: ["harness", "run", "--scenario", "missing-evidence", "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "label", "config", "scenarioCount", "passes", "checkedAssertions", "results", "notCovered"] },
  { name: "seed inspect JSON", args: ["seed", "inspect", "--data-dir", seedDir, "--json"], code: 0, jsonKeys: ["synthetic", "schemaVersion", "seed", "counts", "coverage"] },
  { name: "frontier todos JSON", args: ["frontier", "todos", "--json"], code: 0, jsonKeys: ["count", "rows"] },
  { name: "moderation audit integrity JSON", args: ["moderation", "verify", moderationJournal, "--json"], code: 0, jsonKeys: ["synthetic", "count", "head", "checkpoint"] },
  { name: "project table shows unknown", args: ["project", "list", "--data-dir", seedDir], code: 0, contains: "unknown" },
  { name: "read command disallows foreign flag", args: ["project", "list", "--data-dir", seedDir, "--rpc", "ignored"], code: 2, contains: "Invalid or unknown option" },
  { name: "discovery rejects invalid numeric limit", args: ["discovery", "list", "--group", "new", "--limit", "NaN", "--data-dir", seedDir], code: 2, contains: "--limit must be" },
  { name: "missing seed is unavailable", args: ["seed", "inspect", "--data-dir", join(DIR, "absent")], code: 3, contains: "unavailable" },
  { name: "missing synthetic marker refused", args: ["seed", "inspect", "--data-dir", markerless], code: 4, contains: "synthetic marker" },
];

// The legacy command-specific --help behavior (including usage errors) is
// deliberately not repaired here. Capture it, together with all fixture cases.
if (snapshot) {
  const names = JSON.parse(readFileSync(join(ROOT, "docs/commands.json"), "utf8")).commands.map(command => command.name);
  const isolated = new Set(["project-index", "project-status", "project", "discovery", "evidence",
    "ledger", "support", "harness", "seed", "frontier", "moderation", "replay", "backup", "doctor", "status"]);
  cases.push(...names.map(name => ({ name: name + " --help", args: [name, "--help"],
    code: isolated.has(name) ? 0 : 2 })));
  const rpc = ["--rpc", "https://rpc.synthetic.invalid"];
  cases.push(
    { name: "capture synthetic missing transaction", args: ["capture", "synthetic-signature", ...rpc], code: 1 },
    { name: "pool synthetic missing account", args: ["pool", MINT, ...rpc], code: 1 },
    { name: "origin synthetic empty history", args: ["origin", MINT, ...rpc, "--json"], code: 0 },
    { name: "quote synthetic unavailable", args: ["quote", MINT, "synthetic-output", "1"], code: 1 },
    { name: "risk synthetic missing record", args: ["risk", MINT], code: 1 },
    { name: "watch synthetic empty stream", args: ["watch", "--seconds", "0.001"], code: 0 },
    { name: "lag synthetic summary", args: ["lag", "--summary", lag], code: 0 },
  );
}
// --only=<case name with dashes> runs one case, for scripts/selftest.mjs. An unknown or repeated name
// exits 0 with a notice: a selftest mutation needs a failure from the case itself, not from a typo here.
const only = process.argv.slice(2).find(arg => arg.startsWith("--only="))?.slice("--only=".length);
if (only !== undefined) {
  const selected = cases.filter(testCase => testCase.name.replace(/[^A-Za-z0-9]+/g, "-") === only);
  if (selected.length !== 1) {
    console.log("cli check: --only matches " + selected.length + " cases, expected 1");
    process.exit(0);
  }
  cases.splice(0, cases.length, ...selected);
}
// tcw-script-gates: outside snapshot mode the cases run as up to four children at a time. Each case
// still runs the built binary in its own process, with the same arguments, working directory,
// environment, encoding, closed stdin, 60 s timeout and 1 MiB combined output limit as spawnSync. Cases that
// name the same file or directory (a fixture path, a directory and a path inside it, or the working
// directory) form one group and run one after another in their order above, so a case still sees
// what the cases before it wrote. Results are checked and printed in case order, as before.
// Snapshot mode keeps one case at a time.
// Outside snapshot mode the children also share a V8 compile cache in the fixture directory, so
// each case after the first reuses the compiled CLI modules (about 12% less CPU per run). It holds
// compiled code only; Node checks it against each source file and recompiles on any change.
const compileCacheDir = snapshot ? undefined : join(DIR, "node-compile-cache");
const caseEnv = snapshot ? snapshotEnv : { ...snapshotEnv, NODE_COMPILE_CACHE: compileCacheDir };
const command = testCase => [process.execPath, [...preload, CLI, ...testCase.args],
  { cwd: testCase.cwd ?? ROOT, env: caseEnv, encoding: "utf8", timeout: 60_000 }];
const MAX_OUTPUT_BYTES = 1024 * 1024;
function runCase(testCase) {
  const [file, args, options] = command(testCase);
  return new Promise(resolveCase => {
    const child = execFile(file, args, { ...options, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
      const overLimit = Buffer.byteLength(stdout ?? "", "utf8") + Buffer.byteLength(stderr ?? "", "utf8") > MAX_OUTPUT_BYTES;
      const status = (error || overLimit) ? (error && !overLimit && typeof error.code === "number" ? error.code : null) : 0;
      resolveCase({ status, stdout, stderr });
    });
    child.stdin?.end();
  });
}
function isPathArg(arg) {
  return isAbsolute(arg) || /^[A-Za-z]:[\\/]/.test(arg) || arg.startsWith("\\\\");
}
function caseGroups() {
  const paths = testCase => [...testCase.args.filter(isPathArg), ...(testCase.cwd ? [testCase.cwd] : [])];
  const overlaps = (a, b) => {
    const relAB = relative(a, b);
    const relBA = relative(b, a);
    return relAB === "" || (!relAB.startsWith("..") && !isAbsolute(relAB)) || (!relBA.startsWith("..") && !isAbsolute(relBA));
  };
  const groups = [];
  for (const [index, testCase] of cases.entries()) {
    const own = paths(testCase);
    const joined = groups.filter(group => own.some(path => group.paths.some(other => overlaps(path, other))));
    const group = { indexes: [...joined.flatMap(each => each.indexes), index].sort((a, b) => a - b), paths: [...joined.flatMap(each => each.paths), ...own] };
    groups.splice(0, groups.length, ...groups.filter(each => !joined.includes(each)), group);
  }
  return groups.sort((a, b) => b.indexes.length - a.indexes.length || a.indexes[0] - b.indexes[0]);
}
async function runAll() {
  if (snapshot) return cases.map(testCase => spawnSync(...command(testCase)));
  try {
    const results = new Array(cases.length);
    const queue = caseGroups();
    const lane = async () => {
      for (let group = queue.shift(); group; group = queue.shift()) {
        for (const index of group.indexes) results[index] = await runCase(cases[index]);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism() - 1)) }, lane));
    return results;
  } finally {
    if (compileCacheDir) rmSync(compileCacheDir, { recursive: true, force: true });
  }
}
const results = await runAll();
const snapshots = [];
const failures = [];
for (const [index, testCase] of cases.entries()) {
  const result = results[index];
  const output = (result.stdout ?? "") + (result.stderr ?? "");
  if (snapshot) {
    if (result.error || result.status === null) throw new Error("snapshot child did not exit: " + testCase.name);
    snapshots.push({ name: testCase.name, args: testCase.args, status: result.status, stdout: result.stdout, stderr: result.stderr });
  }
  const problems = [];
  if (result.status !== testCase.code) problems.push("exit " + result.status + ", expected " + testCase.code);
  if (testCase.contains !== undefined && !output.includes(testCase.contains)) problems.push("missing text: " + testCase.contains);
  if (testCase.jsonKeys !== undefined) {
    let parsed;
    try {
      parsed = JSON.parse(result.stdout ?? "");
    } catch {
      problems.push("stdout is not JSON");
    }
    if (parsed !== undefined) {
      const missing = testCase.jsonKeys.filter((key) => !(key in parsed));
      if (missing.length > 0) problems.push("missing keys: " + missing.join(", "));
    }
  }
  if (problems.length > 0) failures.push(testCase.name + " - " + problems.join("; ") + NL + output.trim().slice(0, 300));
  else console.log("  ok   " + testCase.name);
}

if (failures.length > 0) {
  console.log("");
  for (const failure of failures) console.log("  FAIL " + failure);
  console.log("");
  process.exit(1);
}
console.log("");
console.log("cli check ok: " + cases.length + " cases");
if (snapshot) {
  const digest = value => createHash("sha256").update(value).digest("hex");
  const normalize = value => value.replaceAll(DIR, "<fixture-dir>").replaceAll(ROOT, "<repo>");
  const stable = snapshots.map(({ name, args, status, stdout, stderr }) => ({
    name, args: args.map(normalize), status,
    stdoutSha256: digest(normalize(stdout)), stderrSha256: digest(normalize(stderr)),
  }));
  writeFileSync(snapshotPath, JSON.stringify({ synthetic: true, fixtureDirectory: DIR, cases: stable }, null, 2) + NL);
  writeFileSync(snapshotPath + ".raw", JSON.stringify({ synthetic: true, cases: snapshots }, null, 2) + NL);
}
