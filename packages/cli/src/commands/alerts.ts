import { SolanaRpc } from "@bark/solana";
import { holderShares } from "../holders-data.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createEngine, countingChannel, proposeRules, renderDryRun, renderProposals, summarizeDryRun, telegramRequest, discordRequest, webhookRequest, isSolanaAddress, type AlertEvent, type AlertRule } from "@bark/alerts";
import { compareEvents, type EventOrderKey } from "@bark/stream";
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
  if (rpcUrl.length > 0) {
    const rpc = new SolanaRpc({ endpoint: rpcUrl, maxRetries: 2, requestsPerSecond: 4 });
    try {
      holders = await holderShares(rpc, mint);
    } catch (error) {
      fail("could not read holders for " + mint + ": " + (error instanceof Error ? error.message : String(error)), 1);
    }
  } else if (holdersPath.length > 0 && existsSync(holdersPath))
    holders = JSON.parse(readFileSync(holdersPath, "utf8")) as Array<{ address: string; shareBps: number }>;
  const labels = labelsPath.length > 0 && existsSync(labelsPath)
    ? (JSON.parse(readFileSync(labelsPath, "utf8")) as Array<{ address: string; kind: string; source?: string }>).map((entry) => ({ address: entry.address, kind: entry.kind, source: entry.source ?? labelsPath }))
    : [];
  const set = proposeRules({ mint, holders, labels });
  if (json) {
    process.stdout.write(JSON.stringify({ proposals: set.proposals, skipped: set.skipped }, null, 2) + String.fromCharCode(10));
  } else {
    process.stdout.write(renderProposals(set, mint) + String.fromCharCode(10));
  }
  if (outPath.length > 0) {
    writeFileSync(outPath, JSON.stringify(set.proposals.map((proposal) => proposal.rule), null, 1) + String.fromCharCode(10));
    process.stdout.write("wrote " + outPath + " (" + set.proposals.length + " rule(s))" + String.fromCharCode(10));
  }
}

