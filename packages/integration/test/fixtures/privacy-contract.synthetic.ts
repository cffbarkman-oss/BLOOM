/** All-store synthetic export transport witness. No real store adapters or effects. */
import { PRIVACY_STORES, PrivacyRequests, type PrivacyStorePort } from "@bark/compliance";
import type { PrivacyOptions, PrivacyPrincipalBinding } from "@bark/server";

export const privacyOwnerBinding = { role: "owner", principalId: "synthetic-privacy-contract-owner", canWrite: true } as const;
export const privacyReviewBinding = { role: "reviewer", principalId: "synthetic-privacy-contract-reviewer", canRun: true } as const;
export function privacyFixture(now: number) {
  const adapters: PrivacyStorePort[] = PRIVACY_STORES.filter(def => def.id !== "privacy-requests").map(({ id }) => ({
    synthetic: true, id,
    exportRows: subject => [{ fields: [{ name: "label", subject, disclosure: "subject-only", value: "synthetic export witness" }] }],
    retentionFacts: () => ({ triggerAt: null, hold: "unknown" }),
    tombstone() { throw new Error("unavailable synthetic effect"); },
    purge() { throw new Error("unavailable synthetic effect"); },
    pseudonymize() { throw new Error("unavailable synthetic effect"); },
  }));
  const backend = new PrivacyRequests({ synthetic: true, adapters,
    retention: Object.fromEntries(PRIVACY_STORES.map(store => [store.retentionKey, 1200n])) });
  const record = backend.create(privacyOwnerBinding.principalId, "export", BigInt(now));
  if (backend.run(record.id, BigInt(now))?.status !== "complete") throw new Error("synthetic privacy fixture unavailable");
  return { synthetic: true as const, requestId: record.id, backend,
    options(credentialId: string, grant: PrivacyPrincipalBinding | null = privacyOwnerBinding): PrivacyOptions {
      return { synthetic: true, backend, bind: id => id === credentialId ? grant : null };
    },
  };
}
