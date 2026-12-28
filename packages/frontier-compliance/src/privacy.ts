import { PRIVACY_STORES, PrivacyRequests, type PrivacyRequestsOptions, type PrivacyRequestKind,
  type PrivacyStoreDefinition } from "@bark/compliance";
import { requireHook, type MatrixSource } from "./hooks.js";

/** Restrictive Sol 74 worker. Both a complete-job replay and each adapter call need current evidence. */
export function privacyWorker(options: PrivacyRequestsOptions, matrix?: MatrixSource): PrivacyRequests {
  const retention = Object.freeze({ ...options.retention });
  const check = (def: PrivacyStoreDefinition, kind: PrivacyRequestKind, subject: string, operation: string) =>
    requireHook(`privacy-${kind}-${def.id}`, { subject, kind, operation, retentionKey: def.retentionKey,
      duration: retention[def.retentionKey] ?? "unresolved" }, matrix);
  const adapters: PrivacyRequestsOptions["adapters"] = options.adapters.map(adapter => {
    const def = PRIVACY_STORES.find(store => store.id === adapter.id);
    if (!def) throw Error("unknown privacy store");
    // The base service rereads the label each time a run reaches this store, so it is passed on live.
    // The id is fixed to the store found above, because every check below asks about that store.
    return { id: def.id, get synthetic() { return adapter.synthetic; },
      exportRows(subject) { check(def, "export", subject, "exportRows"); return adapter.exportRows(subject); },
      retentionFacts(subject) { check(def, "delete", subject, "retentionFacts"); return adapter.retentionFacts(subject); },
      tombstone(subject) { check(def, "delete", subject, "tombstone"); adapter.tombstone(subject); },
      purge(subject) { check(def, "delete", subject, "purge"); adapter.purge(subject); },
      pseudonymize(subject, reference) { check(def, "delete", subject, "pseudonymize"); adapter.pseudonymize(subject, reference); },
    };
  });
  function checkJob(subject: string, kind: PrivacyRequestKind, operation: string) {
    for (const def of PRIVACY_STORES) check(def, kind, subject, operation);
  }
  return new class extends PrivacyRequests {
    override create(subject: string, kind: PrivacyRequestKind, now: bigint) {
      checkJob(subject, kind, "create");
      return super.create(subject, kind, now);
    }
    override get(subject: string, id: string) {
      const job = super.get(subject, id);
      if (job) checkJob(subject, job.kind, "status");
      return job;
    }
    override getAdmin(id: string) {
      const job = super.getAdmin(id);
      if (job) checkJob(job.subject, job.kind, "admin-status");
      return job;
    }
    override run(id: string, now: bigint) {
      const job = super.getAdmin(id);
      if (!job) return null;
      checkJob(job.subject, job.kind, "run");
      return super.run(id, now);
    }
    override bundle(subject: string, id: string, now: bigint) {
      checkJob(subject, "export", "bundle");
      return super.bundle(subject, id, now);
    }
  }({ ...options, retention, adapters });
}
