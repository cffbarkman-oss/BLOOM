/**
 * The confirmation step between a parsed command and an order.
 *
 * A user in a chat proposes an order, receives a token and a summary, and must confirm with that token. One pending
 * proposal per user per chat (a group member cannot confirm another member's order), consumed on success, expiring
 * quickly, and replaced by a new proposal. Confirmation re-checks the wallet binding: an unbound or rebound wallet
 * cancels the proposal. Nothing here signs or sends: it is the gate a real sender would sit behind.
 */

import { randomBytes } from "node:crypto";

export interface ProposedOrder {
  chatId: string;
  /** The user who proposed the order; only the same user in the same chat can confirm it. */
  userId: string;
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

export type ConfirmFailure = "no-proposal" | "expired" | "wrong-token" | "binding-changed";

interface Pending { order: ProposedOrder; token: string; expiresAt: number }

// Length-prefixed, so no pair of ids can produce another pair's key.
const proposer = (chatId: string, userId: string): string => chatId.length + ":" + chatId + ":" + userId;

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
    if (typeof order.userId !== "string" || order.userId.length === 0) return { error: "userId must not be empty" };
    if (order.wallet.length === 0) return { error: "wallet must not be empty" };
    if (order.mint.length === 0) return { error: "mint must not be empty" };
    if (order.side !== "buy" && order.side !== "sell") return { error: "side must be buy or sell" };
    if (!/^[0-9]+(\.[0-9]{1,9})?$/.test(order.amount) || /^0+(\.0+)?$/.test(order.amount)) return { error: "amount must be a positive decimal with at most 9 places" };
    if (!Number.isInteger(this.ttlSeconds) || this.ttlSeconds <= 0) return { error: "ttl must be a positive integer" };
    const token = this.token();
    const expiresAt = this.now() + this.ttlSeconds;
    // A copy, so a caller's later change to its object cannot change what is confirmed.
    const { chatId, userId, wallet, mint, side, amount } = order;
    this.pending.set(proposer(chatId, userId), { order: { chatId, userId, wallet, mint, side, amount }, token, expiresAt });
    return { token, expiresAt, summary: order.side + " " + order.amount + " of " + order.mint + " for wallet " + order.wallet };
  }

  /**
   * `currentWallet` is the binding read now, at confirmation, not the one read at proposal. A missing or different
   * binding cancels the proposal instead of confirming an order for a wallet the chat no longer controls.
   */
  confirm(chatId: string, userId: string, token: string, currentWallet: string | null):
    { ok: true; order: ProposedOrder } | { ok: false; reason: ConfirmFailure } {
    const key = proposer(chatId, userId);
    const pending = this.pending.get(key);
    if (pending === undefined) return { ok: false, reason: "no-proposal" };
    if (this.now() > pending.expiresAt) {
      this.pending.delete(key);
      return { ok: false, reason: "expired" };
    }
    if (token !== pending.token) return { ok: false, reason: "wrong-token" };
    this.pending.delete(key);
    if (currentWallet !== pending.order.wallet) return { ok: false, reason: "binding-changed" };
    return { ok: true, order: { ...pending.order } };
  }

  cancel(chatId: string, userId: string): boolean {
    return this.pending.delete(proposer(chatId, userId));
  }
}
