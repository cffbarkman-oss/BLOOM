import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { serialize, deserialize } from "node:v8";
import { RecoveryClock } from "./recovery-state.synthetic.js";
import type { MatrixSource } from "@bark/frontier-compliance/hooks";
import { createHash } from "node:crypto";
import { check } from "./exact.js";
import { ClockRollback, ClockUnavailable, TrustedClock, type ClockEvent } from "./clock.js";
import { isDeepStrictEqual } from "node:util";
import { ledgerContract, openSimulation, type Policy } from "./session.js";

type Session = ReturnType<typeof openSimulation>;
type Operation = "accrue" | "accrueNonTradeEarning" | "collect" | "close" | "reserve" | "settle" | "release" | "reserveExpenses" | "recordExpense" | "reserveBatch" | "handoff";
export type Command = { [K in Operation]: { kind: K; args: Parameters<Session[K]> } }[Operation];

function apply(session: Session, command: Command) {
  switch (command.kind) {
    case "accrue": return session.accrue(...command.args);
    case "accrueNonTradeEarning": return session.accrueNonTradeEarning(...command.args);
    case "collect": return session.collect(...command.args);
    case "close": return session.close(...command.args);
    case "reserve": return session.reserve(...command.args);
    case "settle": return session.settle(...command.args);
    case "reserveBatch": return session.reserveBatch(...command.args);
    case "handoff": return session.handoff(...command.args);
    case "reserveExpenses": return session.reserveExpenses(...command.args);
    case "recordExpense": return session.recordExpense(...command.args);
    case "release": return session.release(...command.args);
    default: throw new Error("unknown operation");
  }
}
function encode(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => typeof v === "bigint" ? { integer: v.toString() } : v);
}
function decode(value: string) {
  return JSON.parse(value, (_k, v: unknown) => {
    if (v !== null && typeof v === "object" && "integer" in v) {
      // Mirrors encode(): BigInt#toString() writes a canonical decimal, signed when negative.
      check(Object.keys(v).length === 1 && typeof v.integer === "string" && /^(0|-?[1-9][0-9]*)$/.test(v.integer),
        "invalid encoded integer");
      return BigInt(v.integer);
    }
    return v;
  });
}
/** A structured copy as plain JSON data. An object that JSON would read back as another value (an encoded integer,
 * a boxed flag, a date) becomes its text, which the ledger never takes for an amount, a flag or a verdict. */
function plain(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(v => plain(v));
  if (Object.getPrototypeOf(value) !== Object.prototype || "integer" in value) return encode(value);
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, plain(v)]));
}
/** Reads a live non-trade earning once, by structuredClone as the session does, so custom serialization never
 * decides what the ledger sees. JSON has no undefined: a witness key without a value stays as null, because the
 * key alone refuses the earning. What cannot be copied is refused by a direct session too, and journaled as null. */
function capture(command: Command): Command {
  let earning: unknown = null;
  try {
    const copy = plain(structuredClone(command.args[0])) as { trade?: unknown };
    if ("trade" in copy) copy.trade ??= null;
    earning = copy;
  } catch { /* No readable earning: the ledger refuses null. */ }
  return { kind: "accrueNonTradeEarning", args: [earning] } as Command;
}
function hash(content: string | Uint8Array) {
  return createHash("sha256").update(content).digest("hex");
}

type Snapshot = ReturnType<Session["snapshot"]>;
type Checkpoint = typeof ledgerContract & {
  sourceJournalHead: string; head: string; bytes: Uint8Array; highWaterMark: bigint;
};
type Recovery = { expectedHead: string } & ({ bytes: Uint8Array } | { snapshot: Snapshot; checkpoint: Checkpoint });

type Image = typeof ledgerContract & {
  format: "F5-snapshot-v1"; policy: string; head: string; state: RecoveryClock["state"];
  highWaterMark: bigint; incidents: TrustedClock["incidents"];
};
type HistoricalSource = (hook: Parameters<MatrixSource>[0], scope: unknown, archived: ReturnType<MatrixSource>) => ReturnType<MatrixSource>;
type Evidence = { hook: Parameters<MatrixSource>[0]; scope: unknown; value: ReturnType<MatrixSource> | null };

