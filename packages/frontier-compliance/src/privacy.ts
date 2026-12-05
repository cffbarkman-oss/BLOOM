import { PRIVACY_STORES, PrivacyRequests, type PrivacyRequestsOptions, type PrivacyRequestKind,
  type PrivacyStoreDefinition } from "@bark/compliance";
import { requireHook, type MatrixSource } from "./hooks.js";

/** Restrictive Sol 74 worker. Both a complete-job replay and each adapter call need current evidence. */
export function privacyWorker(options: PrivacyRequestsOptions, matrix?: MatrixSource): PrivacyRequests {
  const check = (def: PrivacyStoreDefinition, kind: PrivacyRequestKind, subject: string) =>
    requireHook(`privacy-${kind}-${def.id}`, { subject, kind, retentionKey: def.retentionKey }, matrix);
  const adapters: PrivacyRequestsOptions["adapters"] = options.adapters.map(adapter => {
    const def = PRIVACY_STORES.find(store => store.id === adapter.id);
    if (!def) throw Error("unknown privacy store");
    return { id: adapter.id, synthetic: adapter.synthetic,
      exportRows(subject) { check(def, "export", subject); return adapter.exportRows(subject); },
      retentionFacts(subject) { check(def, "delete", subject); return adapter.retentionFacts(subject); },
      tombstone(subject) { check(def, "delete", subject); adapter.tombstone(subject); },
      purge(subject) { check(def, "delete", subject); adapter.purge(subject); },
      pseudonymize(subject, reference) { check(def, "delete", subject); adapter.pseudonymize(subject, reference); },
    };
  });
  function checkJob(subject: string, kind: PrivacyRequestKind) {
    for (const def of PRIVACY_STORES) check(def, kind, subject);
  }
  return new class extends PrivacyRequests {
    override create(subject: string, kind: PrivacyRequestKind, now: bigint) {
      checkJob(subject, kind);
      return super.create(subject, kind, now);
    }
    override run(id: string, now: bigint) {
      const job = this.getAdmin(id);
      if (!job) return null;
      checkJob(job.subject, job.kind);
      return super.run(id, now);
    }
    override bundle(subject: string, id: string, now: bigint) {
      checkJob(subject, "export");
      return super.bundle(subject, id, now);
    }
  }({ ...options, adapters });
}
