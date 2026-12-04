import { SolanaRpc, quoteDenomination, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import { holderShareReport } from "../holders-data.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createEngine, countingChannel, proposeRules, renderDryRun, renderProposals, summarizeDryRun, telegramRequest, discordRequest, webhookRequest, isSolanaAddress, type AlertRule } from "@bark/alerts";
import { readAlertReplay } from "../alert-replay.js";
import { type Args, fail } from "./shared.js";

/** A dry-run preview may be shared or logged. Do not include destination details beyond the origin. */
function previewOrigin(destination: string): string {
  try {
    const url = new URL(destination);
    if (url.protocol !== "https:" || url.hostname.length === 0) throw new Error();
    return url.origin;
  } catch {
    // Do not leak unparsed URL text through an error diagnostic either.
    throw new Error("not a valid HTTPS webhook URL");
  }
}

async function runPropose(mint: string, holdersPath: string, labelsPath: string, outPath: string, json: boolean, rpcUrl: string): Promise<void> {
  let holders: Array<{ address: string; shareBps: number }> = [];
  let holderObservation: Record<string, unknown> | null = null;
  if (rpcUrl.length > 0) {
    const rpc = new SolanaRpc({ endpoint: rpcUrl, maxRetries: 2, requestsPerSecond: 4 });
    try {
      const { facts, totalSupply, listedSupply, observedSupply, ...coverage } = await holderShareReport(rpc, mint);
      holders = facts;
      holderObservation = { source: "rpc", ...coverage, totalSupply: totalSupply.toString(),
        listedSupply: listedSupply.toString(), observedSupply: observedSupply.toString() };
    } catch (error) {
      fail("could not read holders for " + mint + ": " + (error instanceof Error ? error.message : String(error)), 1);
    }
  } else if (holdersPath.length > 0) {
    if (!existsSync(holdersPath)) fail("alerts from: no holder file", 2);
    holders = JSON.parse(readFileSync(holdersPath, "utf8")) as Array<{ address: string; shareBps: number }>;
    holderObservation = { source: "supplied-file", identity: "supplied-owner", coverage: "unknown", observationContext: "unknown" };
  }
  const labels = labelsPath.length > 0 && existsSync(labelsPath)
    ? (JSON.parse(readFileSync(labelsPath, "utf8")) as Array<{ address: string; kind: string; source?: string }>).map((entry) => ({ address: entry.address, kind: entry.kind, source: entry.source ?? labelsPath }))
    : [];
  const set = proposeRules({ mint, holders, labels });
  if (json) {
    process.stdout.write(JSON.stringify({ proposals: set.proposals, skipped: set.skipped, holderObservation }, null, 2) + String.fromCharCode(10));
  } else {
    process.stdout.write(renderProposals(set, mint) + String.fromCharCode(10));
    if (holderObservation !== null) {
      process.stdout.write("holder observation " + holderObservation.source + "; identity: " + holderObservation.identity +
        "; coverage: " + holderObservation.coverage + "; context: " + holderObservation.observationContext + String.fromCharCode(10));
      if (holderObservation.source === "rpc") {
        process.stdout.write("  supply raw units " + holderObservation.totalSupply + "; listed " + holderObservation.listedSupply +
          "; observed " + holderObservation.observedSupply + " (precision " + holderObservation.decimals + ")" + String.fromCharCode(10));
        process.stdout.write("  largest rows " + holderObservation.largestRows + "; resolved accounts " + holderObservation.resolvedAccounts + String.fromCharCode(10));
      }
    }
  }
  if (outPath.length > 0) {
    writeFileSync(outPath, JSON.stringify(set.proposals.map((proposal) => proposal.rule), null, 1) + String.fromCharCode(10));
    (json ? process.stderr : process.stdout).write("wrote " + outPath + " (" + set.proposals.length + " rule(s))" + String.fromCharCode(10));
  }
}

async function runAlerts(rulesPath: string, storePath: string, json: boolean, preview: { kind: string; chat: string; webhook: string }): Promise<void> {
  if (!existsSync(rulesPath)) fail("alerts: no such rules file: " + rulesPath, 2);
  if (!existsSync(storePath)) fail("alerts: no such store: " + storePath, 2);
  let rules: AlertRule[];
  try {
    const parsed: unknown = JSON.parse(readFileSync(rulesPath, "utf8"));
    if (!Array.isArray(parsed)) fail("alerts: the rules file must be an array", 2);
    const ruleIds = new Set<string>();
    rules = parsed.map((entry: unknown, index) => {
      const prefix = "alerts: rule " + (index + 1) + ": ";
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) fail(prefix + "expected an object", 2);
      const { id, source, minQuote, quoteMint, quoteDecimals, firstTouchOnly, throttleSeconds } = entry as Record<string, unknown>;
      if (typeof id !== "string" || id.trim().length === 0) fail(prefix + "id must be a nonempty string", 2);
      if (ruleIds.has(id)) fail(prefix + "duplicate rule id", 2);
      ruleIds.add(id);
      if (typeof source !== "object" || source === null || Array.isArray(source)) fail(prefix + "source must be an object", 2);
      const { kind, mint, address } = source as Record<string, unknown>;
      if (kind !== "token" && kind !== "wallet") fail(prefix + "source.kind must be token or wallet (trending is not implemented)", 2);
      const target = kind === "token" ? mint : address;
      if (typeof target !== "string" || target.length < 32 || target.length > 44 || !isSolanaAddress(target)) {
        fail(prefix + "source." + (kind === "token" ? "mint" : "address") + " must be a valid Solana address", 2);
      }
      if (minQuote !== undefined && (typeof minQuote !== "string" || !/^(0|[1-9][0-9]*)$/.test(minQuote))) {
        fail(prefix + "minQuote must be a nonnegative decimal integer string", 2);
      }
      const denomination = quoteDenomination(quoteMint, quoteDecimals);
      if (minQuote !== undefined &&
        (typeof quoteMint !== "string" || quoteMint.length < 32 || quoteMint.length > 44 || !isSolanaAddress(quoteMint) ||
          denomination.mint === UNKNOWN_QUOTE_MINT || denomination.decimals === null)) {
        fail(prefix + "minQuote requires a valid quoteMint and known compatible quoteDecimals", 2);
      }
      if (firstTouchOnly !== undefined && typeof firstTouchOnly !== "boolean") fail(prefix + "firstTouchOnly must be a boolean", 2);
      if (throttleSeconds !== undefined && (typeof throttleSeconds !== "number" || !Number.isFinite(throttleSeconds) || throttleSeconds < 0)) {
        fail(prefix + "throttleSeconds must be a finite nonnegative number", 2);
      }
      return {
        id,
        source: kind === "token" ? { kind: "token", mint: target } : { kind: "wallet", address: target },
        ...(minQuote !== undefined ? { minQuote: BigInt(minQuote), quoteMint: denomination.mint, quoteDecimals: denomination.decimals! } : {}),
        ...(firstTouchOnly !== undefined ? { firstTouchOnly } : {}),
        ...(throttleSeconds !== undefined ? { throttleSeconds } : {}),
        channels: ["app" as const],
      };
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("alerts:")) throw error;
    fail("alerts: could not read rules: " + (error instanceof Error ? error.message : String(error)), 2);
  }

  const channel = countingChannel();
  const engine = createEngine({ rules, channels: [channel] });
  const outcomes = [];
  const replay = readAlertReplay(readFileSync(storePath, "utf8"));
  let malformed = replay.malformed;
  for (const { event, id } of replay.trades) {
    try {
      outcomes.push(await engine.handle(event, id));
    } catch {
      malformed += 1;
    }
  }
  const summary = summarizeDryRun(outcomes, rules.map((rule) => rule.id));
  summary.duplicates += replay.duplicates;
  const replayDiagnostics = {
    malformedStoreLines: malformed, skippedNonTradeLines: replay.skippedNonTrade,
    conflictingTrades: replay.conflictingTrades, orderUnknown: replay.orderUnknown,
    identityIncomplete: replay.identityIncomplete, historyIncomplete: malformed > 0 || replay.identityIncomplete > 0,
  };
  let previews: Array<{ kind: string; url: string; body: unknown }> = [];
  if (preview.kind.length > 0) {
    try {
    previews = channel.deliveries.map((delivery) => {
      if (preview.kind === "telegram") {
        const request = telegramRequest(preview.chat, delivery);
        return { kind: "telegram", url: "https://api.telegram.org/bot<token>/" + request.method, body: request.body };
      }
      if (preview.kind === "discord") {
        const request = discordRequest(preview.webhook, delivery);
        return { kind: "discord", url: previewOrigin(request.url), body: request.body };
      }
      const request = webhookRequest(preview.webhook, delivery);
      return { kind: "webhook", url: previewOrigin(request.url), body: request.body };
    });
    } catch (error) {
      fail("alerts: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  }
  if (json) {
    process.stdout.write(JSON.stringify({ ...summary, ...replayDiagnostics, previews }, null, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderDryRun(summary, rulesPath, storePath) + String.fromCharCode(10));
  for (const item of previews) process.stdout.write("preview " + item.kind + " " + item.url + String.fromCharCode(10) + JSON.stringify(item.body) + String.fromCharCode(10));
  if (replay.skippedNonTrade > 0) process.stdout.write("  skipped non-trade store lines " + replay.skippedNonTrade + " (not evaluated)" + String.fromCharCode(10));
  if (malformed > 0) process.stdout.write("  malformed store lines " + malformed + " (ignored, not evaluated)" + String.fromCharCode(10));
  if (replay.conflictingTrades > 0) process.stdout.write("  conflicting trade observations " + replay.conflictingTrades + " (retained first accepted occurrence)" + String.fromCharCode(10));
  if (replay.identityIncomplete > 0) process.stdout.write("  incomplete occurrence identities " + replay.identityIncomplete + " (legacy keys only)" + String.fromCharCode(10));
  if (replay.orderUnknown) process.stdout.write("  event-time order uses uncertain chain-order fallback" + String.fromCharCode(10));
}

async function commandAlerts(args: Args): Promise<void> {
    const valueOf = (flag: string): string => {
      const index = process.argv.indexOf(flag);
      return index >= 0 ? (process.argv[index + 1] ?? "") : "";
    };
    if (args.target === "from") {
      const mint = process.argv[process.argv.indexOf("from") + 1] ?? "";
      if (mint.length < 32) fail("alerts from needs a mint", 2);
      await runPropose(mint, valueOf("--holders"), valueOf("--labels"), valueOf("--out"), args.json, valueOf("--rpc"));
      return;
    }
    await runAlerts(valueOf("--rules"), valueOf("--store"), args.json, { kind: valueOf("--channel"), chat: valueOf("--chat"), webhook: valueOf("--webhook") });
    return;
  }

export { commandAlerts };
