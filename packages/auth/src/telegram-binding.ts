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
}
