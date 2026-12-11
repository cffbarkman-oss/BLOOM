/**
 * Keeping the chat-to-wallet bindings that a signed nonce establishes.
 *
 * One pending challenge per chat, single use: confirming consumes it, issuing again replaces it, and unbinding
 * removes the binding without touching the pending challenge. The store verifies with wallet-proof and never signs.
 */

import { requireOwnerDecision } from "@bark/frontier";
import { randomUUID, randomBytes } from "node:crypto";
import { createBindingChallenge, validBindingWindow, isWalletAddress, verifyBindingProof, type BindingChallenge, type BindingFailure } from "./wallet-proof.js";

export interface TelegramBindingOptions {
  ttlSeconds?: number;
  now?: () => number;
  nonce?: () => string;
}

export type BindingReason = BindingFailure | "no-challenge";

export interface IssueResult {
  challenge: BindingChallenge | null;
  error?: string;
}

function requireBindingProfile(): void {
  if (process.env.BARK_FRONTIER_PROFILE !== "test") requireOwnerDecision("Q02", "auth.telegramBinding");
}

export class TelegramBindingStore {
  private readonly pending = new Map<string, BindingChallenge>();
  private readonly expired = new Map<string, number>();
  private readonly bound = new Map<string, string>();
  private readonly now: () => number;
  private readonly nonce: () => string;
  private readonly ttlSeconds: number;

  constructor(options: TelegramBindingOptions = {}) {
    requireBindingProfile();
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.nonce = options.nonce ?? (() => randomBytes(18).toString("base64url"));
    this.ttlSeconds = options.ttlSeconds ?? 300;
  }

  issue(chatId: string, wallet: string): IssueResult {
    requireBindingProfile();
    if (chatId.length === 0) return { challenge: null, error: "chatId must not be empty" };
    if (!isWalletAddress(wallet)) return { challenge: null, error: "not a Solana wallet address" };
    try {
      const challenge = createBindingChallenge(wallet, { nonce: this.nonce(), now: this.now(), ttlSeconds: this.ttlSeconds });
      this.prune(this.now());
      const scoped = { ...challenge, chatId, issuanceId: randomUUID() };
      this.pending.set(chatId, scoped);
      this.expired.delete(chatId);
      return { challenge: { ...scoped } };
    } catch (error) {
      return { challenge: null, error: error instanceof Error ? error.message : String(error) };
    }
  }

  confirm(chatId: string, signatureBase64: string): { ok: true; wallet: string } | { ok: false; reason: BindingReason } {
    requireBindingProfile();
    const now = this.now();
    this.prune(now);
    const challenge = this.pending.get(chatId);
    if (challenge === undefined) return { ok: false, reason: this.expired.has(chatId) ? "expired" : "no-challenge" };
    const verdict = verifyBindingProof(challenge, signatureBase64, now);
    if (!verdict.ok) return verdict;
    this.pending.delete(chatId);
    this.bound.set(chatId, challenge.wallet);
    return { ok: true, wallet: challenge.wallet };
  }

  walletFor(chatId: string): string | null {
    requireBindingProfile();
    return this.bound.get(chatId) ?? null;
  }

  unbind(chatId: string): boolean {
    requireBindingProfile();
    return this.bound.delete(chatId);
  }

  private prune(now: number): void {
    if (!Number.isSafeInteger(now)) return;
    for (const [chat, challenge] of this.pending) {
      if (now >= challenge.expiresAt) {
        this.pending.delete(chat);
        if (now - challenge.expiresAt < 60) this.expired.set(chat, challenge.expiresAt);
      }
    }
    for (const [chat, expiry] of this.expired) if (now - expiry >= 60) this.expired.delete(chat);
  }

  /** The whole store as plain data, so an operator can persist it without a schema. */
  toJSON(): { pending: Array<{ chatId: string; challenge: BindingChallenge }>; bound: Array<{ chatId: string; wallet: string }> } {
    requireBindingProfile();
    this.prune(this.now());
    return {
      pending: [...this.pending.entries()].map(([chatId, challenge]) => ({ chatId, challenge: { ...challenge } })),
      bound: [...this.bound.entries()].map(([chatId, wallet]) => ({ chatId, wallet })),
    };
  }

  /**
   * Restores from untrusted stored data, skipping entries that do not validate. A live store is
   * copied as it is: each of its entries was checked when it arrived (on issue, confirm or restore).
   */
  static fromJSON(value: unknown, options: TelegramBindingOptions = {}): TelegramBindingStore {
    const store = new TelegramBindingStore(options);
    // Review of CLAUDE-wallet-authority-006/007: re-checking a live store ran the curve check on every
    // stored entry, on every write of the file-backed store. Parsed JSON is never an instance.
    if (value instanceof TelegramBindingStore) {
      for (const [chat, challenge] of value.pending) store.pending.set(chat, { ...challenge });
      for (const [chat, expiry] of value.expired) store.expired.set(chat, expiry);
      for (const [chat, wallet] of value.bound) store.bound.set(chat, wallet);
      store.prune(store.now());
      return store;
    }
    if (typeof value !== "object" || value === null) return store;
    const row = value as { pending?: unknown; bound?: unknown };
    if (Array.isArray(row.bound)) {
      for (const entry of row.bound) {
        if (typeof entry !== "object" || entry === null) continue;
        const binding = entry as { chatId?: unknown; wallet?: unknown };
        if (typeof binding.chatId !== "string" || binding.chatId.length === 0) continue;
        if (typeof binding.wallet !== "string" || !isWalletAddress(binding.wallet)) continue;
        store.bound.set(binding.chatId, binding.wallet);
      }
    }
    if (Array.isArray(row.pending)) {
      for (const entry of row.pending) {
        if (typeof entry !== "object" || entry === null) continue;
        const pending = entry as { chatId?: unknown; challenge?: unknown };
        if (typeof pending.chatId !== "string" || pending.chatId.length === 0) continue;
        const challenge = pending.challenge;
        if (typeof challenge !== "object" || challenge === null) continue;
        const fields = challenge as { wallet?: unknown; nonce?: unknown; issuedAt?: unknown; expiresAt?: unknown; chatId?: unknown; issuanceId?: unknown };
        if (typeof fields.wallet !== "string" || !isWalletAddress(fields.wallet)) continue;
        if (typeof fields.nonce !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(fields.nonce)) continue;
        if (typeof fields.issuedAt !== "number" || typeof fields.expiresAt !== "number"
          || !validBindingWindow(fields.issuedAt, fields.expiresAt) || fields.chatId !== pending.chatId
          || typeof fields.issuanceId !== "string" || !/^[a-f0-9-]{36}$/.test(fields.issuanceId)) continue;
        store.pending.set(pending.chatId, { wallet: fields.wallet, nonce: fields.nonce, chatId: pending.chatId,
          issuanceId: fields.issuanceId, issuedAt: fields.issuedAt, expiresAt: fields.expiresAt });
      }
    }
    store.prune(store.now());
    return store;
  }
}
