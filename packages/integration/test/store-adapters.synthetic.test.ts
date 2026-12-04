import test from "node:test";
import { FileCommunityRepository, PreferenceStore } from "@bark/community";
import type { CommunityIdentity } from "@bark/community";
import { FileLedgerStore } from "@bark/ledger";
import type { LedgerRecord } from "@bark/ledger";
import { FileEventLog } from "@bark/lifecycle";
import type { LifecycleEvent } from "@bark/lifecycle";
import { FileRepository } from "@bark/project";
import { fileCaseRepository } from "@bark/support";
import type { CaseEntry } from "@bark/support";
import { fileStoreContract } from "./store-contract.js";
import type { StoreAdapter } from "./store-contract.js";

const clock = () => "2026-01-01T00:00:00.000Z";
const rowDiagnostic = /Invalid repository log at line 2/;

interface Snapshot {
  readonly synthetic: true;
  readonly id: string;
  readonly nested: { text: string };
}

function snapshot(suffix: string): Snapshot {
  return { synthetic: true, id: "synthetic-" + suffix, nested: { text: "Synthetic fact" } };
}

function mutateSnapshot(record: Snapshot): void {
  record.nested.text = "Caller mutation";
}

const project: StoreAdapter<Snapshot> = {
  open(path) {
    const repo = new FileRepository<Snapshot>(path, clock);
    return {
      append: record => repo.append(record, 0),
      read: () => repo.all().map(row => row.value),
    };
  },
  record: snapshot,
  mutateInput: mutateSnapshot,
  mutateRead: rows => mutateSnapshot(rows[0] as Snapshot),
  duplicate: "reject",
  poisonedReads: "committed",
  diagnostic: rowDiagnostic,
};

function event(suffix: string): LifecycleEvent {
  const unknown = () => ({ status: "unknown" as const });
  return {
    synthetic: true,
    type: "validation-recorded",
    launchId: "synthetic-launch",
    idempotencyKey: "synthetic-" + suffix,
    evidenceRefs: [],
    step: {
      stepId: "synthetic-step",
      actualStage: unknown(),
      confirmation: unknown(),
      finality: unknown(),
      ownership: unknown(),
      amountsSpent: unknown(),
      unusedReserves: unknown(),
      receipts: { sourceDebit: unknown(), inTransit: unknown(), destinationSpendability: unknown() },
      permittedNextActions: unknown(),
    },
  };
}
function mutateEvent(record: LifecycleEvent): void {
  Reflect.set(record.step, "stepId", "Caller mutation");
}

const lifecycle: StoreAdapter<LifecycleEvent> = {
  open(path) {
    const log = new FileEventLog(path, clock);
    return {
      append: record => log.append(record),
      read: () => log.replay().map(row => row.event),
    };
  },
  record: event,
  mutateInput: mutateEvent,
  mutateRead: rows => mutateEvent(rows[0] as LifecycleEvent),
  duplicate: "no-op",
  poisonedReads: "committed",
  diagnostic: /invalid lifecycle log line 2/,
};

function ledgerRecord(suffix: string): LedgerRecord {
  return {
    synthetic: true,
    kind: "accrualPeriod",
    id: "synthetic-" + suffix,
    projectId: "synthetic-project",
    startsAt: clock(),
    endsAt: "2026-01-02T00:00:00.000Z",
    recordedAt: clock(),
    evidence: { status: "unavailable", reason: "Synthetic evidence unavailable" },
  };
}
function mutateLedgerRecord(record: LedgerRecord): void {
  Reflect.set(record.evidence, "reason", "Caller mutation");
}
const ledger: StoreAdapter<LedgerRecord> = {
  open(path) {
    const store = new FileLedgerStore(path);
    return {
      append: record => store.append(record),
      read: () => store.records(),
    };
  },
  record: ledgerRecord,
  mutateInput: mutateLedgerRecord,
  mutateRead: rows => mutateLedgerRecord(rows[0] as LedgerRecord),
  duplicate: "no-op",
  poisonedReads: "deny",
  diagnostic: /Invalid ledger record log at line 2/,
};

const community: StoreAdapter<Snapshot> = {
  ...project,
  open(path) {
    const repo = new FileCommunityRepository<Snapshot>(path, clock);
    return {
      append: record => repo.append(record),
      read: () => repo.all(),
    };
  },
};

interface Preference {
  readonly synthetic: true;
  targetId: string;
}
const identity: CommunityIdentity = {
  principalId: "synthetic-owner",
  credential: { id: "synthetic-read", scopes: ["read"] },
  chatProjects: [],
  roles: [],
};
const preference: StoreAdapter<Preference> = {
  open(path) {
    const store = PreferenceStore.file(path, clock);
    return {
      append: record => store.set(identity, record.targetId, "mute", true),
      read: () => store.get(identity).muted,
    };
  },
  record: suffix => ({ synthetic: true, targetId: "synthetic-" + suffix }),
  mutateInput: record => { record.targetId = "Caller mutation"; },
  mutateRead: rows => { Reflect.set(rows, "0", "Caller mutation"); },
  duplicate: "no-op",
  poisonedReads: "committed",
  diagnostic: rowDiagnostic,
};

function opening(suffix: string): CaseEntry {
  return {
    synthetic: true,
    id: "synthetic-entry-" + suffix,
    caseId: "synthetic-case-" + suffix,
    actorId: "synthetic-requester",
    role: "requester",
    at: clock(),
    type: "opened",
    category: "account",
    subjectId: "synthetic-account",
    summary: "Synthetic case",
    financialImpact: "unknown",
    references: [{ kind: "project", id: "synthetic-project" }],
  };
}
function mutateOpening(record: CaseEntry): void {
  if (record.type === "opened") Reflect.set(record.references[0], "id", "Caller mutation");
}
const support: StoreAdapter<CaseEntry> = {
  open(path) {
    const repo = fileCaseRepository(path, clock);
    return {
      append: record => repo.append(record, 0),
      read: () => repo.all().flatMap(row => repo.history(row.id)),
    };
  },
  record: opening,
  mutateInput: mutateOpening,
  mutateRead: rows => mutateOpening(rows[0] as CaseEntry),
  duplicate: "reject",
  poisonedReads: "committed",
  // The public support store deliberately sanitizes parser errors so corrupt row text
  // or causes (which may contain credentials) cannot escape the secret boundary.
  diagnostic: /Unable to open support journal/,
};

test("project repository shared file contract", t => fileStoreContract(t, project));
test("lifecycle log shared file contract", t => fileStoreContract(t, lifecycle));
test("ledger store shared file contract", t => fileStoreContract(t, ledger));
test("community journal shared file contract", t => fileStoreContract(t, community));
test("community preferences shared file contract", t => fileStoreContract(t, preference));
test("support case journal shared file contract", t => fileStoreContract(t, support));
