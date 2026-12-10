import { AnnouncementScheduler, CreatorContent, type ModerationWorkspace } from "@bark/community";
import type { CreatorOptions, CreatorPrincipalBinding } from "@bark/server";

export const syntheticCreatorProject = "synthetic-creators-contract-project";
export const syntheticCreatorAnnouncement = "synthetic-contract-announcement";
export const creatorBinding: CreatorPrincipalBinding = { principalId: "synthetic-creator-contract-owner", canWrite: true };

/** Local owner fixture; no financial configuration, media bytes or upload adapters. */
export function creatorFixture(clock: () => number, moderation?: ModerationWorkspace) {
  const principal = creatorBinding.principalId;
  const content = new CreatorContent({
    synthetic: true, clock,
    ownerOf: projectId => projectId === syntheticCreatorProject ? principal : null,
    existingTickers: () => [],
    policy: { synthetic: true, status: "local-planning-Q04", prohibitedWords: ["syntheticprohibitedword"] },
  });
  const announcements = new AnnouncementScheduler({
    synthetic: true, content, clock,
    ...(moderation ? { moderation } : {}),
  });
  const metadata = { name: "Synthetic Fox", ticker: "FOX", description: "Synthetic metadata", links: [], mediaIds: [] };
  content.saveDraft(principal, syntheticCreatorProject, "synthetic-contract-draft", { expectedVersion: 0, metadata });
  announcements.save(principal, syntheticCreatorProject, syntheticCreatorAnnouncement, "synthetic-contract-announcement",
    { expectedVersion: 0, text: "Synthetic local announcement", publishAt: null });
  function options(credentialId: string, binding: CreatorPrincipalBinding | null = creatorBinding): CreatorOptions {
    return { synthetic: true, content, announcements, bind: id => id === credentialId ? binding : null };
  }
  return { synthetic: true as const, content, announcements, metadata, options };
}
