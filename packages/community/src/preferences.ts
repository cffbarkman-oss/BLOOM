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
    return new PreferenceStore(new FileRepository<PreferenceRecord>(path, clock));
  }

  set(identity: CommunityIdentity, targetId: string, kind: PreferenceKind, enabled: boolean): void {
    requireRead(identity);
    if (typeof targetId !== "string" || !targetId.trim() || targetId.length > 256 ||
        targetId === identity.principalId || (kind !== "mute" && kind !== "block") || typeof enabled !== "boolean") {
      throw new Error("Invalid private preference");
    }
    const id = JSON.stringify([identity.principalId, targetId, kind]);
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
