/**
 * A file-backed binding store, so a restart does not forget who owns which chat.
 *
 * Composition over inheritance: the in-memory store owns the rules, this class owns the file. Every mutation that
 * changes state writes atomically (temp file then rename) and only after the in-memory operation succeeded. A
 * corrupt file is treated as empty and is overwritten on the next write, rather than crashing the bot on boot.
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { TelegramBindingStore, type IssueResult, type TelegramBindingOptions } from "./telegram-binding.js";
import type { BindingReason } from "./telegram-binding.js";

export class FileTelegramBindingStore {
  private readonly store: TelegramBindingStore;
  private readonly path: string;

  constructor(path: string, options: TelegramBindingOptions = {}) {
    this.path = path;
    let loaded: TelegramBindingStore;
    try {
      loaded = TelegramBindingStore.fromJSON(JSON.parse(readFileSync(path, "utf8")), options);
    } catch {
      loaded = new TelegramBindingStore(options);
    }
    this.store = loaded;
  }

  issue(chatId: string, wallet: string): IssueResult {
    const result = this.store.issue(chatId, wallet);
    if (result.challenge !== null) this.persist();
    return result;
  }

  confirm(chatId: string, signatureBase64: string): { ok: true; wallet: string } | { ok: false; reason: BindingReason } {
    const result = this.store.confirm(chatId, signatureBase64);
    if (result.ok) this.persist();
    return result;
  }

  walletFor(chatId: string): string | null {
    return this.store.walletFor(chatId);
  }

  unbind(chatId: string): boolean {
    const removed = this.store.unbind(chatId);
    if (removed) this.persist();
    return removed;
  }

  toJSON(): ReturnType<TelegramBindingStore["toJSON"]> {
    return this.store.toJSON();
  }

  private persist(): void {
    const tmp = this.path + ".tmp";
    writeFileSync(tmp, JSON.stringify(this.store.toJSON(), null, 2) + String.fromCharCode(10));
    renameSync(tmp, this.path);
  }
}
