/**
 * The flow a Telegram command actually takes: rate limit, parse, binding, confirm.
 *
 * It returns replies and proposals, never sends them: the transport is absent on purpose. Buy and sell require a
 * bound wallet and produce a confirmation token; positions, alerts, price and watch answer with what is wired, which
 * today is nothing beyond the binding itself - the flow says so rather than pretending.
 */

import { parseTelegramCommand } from "@bark/alerts";
import { OrderConfirmationStore, type ConfirmFailure, type ProposedOrder } from "./confirmation.js";
import { ChatRateLimiter } from "./rate-limit.js";

export interface BindingLookup {
  /** The wallet this user may trade from in this chat, read at proposal and again at confirmation. */
  walletFor(chatId: string, userId: string): string | null;
}

export interface TelegramFlowDeps {
  bindings: BindingLookup;
  confirmations: OrderConfirmationStore;
  limiter: ChatRateLimiter;
  now: () => number;
}

export type FlowResult =
  | { type: "rate-limited"; retryAfterSeconds: number }
  | { type: "error"; message: string }
  | { type: "reply"; text: string }
  | { type: "proposed"; token: string; summary: string; expiresAt: number };

const HELP = "commands: /buy <amount> <mint>, /sell <amount> <mint>, /positions, /alerts, /price <mint>, /watch <wallet>, /unwatch <wallet>, /help";

export class TelegramOrderFlow {
  private readonly deps: TelegramFlowDeps;

  constructor(deps: TelegramFlowDeps) {
    this.deps = deps;
  }

  handle(chatId: string, userId: string, text: string): FlowResult {
    const decision = this.deps.limiter.allow(chatId, this.deps.now());
    if (!decision.ok) return { type: "rate-limited", retryAfterSeconds: decision.retryAfterSeconds };
    const parsed = parseTelegramCommand(text);
    if ("error" in parsed) return { type: "error", message: parsed.error };
    if (parsed.name === "start" || parsed.name === "help") return { type: "reply", text: HELP };
    if (typeof userId !== "string" || userId.length === 0) return { type: "error", message: "the sender is not identified" };
    const wallet = this.deps.bindings.walletFor(chatId, userId);
    if (wallet === null) return { type: "error", message: "this chat has no wallet binding; bind a wallet before trading" };
    switch (parsed.name) {
      case "buy":
      case "sell": {
        const order: ProposedOrder = { chatId, userId, wallet, mint: parsed.args[1] as string, side: parsed.name, amount: parsed.args[0] as string };
        const proposed = this.deps.confirmations.propose(order);
        if ("error" in proposed) return { type: "error", message: proposed.error };
        return { type: "proposed", token: proposed.token, summary: proposed.summary, expiresAt: proposed.expiresAt };
      }
      case "positions":
        return { type: "reply", text: "positions for " + wallet + ": no fills store is wired to this flow" };
      case "alerts":
        return { type: "reply", text: "alerts for " + wallet + ": no rule engine is wired to this flow" };
      case "price":
        return { type: "reply", text: "price for " + (parsed.args[0] as string) + ": no venue snapshot is wired to this flow" };
      case "watch":
      case "unwatch":
        return { type: "reply", text: parsed.name + " " + (parsed.args[0] as string) + " for " + wallet + ": no watchlist is wired to this flow" };
      default:
        return { type: "error", message: "unhandled command" };
    }
  }

  /** Confirms only for the proposing user, against the binding as it is now. */
  confirm(chatId: string, userId: string, token: string): { ok: true; order: ProposedOrder } | { ok: false; reason: ConfirmFailure } {
    return this.deps.confirmations.confirm(chatId, userId, token, this.deps.bindings.walletFor(chatId, userId));
  }
}
