import type { CommunityIdentity, CommunityRecord, PostKind, RoleGrant } from "../../src/index.js";

export const fixture = {
  synthetic: true,
  project: "synthetic-project",
  otherProject: "synthetic-other-project",
  now: 1767225600,
  actor(principalId: string, roles: readonly RoleGrant[] = [], chatProjects: readonly string[] = ["synthetic-project"]): CommunityIdentity {
    return { principalId, credential: { id: principalId + "-credential", scopes: ["read"] }, roles, chatProjects };
  },
  post(kind: PostKind = "chat", id = "synthetic-post", projectId = "synthetic-project"): CommunityRecord {
    const common = {
      id, projectId, authorId: "synthetic-author", createdAt: 1767225600,
      content: [{ kind: "text" as const, text: "original" }],
      attribution: { origin: "bark" as const, verification: { state: "unknown" as const },
        statement: kind === "announcement" ? "creator-statement" as const : "user-statement" as const, endorsement: "not-implied" as const },
    };
    return { id, kind: "post", original: "original", post: kind === "announcement"
      ? { ...common, kind, authorRole: "creator" } : { ...common, kind } };
  },
};
