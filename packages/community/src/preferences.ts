import { FileRepository, InMemoryRepository } from "@bark/project";
import type { Repository } from "@bark/project";
import { requireRead } from "./moderation.js";
import type { CommunityIdentity } from "./types.js";

export type PreferenceKind = "mute" | "block";
interface PreferenceRecord {
  readonly id: string;
  readonly ownerId: string;
  readonly targetId: string;
  readonly kind: PreferenceKind;
  readonly enabled: boolean;
}

function validPreferenceId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256;
}

function preferenceId(ownerId: string, targetId: string, kind: PreferenceKind): string {
  return JSON.stringify([ownerId, targetId, kind]);
}

function assertPreferenceRecord(value: unknown): asserts value is PreferenceRecord {
  const keys = ["id", "ownerId", "targetId", "kind", "enabled"];
  if (typeof value === "object" && value !== null &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))) {
    const { id, ownerId, targetId, kind, enabled } = value as Record<string, unknown>;
    if (validPreferenceId(ownerId) && validPreferenceId(targetId) && ownerId !== targetId &&
        (kind === "mute" || kind === "block") && typeof enabled === "boolean" &&
        id === preferenceId(ownerId, targetId, kind)) return;
  }
  // Private records are never echoed in errors.
  throw new Error("Invalid private preference record");
}

export interface PrivatePreferences {
  readonly muted: readonly string[];
  readonly blocked: readonly string[];
}

/** Private host-only store, never shared with the community journal. Owner is
 * selected from trusted identity, not an arbitrary viewer-id parameter. */
export class PreferenceStore {
  private constructor(private readonly repo: Repository<PreferenceRecord>) {}

  static memory(clock: () => string): PreferenceStore {
    return new PreferenceStore(new InMemoryRepository<PreferenceRecord>(clock));
  }
  static file(path: string, clock: () => string): PreferenceStore {
    const repo = new FileRepository<PreferenceRecord>(path, clock);
    // The generic tagged repository checks record envelopes, not this private
    // domain schema. Validate every stored revision, including superseded rows.
    for (const latest of repo.all()) {
      for (const revision of repo.history(latest.id)) assertPreferenceRecord(revision.value);
    }
    return new PreferenceStore(repo);
  }

  set(identity: CommunityIdentity, targetId: string, kind: PreferenceKind, enabled: boolean): void {
    requireRead(identity);
    if (!validPreferenceId(targetId) ||
        targetId === identity.principalId || (kind !== "mute" && kind !== "block") || typeof enabled !== "boolean") {
      throw new Error("Invalid private preference");
    }
    const id = preferenceId(identity.principalId, targetId, kind);
    const current = this.repo.get(id);
    if (current?.value.enabled === enabled) return;
    this.repo.append({ id, ownerId: identity.principalId, targetId, kind, enabled }, current?.version ?? 0);
  }

  get(identity: CommunityIdentity): PrivatePreferences {
    requireRead(identity);
    const enabled = this.repo.all().map(record => record.value)
      .filter(record => record.ownerId === identity.principalId && record.enabled);
    return {
      muted: enabled.filter(record => record.kind === "mute").map(record => record.targetId),
      blocked: enabled.filter(record => record.kind === "block").map(record => record.targetId),
    };
  }
}
