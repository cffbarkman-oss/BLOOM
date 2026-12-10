import type { MatrixSource } from "@bark/frontier-compliance/hooks";
import { createHash } from "node:crypto";
import { check } from "./exact.js";
import { ClockRollback, ClockUnavailable, TrustedClock, type ClockEvent } from "./clock.js";
import { isDeepStrictEqual } from "node:util";
import { ledgerContract, openSimulation, type Policy } from "./session.js";

type Session = ReturnType<typeof openSimulation>;
type Operation = "accrue" | "collect" | "close" | "reserve" | "settle" | "release" | "reserveExpenses" | "recordExpense" | "reserveBatch" | "handoff";
export type Command = { [K in Operation]: { kind: K; args: Parameters<Session[K]> } }[Operation];

function apply(session: Session, command: Command) {
  switch (command.kind) {
    case "accrue": return session.accrue(...command.args);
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
function hash(content: string) {
  return createHash("sha256").update(content).digest("hex");
}

type Snapshot = ReturnType<Session["snapshot"]>;
type Checkpoint = typeof ledgerContract & {
  sourceJournalHead: string; head: string; bytes: Uint8Array; highWaterMark: bigint;
};
type Recovery = { expectedHead: string } & ({ bytes: Uint8Array } | { snapshot: Snapshot; checkpoint: Checkpoint });

/** Recover privately with recorded samples before exposing any live operation. */
function ledgerHistory(policy: Policy, now: () => bigint, matrix?: MatrixSource, recovery?: Recovery) {
  const frames: string[] = [];
  let head = hash(encode([ledgerContract, policy]));
  let replayTime: bigint | undefined = recovery && 0n;

  function record(event: ClockEvent | { kind: "command"; payload: string; time: bigint; outcome: "accepted" | "refused" }) {
    const frame = encode({ ...ledgerContract, parent: head, ...event }) + "\n";
    head = hash(frame);
    frames.push(frame);
  }
  const clock = new TrustedClock(() => replayTime ?? now(), record);
  const session = openSimulation(policy, clock, matrix);
  function append(command: Command) {
    const payload = encode(command);
    const copy = decode(payload) as Command;
    let outcome: "accepted" | "refused" = "accepted";
    try { apply(session, copy); } catch (error) {
      if (error instanceof ClockRollback || error instanceof ClockUnavailable) throw error;
      outcome = "refused";
    }
    record({ kind: "command", payload, time: clock.highWaterMark, outcome });
    return outcome;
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
        case "command": append(decode(frame.payload)); break;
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
  return { append, snapshot, checkpoint };
}

export function openHistory(policy: Policy, now: () => bigint, matrix?: MatrixSource) {
  return ledgerHistory(policy, now, matrix);
}

export function restoreHistory(policy: Policy, bytes: Uint8Array, expectedHead: string, now: () => bigint, matrix?: MatrixSource) {
  return ledgerHistory(policy, now, matrix, { bytes, expectedHead });
}

/** Detached balances require the matching journal and an independently retained head. */
export function importSnapshot(policy: Policy, snapshot: Snapshot, checkpoint: Checkpoint, expectedHead: string,
  now: () => bigint, matrix?: MatrixSource) {
  return ledgerHistory(policy, now, matrix, { expectedHead, snapshot, checkpoint });
}
