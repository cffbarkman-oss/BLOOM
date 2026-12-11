import { readFileSync } from "node:fs";
import { inMemoryCaseRepository, SupportWorkspace, type SupportWorkspaceConfig } from "@bark/support";
import type { SupportOptions, SupportPrincipalBinding } from "@bark/server";

export const syntheticSupportCase = "synthetic-support-case";
export const supportBinding: SupportPrincipalBinding = {
  principalId: "synthetic-support-principal", isAdmin: true, canWrite: true,
};
export function supportFixture(clock: () => number) {
  const utc = () => new Date(clock() * 1000).toISOString();
  const repository = inMemoryCaseRepository(utc);
  const config = JSON.parse(readFileSync("config/support.synthetic.json", "utf8")) as SupportWorkspaceConfig;
  repository.append({ synthetic: true, id: "synthetic-open", caseId: syntheticSupportCase, actorId: supportBinding.principalId,
    role: "requester", at: utc(), type: "opened", category: "trading", subjectId: "synthetic-private-subject",
    summary: "Private synthetic issue", financialImpact: "money-related",
    references: [{ kind: "receipt", id: "synthetic-private-receipt" }] }, 0);
  const workspace = new SupportWorkspace(repository, config, utc);
  const options = (credentialId: string, binding: SupportPrincipalBinding | null = supportBinding): SupportOptions =>
    ({ synthetic: true, workspace, bind: id => id === credentialId ? binding : null });
  return { synthetic: true as const, repository, workspace, options };
}