/** Recover privately with recorded samples before exposing any live operation. */
function ledgerHistory(policy: Policy, now: () => bigint, matrix?: MatrixSource, recovery?: Recovery, durable = false, image?: Image, archive?: HistoricalSource) {
  const frames: string[] = [];
  const policyHash = hash(encode([ledgerContract, policy]));
  const baseHead = image?.head ?? policyHash;
  let head = baseHead;
  const offsets = new Map([[baseHead, 0]]);
  let replayTime: bigint | undefined = recovery && 0n;

  let hydrating = !!image;
  function record(event: ClockEvent | { kind: "command"; payload: string; time: bigint; outcome: "accepted" | "refused"; dispatched?: true }) {
    if (hydrating) return;
    const frame = encode({ ...ledgerContract, parent: head, ...event }) + "\n";
    head = hash(frame);
    frames.push(frame);
    if (durable) offsets.set(head, frames.length);
  }
  const clock = new RecoveryClock(() => replayTime ?? now(), record);
  if (image) {
    check(isDeepStrictEqual(
      [image.synthetic, image.lane, image.profile, image.contractVersion, image.format, image.policy],
      [true, "synthetic", "test", 1, "F5-snapshot-v1", policyHash]), "snapshot scope mismatch");
    clock.state = image.state;
    for (const incident of image.incidents) {
      replayTime = incident.highWaterMark;
      clock.read();
      replayTime = incident.observed;
      try { clock.read(); } catch (error) { if (!(error instanceof ClockRollback)) throw error; }
    }
    replayTime = image.highWaterMark;
    clock.read();
    check(isDeepStrictEqual(clock.incidents, image.incidents), "clock fence mismatch");
    hydrating = false;
  }
  let evidence: Evidence[] = [];
  let historical: Evidence[] | undefined;
  const authority: MatrixSource = (hook, scope) => {
    let value;
    if (historical) {
      const row = historical[evidence.length];
      check(row && row.hook === hook && encode(row.scope) === encode(scope), "authority scope mismatch");
      // Resolve through the historical source so eligibility still checks its loaded-matrix provenance.
      value = row.value && archive?.(hook, scope, structuredClone(row.value));
    } else {
      try { value = matrix?.(hook, scope); } catch { value = undefined; }
    }
    evidence.push(structuredClone({ hook, scope, value: value ?? null }));
    return value ?? undefined;
  };
  const session = openSimulation(policy, clock, durable ? authority : matrix);
  /** A dispatched non-trade record says so in its frame. Without that mark it dates from before the history knew the
   * operation: it stays the refusal it was and the ledger never reads it, so every save position restores one state. */
  function admit(command: Command, dispatched: boolean) {
    evidence = [];
    const payload = encode(command);
    const copy = decode(payload) as Command;
    let outcome: "accepted" | "refused" = "accepted";
    try {
      check(dispatched || copy.kind !== "accrueNonTradeEarning", "unknown operation");
      apply(session, copy);
    } catch (error) {
      if (error instanceof ClockRollback || error instanceof ClockUnavailable) throw error;
      outcome = "refused";
    }
    record({ kind: "command", payload, time: clock.highWaterMark, outcome, ...(dispatched && { dispatched }),
      ...(durable && { evidence }) });
    return outcome;
  }
  function append(command: Command) {
    const nonTrade = command?.kind === "accrueNonTradeEarning";
    return admit(nonTrade ? capture(command) : command, nonTrade);
  }
  function snapshot() {
    return { ...session.snapshot(), sourceJournalHead: head };
  }
  function checkpoint() {
    clock.read();
    return { ...ledgerContract, sourceJournalHead: head, head, highWaterMark: clock.highWaterMark,
      bytes: Buffer.from(frames.join(""), "utf8") };
  }

  if (recovery) {
    if ("snapshot" in recovery) {
      check(recovery.snapshot?.lane === ledgerContract.lane && recovery.checkpoint?.lane === ledgerContract.lane,
        "incompatible ledger lane");
    }
    const bytes = "bytes" in recovery ? recovery.bytes : recovery.checkpoint.bytes;
    const records = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split("\n");
    check(records.pop() === "", "incomplete frame");
    for (const raw of records) {
      const frame = decode(raw);
      const start = frames.length;
      replayTime = frame.time;
      switch (frame.kind) {
        case "advance": clock.read(); break;
        case "rollback":
          replayTime = BigInt(frame.observed);
          try { clock.read(); } catch (error) { if (!(error instanceof ClockRollback)) throw error; }
          break;
        case "command": {
          if (durable) {
            check(Array.isArray(frame.evidence), "missing historical authority");
            historical = frame.evidence;
          }
          const command = decode(frame.payload) as Command;
          admit(command, frame.dispatched === true && command?.kind === "accrueNonTradeEarning");
          historical = undefined;
          break;
        }
        default: throw new Error("unknown frame");
      }
      check(frames.length === start + 1 && frames[start] === raw + "\n", "inconsistent frame");
    }
    replayTime = clock.highWaterMark;
    const verified = checkpoint();
    check(head === recovery.expectedHead && verified.bytes.equals(bytes), "inconsistent history");
    if ("checkpoint" in recovery) {
      const { bytes, ...metadata } = recovery.checkpoint;
      const { bytes: verifiedBytes, ...expected } = verified;
      check(isDeepStrictEqual(metadata, expected), "checkpoint provenance mismatch");
      check(isDeepStrictEqual(recovery.snapshot, snapshot()), "snapshot provenance or accounting mismatch");
    }
    replayTime = undefined;
  }
  function save() {
    clock.read();
    const image: Image = { ...ledgerContract, format: "F5-snapshot-v1", policy: policyHash,
      head, state: clock.state, highWaterMark: clock.highWaterMark, incidents: clock.incidents };
    const bytes = serialize(image);
    return { bytes, digest: hash(bytes), head };
  }
  function tailSince(parent: string) {
    clock.read();
    const start = offsets.get(parent);
    check(start !== undefined, "unknown journal head");
    return { bytes: Buffer.from(frames.slice(start).join("")), head };
  }
  return { append, snapshot, checkpoint, save, tailSince };
}