async function runAlerts(rulesPath: string, storePath: string, json: boolean, preview: { kind: string; chat: string; webhook: string }): Promise<void> {
  if (!existsSync(rulesPath)) fail("alerts: no such rules file: " + rulesPath, 2);
  if (!existsSync(storePath)) fail("alerts: no such store: " + storePath, 2);
  let rules: AlertRule[];
  try {
    const parsed: unknown = JSON.parse(readFileSync(rulesPath, "utf8"));
    if (!Array.isArray(parsed)) fail("alerts: the rules file must be an array", 2);
    rules = parsed.map((entry: unknown, index) => {
      const prefix = "alerts: rule " + (index + 1) + ": ";
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) fail(prefix + "expected an object", 2);
      const { id, source, minQuote, firstTouchOnly, throttleSeconds } = entry as Record<string, unknown>;
      if (typeof id !== "string" || id.trim().length === 0) fail(prefix + "id must be a nonempty string", 2);
      if (typeof source !== "object" || source === null || Array.isArray(source)) fail(prefix + "source must be an object", 2);
      const { kind, mint, address } = source as Record<string, unknown>;
      if (kind !== "token" && kind !== "wallet") fail(prefix + "source.kind must be token or wallet (trending is not implemented)", 2);
      const target = kind === "token" ? mint : address;
      if (typeof target !== "string" || target.length < 32 || target.length > 44 || !isSolanaAddress(target)) {
        fail(prefix + "source." + (kind === "token" ? "mint" : "address") + " must be a valid Solana address", 2);
      }
      if (minQuote !== undefined && (typeof minQuote !== "string" || !/^[0-9]+$/.test(minQuote))) {
        fail(prefix + "minQuote must be a nonnegative decimal integer string", 2);
      }
      if (firstTouchOnly !== undefined && typeof firstTouchOnly !== "boolean") fail(prefix + "firstTouchOnly must be a boolean", 2);
      if (throttleSeconds !== undefined && (typeof throttleSeconds !== "number" || !Number.isFinite(throttleSeconds) || throttleSeconds < 0)) {
        fail(prefix + "throttleSeconds must be a finite nonnegative number", 2);
      }
      return {
        id,
        source: kind === "token" ? { kind: "token", mint: target } : { kind: "wallet", address: target },
        ...(minQuote !== undefined ? { minQuote: BigInt(minQuote) } : {}),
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
  const trades: Array<{ event: AlertEvent; order: EventOrderKey }> = [];
  let malformed = 0;
  let skippedNonTrade = 0;
  for (const line of readFileSync(storePath, "utf8").split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const record = JSON.parse(trimmed) as Partial<Omit<EventOrderKey, "id" | "kind">> & {
        id?: unknown; kind?: unknown; mint?: unknown; blockTime?: unknown; payload?: { quoteSize?: unknown; trader?: unknown } | null;
      };
      switch (record.kind) {
        case "trade": break;
        case "launch":
        case "graduation":
        case "liquidity":
        case "settlement":
        case "fee-claim":
          skippedNonTrade += 1;
          continue;
        default:
          malformed += 1;
          continue;
      }
      const { mint, blockTime: at, payload } = record;
      const quote = payload?.quoteSize;
      const wallet = payload?.trader;
      // Validate before entering the engine, which consumes dedupe and first-touch state.
      // The timestamp must also be representable as a Date for the delivery message.
      if (typeof mint !== "string" || mint.trim().length === 0 ||
          typeof quote !== "string" || !/^[0-9]+$/.test(quote) ||
          typeof at !== "number" || at <= 0 || !Number.isFinite(new Date(at * 1000).getTime()) ||
          (wallet !== undefined && (typeof wallet !== "string" || wallet.trim().length === 0))) {
        malformed += 1;
        continue;
      }
      const quoteSize = BigInt(quote);
      const eventKey = typeof record.id === "string" ? record.id : String(at) + ":" + mint;
      const { slot, signature, transactionIndex, index, source } = record;
      trades.push({
        event: { mint, quoteSize, at, ...(wallet !== undefined ? { wallet } : {}) },
        order: {
          id: eventKey, kind: "trade", source, transactionIndex, index,
          // The shared comparator checks the optional ordinals and source itself. Normalize
          // missing or invalid slot/signature metadata to its deterministic fallback order.
          slot: typeof slot === "number" && Number.isSafeInteger(slot) && slot >= 0 ? slot : Infinity,
          signature: typeof signature === "string" && signature.length > 0 ? signature : undefined,
        },
      });
    } catch {
      malformed += 1;
    }
  }

  // Historical calibration uses event time, not append order. Match the shared replay order
  // within a timestamp; keep distinct raw event keys deterministic even if canonical IDs tie.
  trades.sort((a, b) => a.event.at - b.event.at || compareEvents(a.order, b.order)
    || (a.order.id < b.order.id ? -1 : a.order.id > b.order.id ? 1 : 0));
  for (const { event, order } of trades) {
    try {
      outcomes.push(await engine.handle(event, order.id));
    } catch {
      malformed += 1;
    }
  }

  const summary = summarizeDryRun(outcomes, rules.map((rule) => rule.id));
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
    process.stdout.write(JSON.stringify({ ...summary, malformedStoreLines: malformed, skippedNonTradeLines: skippedNonTrade, previews }, null, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderDryRun(summary, rulesPath, storePath) + String.fromCharCode(10));
  for (const item of previews) process.stdout.write("preview " + item.kind + " " + item.url + String.fromCharCode(10) + JSON.stringify(item.body) + String.fromCharCode(10));
  if (skippedNonTrade > 0) process.stdout.write("  skipped non-trade store lines " + skippedNonTrade + " (not evaluated)" + String.fromCharCode(10));
  if (malformed > 0) process.stdout.write("  malformed store lines " + malformed + " (ignored, not evaluated)" + String.fromCharCode(10));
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
