/**
 * The confirmation step between a parsed command and an order.
 *
 * A chat proposes an order, receives a token and a summary, and must confirm with that token. One pending proposal
 * per chat, consumed on success, expiring quickly, and replaced by a new proposal. Nothing here signs or sends: it
 * is the gate a real sender would sit behind.
 */

import { randomBytes } from "node:crypto";

export interface ProposedOrder {
  chatId: string;
  wallet: string;
  mint: string;
  side: "buy" | "sell";
  /** Amount as the user typed it, kept as a string. */
  amount: string;
}

export interface ConfirmationOptions {
  ttlSeconds?: number;
  now?: () => number;
  token?: () => string;
}

export type ConfirmFailure = "no-proposal" | "expired" | "wrong-token";

interface Pending { order: ProposedOrder; token: string; expiresAt: number }

export class OrderConfirmationStore {
  private readonly pending = new Map<string, Pending>();
  private readonly now: () => number;
  private readonly token: () => string;
  private readonly ttlSeconds: number;

  constructor(options: ConfirmationOptions = {}) {
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.token = options.token ?? (() => randomBytes(8).toString("hex"));
    this.ttlSeconds = options.ttlSeconds ?? 120;
  }

  propose(order: ProposedOrder): { token: string; expiresAt: number; summary: string } | { error: string } {
    if (order.chatId.length === 0) return { error: "chatId must not be empty" };
    if (order.wallet.length === 0) return { error: "wallet must not be empty" };
    if (order.mint.length === 0) return { error: "mint must not be empty" };
    if (order.side !== "buy" && order.side !== "sell") return { error: "side must be buy or sell" };
    if (!/^[0-9]+(\.[0-9]{1,9})?$/.test(order.amount) || /^0+(\.0+)?$/.test(order.amount)) return { error: "amount must be a positive decimal with at most 9 places" };
    if (!Number.isInteger(this.ttlSeconds) || this.ttlSeconds <= 0) return { error: "ttl must be a positive integer" };
    const token = this.token();
    const expiresAt = this.now() + this.ttlSeconds;
    this.pending.set(order.chatId, { order, token, expiresAt });
    return { token, expiresAt, summary: order.side + " " + order.amount + " of " + order.mint + " for wallet " + order.wallet };
  }

  confirm(chatId: string, token: string): { ok: true; order: ProposedOrder } | { ok: false; reason: ConfirmFailure } {
    const pending = this.pending.get(chatId);
    if (pending === undefined) return { ok: false, reason: "no-proposal" };
    if (this.now() > pending.expiresAt) {
      this.pending.delete(chatId);
      return { ok: false, reason: "expired" };
    }
    if (token !== pending.token) return { ok: false, reason: "wrong-token" };
    this.pending.delete(chatId);
    return { ok: true, order: pending.order };
  }

  cancel(chatId: string): boolean {
    return this.pending.delete(chatId);
  }
}
