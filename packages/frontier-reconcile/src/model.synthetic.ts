import { createHash } from "node:crypto";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import type { ConsentReservationStore } from "@bark/frontier-fees";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
requireAssumption("DECISION-Q01-VENUE-QUALIFICATION");
requireAssumption("ASSUME-Q06-UNASSIGNED");
requireAssumption("DECISION-Q08-FRONTIER-PACKAGES");

export const label = Object.freeze({ synthetic: true, profile: "test", genesis: "synthetic-f4" } as const);
export type Label = typeof label;
export type Request = Parameters<ConsentReservationStore["commitReservation"]>[0];
export function check(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}
export function labelled(value: Label) {
  check(value.synthetic === true && value.profile === "test" && value.genesis === label.genesis, "wrong simulation scope");
}
export function units(value: bigint) {
  check(typeof value === "bigint" && value >= 0n && value < 2n ** 64n, "invalid base units");
  return value;
}
// A type-tagged encoding keeps wire strings distinct from native bigint.
export function digest(data: unknown): string {
  function encode(v: unknown): unknown {
    if (v === null) return ["null"];
    if (Array.isArray(v)) return ["list", v.map(encode)];
    if (typeof v === "object") return ["object", Object.entries(v).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([k,x]) => [k, encode(x)])];
    if (typeof v === "number" && Number.isSafeInteger(v) && !Object.is(v,-0)) return ["integer",String(v)];
    check(["bigint","string","boolean"].includes(typeof v), "unsupported evidence value");
    return [typeof v, String(v)];
  }
  return createHash("sha256").update("bark/f4/synthetic/v1\0").update(JSON.stringify(encode(data))).digest("hex");
}
function fields(value: object, allowed: readonly string[]) {
  check(Object.keys(value).every(key => allowed.includes(key)), "unknown normalized evidence field");
}
function identity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 512;
}
export function denomination(text: string): [string,string,number] {
  check(identity(text), "invalid asset binding");
  const parts: unknown = JSON.parse(text);
  check(Array.isArray(parts) && parts.length === 3 && identity(parts[0]) && identity(parts[1]) &&
    Number.isInteger(parts[2]) && parts[2] >= 0 && parts[2] <= 255 && JSON.stringify(parts) === text, "invalid asset binding");
  return [parts[0],parts[1],parts[2]];
}
export interface Transfer {
  index: string; from: string; to: string; asset: string; amount: bigint;
}
export interface Balance {
  account: string; asset: string; opening: bigint; closing: bigint;
}
export interface Intent extends Label {
  id: string; project: string; step: string; message: string; binding: string;
  path: import("./guards.synthetic.js").Path; request: Request;
  tradeIntent?: string;
  // Independently measured pre-execution liquidity selects the reviewed branch.
  fullMinimumLiquidity?: bigint;
  retryOf?: string;
  // Separately reviewed residual manifest, pinned in the predecessor's intent.
  continuation?: { id: string; manifestDigest: string };
  failureFee?: readonly Transfer[];
  full: readonly Transfer[];
  partial?: readonly Transfer[];
}
export interface Witness extends Label {
  source: "synthetic-independent-ledger"; observedAt: bigint; slot: bigint;
  decoder: "synthetic-transfer-v1"; requested: "confirmed" | "finalized";
  ref: string; message: string; binding: string; tx: string; block: string;
  commitment: "confirmed" | "finalized"; complete: boolean;
  preLiquidity: bigint | null;
  execution: "success" | "rolled-back" | "unknown";
  footprint: "transfers-only" | "unknown"; exposure: "closed" | "unknown";
  branch: "full" | "partial"; movements: readonly Transfer[]; balances: readonly Balance[];
}
export type Outcome = "unresolved" | "confirmed" | "finalized-unreconciled" | "matched" | "mismatch" | "incident" | "partial" | "proven-no-dispatch" | "finalized-no-success";
export interface Result extends Label {
  outcome: Outcome; gross: readonly { resource:string; units:bigint }[] | null; incidentOwner: "unassigned" | null; differences: readonly { index: string; units: bigint | null }[];
}
export function result(outcome: Outcome, differences: Result["differences"] = [], gross: Result["gross"] = null): Result {
  return { ...label, outcome, differences, gross, incidentOwner: outcome === "incident" || outcome === "mismatch" ? "unassigned" : null };
}
export function validateLegs(rows: readonly Transfer[]) {
  check(Array.isArray(rows) && rows.length <= 256, "unsupported movement count");
  check(new Set(rows.map(r => r.index)).size === rows.length, "duplicate occurrence");
  for (const r of rows) {
    fields(r,["index","from","to","asset","amount"]);
    check(identity(r.index) && /^\d+(?:\.\d+)*$/.test(r.index) && r.index.split(".").every((i: string) => i === "0" || !i.startsWith("0")), "ambiguous occurrence");
    check(identity(r.from) && identity(r.to) && r.from !== r.to && identity(r.asset), "invalid transfer");
    units(r.amount);
  }
}
export function validateWitness(w: Witness) {
  labelled(w);
  fields(w,["synthetic","profile","genesis","ref","message","binding","tx","block","source","observedAt","slot","decoder",
    "requested","commitment","preLiquidity","complete","execution","footprint","exposure","branch","movements","balances"]);
  check([w.ref,w.message,w.binding,w.tx,w.block].every(identity), "missing evidence identity");
  validateLegs(w.movements);
  for (const leg of w.movements) denomination(leg.asset);
  check(Array.isArray(w.balances) && w.balances.length <= 512, "unsupported balance count");
  for (const b of w.balances) {
    fields(b,["account","asset","opening","closing"]);
    check(identity(b.account), "invalid account");
    denomination(b.asset);
    units(b.opening);
    units(b.closing);
  }
}
export function validateIntent(p: Intent) {
  labelled(p);
  check([p.id,p.project,p.step,p.message,p.binding,p.request.digest,p.request.operation,p.request.idempotencyKey].every(Boolean)
    && p.request.resources.length && p.full.length && p.full.some(r => r.amount > 0n), "incomplete manifest");
  const resources = p.request.resources.map(r => {
    const parts: unknown = JSON.parse(r.resource);
    check(Array.isArray(parts) && parts.length === 4 && parts[0] === p.request.account &&
      parts.slice(0,3).every(x => typeof x === "string" && x.trim()) &&
      Number.isSafeInteger(parts[3]) && parts[3] >= 0 && JSON.stringify(parts) === r.resource, "invalid payer resource");
    return JSON.stringify(parts.slice(1));
  });
  for (const branch of [p.full,...(p.partial ? [p.partial] : [])]) {
    const debits = branch.filter(r => r.from === p.request.account);
    check(resources.length === new Set(resources).size && resources.every(a => debits.some(r => r.asset === a)) &&
      debits.every(r => resources.includes(r.asset)) && debits.some(r => r.amount > 0n), "incomplete payer footprint");
  }
  for (const leg of [...p.full,...(p.partial ?? []),...(p.failureFee ?? [])]) denomination(leg.asset);
  validateLegs(p.full);
  if (p.failureFee) validateLegs(p.failureFee);
  if (p.partial) {
    check(p.fullMinimumLiquidity !== undefined && units(p.fullMinimumLiquidity) > 0n, "missing branch predicate");
    validateLegs(p.partial);
    check(p.partial.some(r => r.amount > 0n) && digest(p.partial) !== digest(p.full), "ambiguous partial branch");
  }
}
const pair = (account: string, asset: string) => JSON.stringify([account, asset]);
/** Inputs come from separate pinned intent and observation ports. Only simple paired transfers are supported. */
export function classify(p: Intent, w: Witness): Result {
  validateIntent(p);
  labelled(w);
  if (w.source !== "synthetic-independent-ledger" || w.decoder !== "synthetic-transfer-v1" ||
      typeof w.observedAt !== "bigint" || w.observedAt < 0n || typeof w.slot !== "bigint" || w.slot < 0n ||
      !["confirmed","finalized"].includes(w.requested) || !w.ref) return result("unresolved");
  if (p.message !== w.message || p.binding !== w.binding || !w.tx || !w.block) return result("unresolved");
  if (w.commitment === "confirmed") return result("confirmed");
  if (w.commitment !== "finalized") return result("unresolved");
  if (!["success","rolled-back"].includes(w.execution) || w.footprint !== "transfers-only" || w.exposure !== "closed") return result("finalized-unreconciled");
  const failed = w.execution === "rolled-back";
  if (failed && !p.failureFee) return result("finalized-unreconciled");
  if (!failed && p.partial) {
    if (w.preLiquidity === null || typeof w.preLiquidity !== "bigint" || w.preLiquidity < 0n) return result("finalized-unreconciled");
    if (w.branch !== (w.preLiquidity >= p.fullMinimumLiquidity! ? "full" : "partial")) return result("mismatch");
  }
  const expected = failed ? p.failureFee : w.branch === "full" ? p.full : w.branch === "partial" ? p.partial : undefined;
  if (!expected) return result("mismatch");
  validateLegs(w.movements);
  let mismatch = false;
  let missing = w.complete !== true;
  const differences = expected.map(e => {
    const actual = w.movements.find(m => m.index === e.index);
    if (!actual) missing = true;
    const comparable = actual && actual.from === e.from && actual.to === e.to && actual.asset === e.asset;
    const difference = comparable ? actual.amount - e.amount : null;
    if (actual && difference !== 0n) mismatch = true;
    return { index: e.index, units: difference };
  });
  const flows = new Map<string,bigint>();
  for (const r of w.movements) {
    if (!expected.some(e => e.index === r.index)) mismatch = true;
    const debit = pair(r.from,r.asset), credit = pair(r.to,r.asset);
    flows.set(debit,(flows.get(debit) ?? 0n) - r.amount);
    flows.set(credit,(flows.get(credit) ?? 0n) + r.amount);
  }
  let conserved = true;
  for (const b of w.balances) {
    const key = pair(b.account,b.asset);
    const change = flows.get(key);
    if (change === undefined || units(b.closing) - units(b.opening) !== change) conserved = false;
    flows.delete(key);
  }
  let gross: Result["gross"] = null;
  if (conserved && !missing && !flows.size) {
    const actual = new Map(p.request.resources.map(r => [r.resource,0n]));
    for (const leg of w.movements) if (leg.from === p.request.account) {
      const key = JSON.stringify([leg.from,...denomination(leg.asset)]);
      actual.set(key,(actual.get(key) ?? 0n) + leg.amount);
    }
    gross = [...actual].map(([resource,units]) => ({ resource,units }));
  }
  if (mismatch || !conserved) return result("mismatch", differences, gross);
  if (missing || flows.size) return result("finalized-unreconciled", differences);
  return result(failed ? "finalized-no-success" : w.branch === "full" ? "matched" : "partial", differences,gross);
}

export function compareRatio(an: bigint, ad: bigint, bn: bigint, bd: bigint) {
  check([an,ad,bn,bd].every(v => typeof v === "bigint" && v >= 0n) && ad > 0n && bd > 0n, "invalid ratio");
  const delta = an * bd - bn * ad;
  return delta > 0n ? 1 : delta < 0n ? -1 : 0;
}
