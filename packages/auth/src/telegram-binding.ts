/**
 * Keeping the chat-to-wallet bindings that a signed nonce establishes.
 *
 * One pending challenge per chat, single use: confirming consumes it, issuing again replaces it, and unbinding
 * removes the binding without touching the pending challenge. The store verifies with wallet-proof and never signs.
 */

import { randomBytes } from "node:crypto";
import { createBindingChallenge, isWalletAddress, verifyBindingProof, type BindingChallenge, type BindingFailure } from "./wallet-proof.js";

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

export class TelegramBindingStore {
  private readonly pending = new Map<string, BindingChallenge>();
  private readonly bound = new Map<string, string>();
  private readonly now: () => number;
  private readonly nonce: () => string;
  private readonly ttlSeconds: number;

  constructor(options: TelegramBindingOptions = {}) {
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.nonce = options.nonce ?? (() => randomBytes(18).toString("base64url"));
    this.ttlSeconds = options.ttlSeconds ?? 300;
  }

  issue(chatId: string, wallet: string): IssueResult {
    if (chatId.length === 0) return { challenge: null, error: "chatId must not be empty" };
    if (!isWalletAddress(wallet)) return { challenge: null, error: "not a Solana wallet address" };
    try {
      const challenge = createBindingChallenge(wallet, { nonce: this.nonce(), now: this.now(), ttlSeconds: this.ttlSeconds });
      this.pending.set(chatId, challenge);
      return { challenge };
    } catch (error) {
      return { challenge: null, error: error instanceof Error ? error.message : String(error) };
    }
  }

  confirm(chatId: string, signatureBase64: string): { ok: true; wallet: string } | { ok: false; reason: BindingReason } {
    const challenge = this.pending.get(chatId);
    if (challenge === undefined) return { ok: false, reason: "no-challenge" };
    const verdict = verifyBindingProof(challenge, signatureBase64, this.now());
    if (!verdict.ok) return verdict;
    this.pending.delete(chatId);
    this.bound.set(chatId, challenge.wallet);
    return { ok: true, wallet: challenge.wallet };
  }

  walletFor(chatId: string): string | null {
    return this.bound.get(chatId) ?? null;
  }

  unbind(chatId: string): boolean {
    return this.bound.delete(chatId);
  }

  /** The whole store as plain data, so an operator can persist it without a schema. */
  toJSON(): { pending: Array<{ chatId: string; challenge: BindingChallenge }>; bound: Array<{ chatId: string; wallet: string }> } {
    return {
      pending: [...this.pending.entries()].map(([chatId, challenge]) => ({ chatId, challenge })),
      bound: [...this.bound.entries()].map(([chatId, wallet]) => ({ chatId, wallet })),
    };
  }

  /** Restores from untrusted stored data, skipping entries that do not validate. */
  static fromJSON(value: unknown, options: TelegramBindingOptions = {}): TelegramBindingStore {
    const store = new TelegramBindingStore(options);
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
        const fields = challenge as { wallet?: unknown; nonce?: unknown; issuedAt?: unknown; expiresAt?: unknown };
        if (typeof fields.wallet !== "string" || !isWalletAddress(fields.wallet)) continue;
        if (typeof fields.nonce !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(fields.nonce)) continue;
        if (!Number.isInteger(fields.issuedAt) || !Number.isInteger(fields.expiresAt)) continue;
        if ((fields.expiresAt as number) <= (fields.issuedAt as number)) continue;
        store.pending.set(pending.chatId, { wallet: fields.wallet, nonce: fields.nonce, issuedAt: fields.issuedAt as number, expiresAt: fields.expiresAt as number });
      }
    }
    return store;
  }
}
