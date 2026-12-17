/**
 * A file-backed binding store, so a restart does not forget who owns which chat.
 * Composition over inheritance: the in-memory store owns the rules, this class owns the file. Every mutation that
 * changes state writes a snapshot to a new owner-only (0600) temp file beside it, syncs it, renames it over the
 * file, syncs the directory, then publishes it in memory. A corrupt file refuses startup and is left untouched.
 */

import { requireOwnerDecision } from "@bark/frontier";
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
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
    // symlink for this write to follow. It is created exclusively ("wx": a file or symlink already
    // at that name fails the write, and is neither followed nor removed) and owner-only (0600; a
    // umask can only narrow it). The bytes are synced before the rename and the directory entry
    // after it, so a crash leaves the old file or the new one, never a torn file that refuses
    // startup. Memory changes only once all of that succeeded. On any failure the temp file is
    // removed and memory keeps the old state; if only the directory sync failed, the new file is
    // already in place and the next successful write replaces it from memory.
    const text = JSON.stringify(candidate.toJSON(), null, 2) + String.fromCharCode(10);
    const tmp = this.path + "." + randomBytes(12).toString("hex") + ".tmp";
    const fd = openSync(tmp, "wx", 0o600);
    let renamed = false;
    try {
      try {
        writeFileSync(fd, text);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.path);
      renamed = true;
      const directory = openSync(dirname(this.path), "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    } catch (error) {
      if (!renamed) {
        try {
          unlinkSync(tmp);
        } catch {
          // Report the write failure, not the cleanup: a leftover temp file is 0600 and never read.
        }
      }
      throw error;
    }
    this.store = candidate;
  }
}
