/**
 * A file-backed binding store, so a restart does not forget who owns which chat.
 *
 * Composition over inheritance: the in-memory store owns the rules, this class owns the file. Every mutation that
 * changes state stages a snapshot, writes it to a new randomly named temp file beside it, renames that over the
 * file, then publishes it in memory. A corrupt file refuses startup and is left untouched for the operator.
 */

import { requireOwnerDecision } from "@bark/frontier";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { TelegramBindingStore, type BindingReason, type IssueResult, type TelegramBindingOptions } from "./telegram-binding.js";
import { randomBytes } from "node:crypto";

export class FileTelegramBindingStore {
  private store: TelegramBindingStore;
  private readonly options: TelegramBindingOptions;
  private readonly path: string;

  constructor(path: string, options: TelegramBindingOptions = {}) {
    if (process.env.BARK_FRONTIER_PROFILE !== "test") requireOwnerDecision("Q02", "auth.fileTelegramBinding");
    this.path = path;
    this.options = { ...options };
    let text: string | null = null;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (text === null) {
      this.store = new TelegramBindingStore(options);
      return;
    }
    // CLAUDE-wallet-authority-008: a torn or foreign file is never read as "no bindings", because the
    // next write would replace every binding with nothing. Refuse to start and leave the file for the
    // operator to restore or move aside.
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    const row = parsed as { pending?: unknown; bound?: unknown } | null | undefined;
    if (typeof row !== "object" || row === null || Array.isArray(row) || !Array.isArray(row.pending) || !Array.isArray(row.bound)) {
      throw new Error("binding file is corrupt; refusing to start (restore it or move it aside): " + path);
    }
    this.store = TelegramBindingStore.fromJSON(row, options);
  }

  issue(chatId: string, wallet: string): IssueResult {
    const candidate = this.stage();
    const result = candidate.issue(chatId, wallet);
    if (result.challenge !== null) this.publish(candidate);
    return result;
  }

  confirm(chatId: string, signatureBase64: string): { ok: true; wallet: string } | { ok: false; reason: BindingReason } {
    const candidate = this.stage();
    const result = candidate.confirm(chatId, signatureBase64);
    if (result.ok) this.publish(candidate);
    return result;
  }

  walletFor(chatId: string): string | null {
    return this.store.walletFor(chatId);
  }

  unbind(chatId: string): boolean {
    const candidate = this.stage();
    const removed = candidate.unbind(chatId);
    if (removed) this.publish(candidate);
    return removed;
  }

  toJSON(): ReturnType<TelegramBindingStore["toJSON"]> {
    return this.store.toJSON();
  }

  private stage(): TelegramBindingStore {
    // A copy of the live store, whose entries were checked on load or issue. A JSON round trip here
    // re-ran the curve check on every binding and pending challenge on each write, and lost the
    // lapsed-challenge state, so a late confirm answered "no-challenge" instead of "expired".
    return TelegramBindingStore.fromJSON(this.store, this.options);
  }

  private publish(candidate: TelegramBindingStore): void {
    // CLAUDE-wallet-authority-008: a fresh random name in the same directory (so the rename stays
    // atomic) instead of the fixed "<path>.tmp", which another local user could pre-place as a
    // symlink for this write to follow.
    const tmp = this.path + "." + randomBytes(12).toString("hex") + ".tmp";
    writeFileSync(tmp, JSON.stringify(candidate.toJSON(), null, 2) + String.fromCharCode(10));
    renameSync(tmp, this.path);
    this.store = candidate;
  }
}