export function openHistory(policy: Policy, now: () => bigint, matrix?: MatrixSource) {
  const { append, snapshot, checkpoint } = ledgerHistory(policy, now, matrix);
  return { append, snapshot, checkpoint };
}

export function restoreHistory(policy: Policy, bytes: Uint8Array, expectedHead: string, now: () => bigint, matrix?: MatrixSource) {
  const h = ledgerHistory(policy, now, matrix, { bytes, expectedHead });
  return { append: h.append, snapshot: h.snapshot, checkpoint: h.checkpoint };
}

/** Detached balances require the matching journal and an independently retained head. */
export function importSnapshot(policy: Policy, snapshot: Snapshot, checkpoint: Checkpoint, expectedHead: string,
  now: () => bigint, matrix?: MatrixSource) {
  const h = ledgerHistory(policy, now, matrix, { expectedHead, snapshot, checkpoint });
  return { append: h.append, snapshot: h.snapshot, checkpoint: h.checkpoint };
}

function durableHandle({ append, snapshot, save, tailSince }: ReturnType<typeof ledgerHistory>) {
  return { append, snapshot, save, tailSince };
}

export function openDurableHistory(policy: Policy, now: () => bigint, matrix?: MatrixSource) {
  return durableHandle(ledgerHistory(policy, now, matrix, undefined, true));
}

// The caller retains the checkpoint digest and latest acknowledged head independently.
// Authenticate the entire image before decoding it or admitting any tail command.
export function recoverDurableHistory(policy: Policy, bytes: Uint8Array, expectedDigest: string,
  tail: Uint8Array, expectedHead: string, now: () => bigint, matrix?: MatrixSource, archive?: HistoricalSource) {
  if (profile !== "test") requireDecision(requireAssumption("DECISION-Q03-EARNED-CLAIMS").question);
  check(hash(bytes) === expectedDigest, "snapshot digest mismatch");
  const image = deserialize(bytes) as Image;
  check(image?.state && typeof image.state === "object" && /^[a-f0-9]{64}$/.test(image.head) &&
    typeof image.highWaterMark === "bigint" && image.highWaterMark >= 0n && Array.isArray(image.incidents), "invalid snapshot");
  return durableHandle(ledgerHistory(policy, now, matrix, { bytes: tail, expectedHead }, true, image, archive));
}
