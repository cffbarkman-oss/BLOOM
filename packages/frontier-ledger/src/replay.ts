import type { MatrixSource } from "@bark/frontier-compliance/hooks";
import { createHash } from "node:crypto";
import { check } from "./exact.js";
import { openSimulation, type Policy } from "./session.js";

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
      check(Object.keys(v).length === 1 && typeof v.integer === "string" && /^(0|[1-9][0-9]*)$/.test(v.integer),
        "invalid encoded integer");
      return BigInt(v.integer);
    }
    return v;
  });
}
function hash(content: string) {
  return createHash("sha256").update(content).digest("hex");
}

/** In-memory frame model. The expected head for restore comes from outside the supplied bytes. */
export function openHistory(policy: Policy, now: () => bigint, matrix?: MatrixSource) {
  let time = 0n;
  const session = openSimulation(policy, () => time, matrix);
  const frames: string[] = [];
  let head = hash(encode(policy));
  function append(command: Command) {
    const next = now();
    check(typeof next === "bigint" && next >= time, "regressive clock");
    const payload = encode(command);
    const copy = decode(payload) as Command;
    time = next;
    let outcome: "accepted" | "refused" = "accepted";
    try { apply(session, copy); } catch { outcome = "refused"; }
    // Refusals can quarantine an already observed conflict. Replay those transitions too.
    const frame = encode({ synthetic: true, parent: head, time, payload, outcome }) + "\n";
    head = hash(frame);
    frames.push(frame);
    return outcome;
  }
  return { append, snapshot: session.snapshot, checkpoint: () => ({ head, bytes: Buffer.from(frames.join(""), "utf8") }) };
}

export function restoreHistory(policy: Policy, bytes: Uint8Array, expectedHead: string, now: () => bigint, matrix?: MatrixSource) {
  const serialized = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const records = serialized.split("\n");
  check(records.pop() === "", "incomplete frame");
  let time = 0n;
  let replaying = true;
  const history = openHistory(policy, () => replaying ? time : now(), matrix);
  for (const raw of records) {
    const frame = decode(raw);
    check(frame.synthetic === true && typeof frame.time === "bigint" && typeof frame.payload === "string", "invalid frame");
    time = frame.time;
    check(history.append(decode(frame.payload)) === frame.outcome, "invalid transition");
  }
  const checkpoint = history.checkpoint();
  check(checkpoint.head === expectedHead && checkpoint.bytes.equals(bytes), "inconsistent history");
  replaying = false;
  return history;
}
