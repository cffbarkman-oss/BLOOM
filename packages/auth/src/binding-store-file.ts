/**
 * A file-backed binding store, so a restart does not forget who owns which chat.
 *
 * Composition over inheritance: the in-memory store owns the rules, this class owns the file. Every mutation that
 * changes state stages a snapshot, persists it by rename, then publishes it in memory. A
 * corrupt file is treated as empty and is overwritten on the next write, rather than crashing the bot on boot.
 */

import { requireOwnerDecision } from "@bark/frontier";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { TelegramBindingStore, type IssueResult, type TelegramBindingOptions } from "./telegram-binding.js";
import type { BindingReason } from "./telegram-binding.js";

export class FileTelegramBindingStore {
  private store: TelegramBindingStore;
  private readonly options: TelegramBindingOptions;
  private readonly path: string;

  constructor(path: string, options: TelegramBindingOptions = {}) {
    if (process.env.BARK_FRONTIER_PROFILE !== "test") requireOwnerDecision("Q02", "auth.fileTelegramBinding");
    this.path = path;
    this.options = { ...options };
    let loaded: TelegramBindingStore;
    try {
      loaded = TelegramBindingStore.fromJSON(JSON.parse(readFileSync(path, "utf8")), options);
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      loaded = new TelegramBindingStore(options);
    }
    this.store = loaded;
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
    return TelegramBindingStore.fromJSON(this.store.toJSON(), this.options);
  }

  private publish(candidate: TelegramBindingStore): void {
    const tmp = this.path + ".tmp";
    writeFileSync(tmp, JSON.stringify(candidate.toJSON(), null, 2) + String.fromCharCode(10));
    renameSync(tmp, this.path);
    this.store = candidate;
  }
}
