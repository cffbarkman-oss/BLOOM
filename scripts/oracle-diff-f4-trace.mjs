// Test-profile, offline adapter for the actual F4 Journal and its existing
// synthetic F3 port fixture. It measures that port, not a qualified store.
import { isDeepStrictEqual } from "node:util";

const resolutions = {
  unresolved: "unresolved", confirmed: "unresolved", "finalized-unreconciled": "unresolved",
  matched: "matched-success", partial: "matched-partial", mismatch: "mismatched", incident: "mismatched",
  "proven-no-dispatch": "proven-no-dispatch", "finalized-no-success": "finalized-no-success",
};
const mapOutcome = outcome => Object.hasOwn(resolutions, outcome) ? resolutions[outcome] : "unavailable";
// Do not normalize unknown programming/adapter failures into a refusal that
// could masquerade as classification agreement. These are explicit SUT
// check() reasons on the exercised synthetic journal surface.
const refusal = error => {
  if (!(error instanceof Error) || !["shared effect fence", "authority unavailable", "funding prerequisite",
    "authority changed", "exposure cannot be excluded", "exposure fenced", "stage fenced",
    "exposure requires original live session", "missing reservation"].includes(error.message)) throw error;
  return error.message;
};
const unavailable = reason => ({ unavailable: reason });
const units = value => typeof value === "bigint" && value >= 0n && value < 2n ** 64n;
const sortSet = values => [...new Set(values)].sort();

// Only data packets from the synthetic Command union are representable.
// Explicit null amounts mean unknown. Missing fields are malformed input.
const identity = value => typeof value === "string" && value.length > 0 && value.length <= 512 && value.trim() === value;
const dataField = (value, name) => {
  const field = Object.getOwnPropertyDescriptor(value, name);
  return field?.enumerable && Object.hasOwn(field, "value");
};
const fields = (value, names) => value !== null && typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
  Reflect.ownKeys(value).length === names.length && names.every(name => dataField(value, name));
function list(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) if (!dataField(value, index)) return false;
  return true;
}

function validFact(fact) {
  if (fields(fact, ["kind", "status"]))
    return fact.kind === "progress" && ["confirmed", "timeout", "missing", "expiry"].includes(fact.status);
  const flags = ["qualified", "scopeMatches", "complete", "finalized", "noFurtherEffect", "contradiction"];
  return fields(fact, ["kind", "basis", "actual", "delivered", ...flags]) && fact.kind === "proof" &&
    ["chain-success", "chain-failure", "no-dispatch", "negative-history"].includes(fact.basis) &&
    flags.every(name => typeof fact[name] === "boolean") &&
    [fact.actual, fact.delivered].every(amount => amount === null || units(amount));
}

function validCommand(c) {
  if (!c || !dataField(c, "kind")) return false;
  switch (c.kind) {
    case "reserve":
      return fields(c, ["kind", "attempt", "operation", "milestone", "message", "consent", "resources",
        "hold", "expected", "cap", "maxAttempts", "partial", "residualOf"]) &&
        [c.attempt, c.operation, c.milestone, c.message, c.consent].every(identity) &&
        list(c.resources) && c.resources.every(identity) &&
        [c.hold, c.expected, c.cap, c.maxAttempts].every(units) && c.expected > 0n && c.maxAttempts > 0n &&
        (c.partial === null || (units(c.partial) && c.partial > 0n && c.partial < c.expected)) &&
        (c.residualOf === null || identity(c.residualOf));
    case "observe":
      return fields(c, ["kind", "attempt", "id", "fact"]) && identity(c.attempt) && identity(c.id) && validFact(c.fact);
    case "expose": return fields(c, ["kind", "attempt"]) && identity(c.attempt);
    case "revoke": return fields(c, ["kind", "resource"]) && identity(c.resource);
    case "restart": case "invalidate-journal": return fields(c, ["kind"]);
    default: return false;
  }
}

function projectOf(command) { return command.resources.find(r => r.startsWith("launch-")); }
function sourceOf(command) { return command.resources.find(r => !r.startsWith("launch-")); }

function planFor(command, prior, label, asset) {
  // The reference specifies a gross ceiling, not an exact fee/routing
  // manifest. The narrowed SUT path pins the ceiling as a *synthetic* gross
  // witness with a separate non-principal leg. Differences on unequal actual
  // gross are not exact-policy parity. No approved fee or provider formula.
  const project = projectOf(command), payer = sourceOf(command);
  if (command.resources.length !== 2 || !project || project === "launch-" || !payer || command.hold < command.expected)
    return null;
  // An operation has one synthetic payer and project across all milestones.
  const operation = prior.filter(p => p.command.operation === command.operation);
  if (operation.some(p => p.plan.project !== project || p.plan.request.account !== payer)) return null;
  const retry = operation.findLast(p => p.command.milestone === command.milestone);
  const leg = (index, to, amount) => ({ index, from: payer, to, amount, asset });
  const full = [leg("0", project + "-vault", command.expected)];
  if (command.hold !== command.expected) full.push(leg("1", project + "-nonprincipal", command.hold - command.expected));
  const plan = { ...label, id: command.attempt, project, step: "initial-funding", path: "dbc-damm-v2",
    binding: "synthetic-f4-oracle-policy", message: command.message,
    request: { grant: command.consent, operation: command.operation, account: payer, role: "owner", digest: "synthetic-f4-review-" + command.attempt,
      idempotencyKey: command.attempt, operationVersion: 0n, resources: [{ resource: JSON.stringify([payer, "simulation", "Q", 0]), version: 0n }] },
    full,
    // N04 supplies a separately specified synthetic failed fee (3); fixture
    // success and fee-only movements use this single labelled asset.
    failureFee: [leg("2", project + "-cost-sink", 3n)],
    ...(retry ? { retryOf: retry.plan.id } : {}),
    ...(command.partial === null ? {} : { partial: [leg("0", project + "-vault", command.partial)], fullMinimumLiquidity: command.expected }),
  };
  return { plan, command };
}

function witnessFor(command, record, label, asset, ref) {
  const fact = command.fact, plan = record.plan;
  // Timeout, expiry and null-history have no admitted witness/negative proof
  // port on this SUT. Do not turn them into invented chain observations.
  if (fact.kind === "progress" && fact.status !== "confirmed") return null;
  if (fact.kind === "proof" && !["chain-success", "chain-failure"].includes(fact.basis)) return null;
  const proof = fact.kind === "proof";
  const failed = proof && fact.basis === "chain-failure";
  const payer = plan.request.account;
  const observed = [];
  const covered = proof && units(fact.actual) && units(fact.delivered) && fact.actual >= fact.delivered;
  const complete = covered && fact.complete;
  const transfer = (index, to, amount) => ({ index, from: payer, to, asset, amount });
  if (failed) {
    // Actual is gross, including any contradictory delivery on rollback.
    if (covered) observed.push(transfer("2", plan.project + (fact.contradiction ? "-wrong-sink" : "-cost-sink"), fact.actual - fact.delivered));
    if (units(fact.delivered) && fact.delivered > 0n) {
      observed.push(transfer("0", plan.project + "-vault", fact.delivered));
    }
  } else if (proof && units(fact.delivered)) {
    observed.push(transfer("0", plan.project + (fact.contradiction ? "-wrong-recipient" : "-vault"), fact.delivered));
    if (covered && (fact.actual > fact.delivered || plan.full.length > 1))
      observed.push(transfer("1", plan.project + "-nonprincipal", fact.actual - fact.delivered));
  }
  // Derive the witness's independent synthetic account balances from its
  // explicit paired transfer facts, not the oracle's verdict/state. This does
  // not attest real history or an actual qualified balance provider.
  const deltas = new Map();
  for (const m of observed) {
    deltas.set(m.from, (deltas.get(m.from) ?? 0n) - m.amount);
    deltas.set(m.to, (deltas.get(m.to) ?? 0n) + m.amount);
  }
  const balances = [...deltas].map(([account, delta]) => ({ account, asset,
    opening: delta < 0n ? -delta : 0n, closing: delta < 0n ? 0n : delta }));
  return { ...label, ref, binding: proof && !fact.scopeMatches ? "other-binding" : plan.binding, message: plan.message,
    source: proof && !fact.qualified ? "unqualified-synthetic-hint" : "synthetic-independent-ledger", observedAt: 1n, slot: 1n,
    decoder: "synthetic-transfer-v1", requested: "finalized", tx: "mock-tx-" + plan.id, block: "mock-block-" + plan.id,
    commitment: proof && fact.finalized ? "finalized" : "confirmed", complete,
    // No independently specified pre-execution liquidity in this abstract
    // trace packet. Do not infer a SUT branch selector from observed delivery.
    branch: "full", preLiquidity: null,
    execution: proof ? failed ? "rolled-back" : "success" : "unknown", exposure: proof && fact.noFurtherEffect ? "closed" : "unknown",
    footprint: "transfers-only", movements: observed, balances,
  };
}

// Real evidence IDs are global, including later arrivals on other plans.
function deliveryRef(id, index, commands, observations) {
  let ref = id + "-delivery-" + index;
  let suffix = 0;
  while (ref.length > 512 || commands.some(c => c.kind === "observe" && c.id === ref) || observations.some(w => w.ref === ref))
    ref = "synthetic-delivery-" + index + "-" + suffix++;
  return ref;
}

/** Compare each prefix of the hand-entered reference trace with a real SUT
 * journal session. Catalog and review-port limits are reported explicitly. */
export async function compareTraceImplementation(input) {
  // Pin one trace across catalog compilation and asynchronous journal calls.
  if (!list(input) || !input.length) throw TypeError("invalid F4 trace");
  for (const [index, command] of input.entries()) {
    if (!validCommand(command)) throw TypeError("invalid F4 trace command at index " + index);
  }
  const commands = structuredClone(input);
  for (const command of commands) if (command.kind === "reserve") command.resources.sort();
  const { profile } = await import("../packages/frontier-gates/dist/src/profile.js");
  if (profile !== "test" || (process.env.BARK_FRONTIER_PROFILE ?? profile) !== "test")
    throw Error("F4 trace differential requires test profile");
  const { Journal } = await import("../packages/frontier-reconcile/dist/src/journal.synthetic.js");
  const { label } = await import("../packages/frontier-reconcile/dist/src/model.synthetic.js");
  const { asset, Store, proof } = await import("../packages/frontier-reconcile/dist/test/fixture.synthetic.js");
  class MeasuredStore extends Store {
    calls = [];
    reconcile(terminal) { this.calls.push(structuredClone(terminal)); super.reconcile(terminal); }
  }
  const records = [];
  const catalogRefusals = new Map();
  const revoked = new Set(), proofs = new Map();
  const authority = id => {
    const record = records.find(r => r.plan.id === id);
    return !!record && !record.command.resources.some(resource => revoked.has(resource));
  };
  // Static compiled fixture catalog: pin the first proposal per attempt.
  // Changed proposals under the same ID cannot share this reviewed fixture.
  for (const command of commands) {
    if (command.kind !== "reserve" || records.some(r => r.command.attempt === command.attempt) || catalogRefusals.has(command.attempt)) continue;
    const record = planFor(command, records, label, asset);
    if (!record) {
      catalogRefusals.set(command.attempt, { decision: "unavailable", reason: "abstract intent has no paired-transfer fixture representation" });
      continue;
    }
    if (records.some(r => r.plan.message === record.plan.message)) {
      // Verify the SUT really rejects the duplicate catalog identity rather
      // than filtering silently or inventing a fresh exact message identity.
      try { Journal.create({ plans: [...records.map(r => r.plan), record.plan], observations: [] }, new MeasuredStore(), authority); }
      catch (error) {
        if (!(error instanceof Error) || error.message !== "duplicate plan identity") throw error;
        catalogRefusals.set(command.attempt, { decision: "denied", reason: "SUT catalog: " + error.message }); continue;
      }
      throw Error("SUT duplicate-message catalog accepted; adapter requires a unique fixture identity");
    }
    records.push(record);
  }
  const observations = [], observationRefs = new Map(), observedContent = new Map();
  for (const [index, command] of commands.entries()) {
    if (command.kind !== "observe") continue;
    const record = records.find(r => r.plan.id === command.attempt);
    if (!record) continue;
    const evidenceKey = JSON.stringify([command.attempt, command.id]);
    const content = command.fact;
    const earlier = observedContent.get(evidenceKey) ?? [];
    let ref = earlier.find(row => isDeepStrictEqual(row.content, content))?.ref;
    let aliased = false;
    if (!ref) {
      // Same ref with different payload in one static catalog would deliver
      // both packets at the first lookup, violating the trace arrival order.
      // Preserve arrival with a separate fixture ref and report this facet.
      aliased = earlier.length > 0;
      ref = aliased ? deliveryRef(command.id, index, commands, observations) : command.id;
      const witness = witnessFor(command, record, label, asset, ref);
      if (!witness) continue;
      observations.push(witness);
      earlier.push({ content, ref }); observedContent.set(evidenceKey, earlier);
    } else aliased = ref !== command.id;
    observationRefs.set(index, { ref, aliased });
  }
  const store = new MeasuredStore();
  let journal = Journal.create({ plans: records.map(r => r.plan), observations }, store, authority, ref => proofs.get(ref));
  const transition = (record, guard) => {
    const p = record.plan;
    proofs.set("adapter-proof", { ...proof, project: p.project, binding: p.binding, path: p.path, guard, predecessor: journal.revision(),
      policy: { ...proof.policy, config: p.binding },
      funding: { ...proof.funding, consent: p.request.idempotencyKey } });
    return journal.transition(p.id, guard, "adapter-proof");
  };
  // Initial stage is a separately pinned synthetic validated launch for each
  // project, because the reference trace begins at effect admission.
  for (const project of sortSet(records.map(r => r.plan.project))) {
    const validated = transition(records.find(r => r.plan.project === project), "validateDraft");
    if (!validated.allowed) throw Error("SUT adapter failed validation setup");
  }
  let intact = true;
  let lastEntries = journal.checkpoint().entries;
  const prefixes = [];
  for (const [index, command] of commands.entries()) {
    const limitations = ["F4 fixture store does not enforce/expose original numeric cap, attempt count or durable hold amount",
      "generic milestone/resource abstraction mapped to initial funding and one synthetic payer/asset",
      "full paired-transfer gross pinned at input ceiling for this narrowed comparison; exact expected fee manifest absent",
      "no independently qualified partial-branch liquidity selector or residual-step packet in the abstract intent"];
    let decision = "unavailable", reason = null;
    const record = "attempt" in command ? records.find(r => r.plan.id === command.attempt) : null;
    const before = intact ? journal.checkpoint().entries : lastEntries;
    const postsBefore = store.posts.size;
    try {
      if (!intact) limitations.push("live authorizing journal unavailable after failed reconstruction");
      else if (command.kind === "reserve") {
        if (!record) {
          // Each pinned proposal has exactly one record or catalog refusal.
          ({ decision, reason } = catalogRefusals.get(command.attempt));
          if (decision === "unavailable") limitations.push(reason);
        }
        else if (!isDeepStrictEqual(command, record.command)) {
          limitations.push("changed proposal under a pinned catalog ID unavailable");
        } else {
          const granted = await journal.reserve(record.plan.id);
          decision = granted ? "reserved" : "duplicate";
          if (granted && journal.state(record.plan.project) === "validated") {
            const advanced = transition(record, "beginFunding");
            if (!advanced.allowed) { limitations.push("funding-start stage transition denied"); reason = advanced.reason ?? null; }
          }
        }
      } else if (command.kind === "expose") {
        if (!record) { decision = "denied"; reason = "no reviewed fixture plan"; }
        else { journal.expose(record.plan.id, "sign"); decision = "exposed"; }
      } else if (command.kind === "observe") {
        if (!record || !store.keys.has(record.plan.request.idempotencyKey)) { decision = "denied"; reason = "no durable SUT reservation"; }
        else {
          const fact = command.fact;
          const observed = observationRefs.get(index);
          if (fact.kind === "proof" && fact.basis === "no-dispatch") {
            if (fact.qualified && fact.scopeMatches && fact.complete && fact.noFurtherEffect && fact.actual === 0n && fact.delivered === 0n && !fact.contradiction) {
              journal.preventDispatch(record.plan.id);
              decision = store.posts.size > postsBefore ? "closed" : "duplicate";
            } else limitations.push("no-dispatch port lacks typed missing/contradictory proof-family packet");
          } else if (fact.kind === "proof" && fact.basis === "negative-history") {
            limitations.push("negative-history proof family unavailable");
          } else if (!observed) limitations.push("timeout/expiry/null progress observation has no SUT event port");
          else {
            if (observed.aliased) limitations.push("static catalog cannot deliver distinct payloads under same ID separately; unique fixture ref used");
            const outcome = journal.observe(record.plan.id, observed.ref).outcome;
            const after = journal.checkpoint().entries;
            const added = after.slice(before.length);
            if (added.some(row => row.phase === "quarantine")) decision = "incident";
            else if (store.posts.size > postsBefore) decision = "closed";
            else if (added.length === 0 && before.some(row => row.id === record.plan.id && row.phase === "observation" && row.witness.ref === observed.ref)) decision = "duplicate";
            else decision = "observed";
            if (["mismatch", "incident"].includes(outcome) && added.some(row => row.phase === "observation")) decision = "incident";
          }
        }
      } else if (command.kind === "restart") {
        journal = journal.restart(before); decision = "restarted";
      } else if (command.kind === "invalidate-journal") {
        // Simulate missing journal tail using the SUT recovery method. A
        // rejected reconstruction supplies no writer for subsequent commands.
        try { journal = journal.restart(before.slice(0, -1)); }
        catch (error) {
          if (!(error instanceof Error) || error.message !== "journal continuity failure") throw error;
          intact = false; reason = error.message; decision = "invalidated";
        }
        if (intact) { decision = "restarted"; limitations.push("SUT reconstruction unexpectedly accepted missing tail"); }
      } else if (command.kind === "revoke") {
        revoked.add(command.resource); decision = "revoked";
        limitations.push("authority revocation supplied via SUT callback, not a persisted journal event");
      }
    } catch (error) { decision = "denied"; reason = refusal(error); }
    if (intact) lastEntries = journal.checkpoint().entries;
    const attempts = records.filter(r => lastEntries.some(e => e.id === r.plan.id && e.phase === "intent")).map(r => {
      const p = r.plan;
      const entries = lastEntries.filter(e => e.id === p.id && e.phase !== "transition");
      const heldPhases = entries.filter(e => !["observation", "quarantine"].includes(e.phase)).map(e => e.phase);
      const terminal = store.posts.get(p.request.idempotencyKey);
      const posted = terminal ? terminal.reduce((sum, value) => sum + value, 0n) : null;
      const statuses = entries.filter(e => ["observation", "quarantine"].includes(e.phase));
      const outcome = intact ? journal.status(p.id).outcome :
        ["incident", "mismatch", "partial", "matched", "finalized-no-success", "finalized-unreconciled", "confirmed"].find(v => statuses.some(e => e.decision.outcome === v)) ??
        (heldPhases.includes("no-dispatch") ? "proven-no-dispatch" : "unresolved");
      const posting = store.calls.find(t => t.key === p.request.idempotencyKey);
      return { attempt: p.id, operation: p.request.operation, consent: p.request.grant, message: p.message, kind: "reserve",
        phase: posted !== null ? "closed" : heldPhases.includes("sign") ? "handoff-possible" : "reserved",
        resolution: mapOutcome(outcome), everExposed: heldPhases.includes("sign"),
        hold: unavailable("fixture port has no persisted hold units"), posted, posting: posting ?? null,
        milestone: p.step, resources: p.request.resources, reservedHold: unavailable("fixture port not a financial hold store"),
        cap: unavailable("fixture port no cap"), maxAttempts: unavailable("fixture port no attempt budget"),
        pairedManifest: p.full, partialManifest: p.partial ?? null, rawOutcome: outcome, phases: heldPhases,
        facts: statuses.map(e => ({ phase: e.phase, id: e.witness.ref, decision: e.decision, witness: e.witness })),
      };
    });
    prefixes.push({ decision, reason, attempts, intact, revokedResources: sortSet(revoked),
      // Observe actual effects on the store port; do not reconstruct its
      // monetary projection from the reference journal or claim a real fence.
      storeReservations: [...store.keys.keys()], storePosts: [...store.posts].map(([id, amounts]) => ({ id, amounts })),
      storeReconcileCalls: structuredClone(store.calls), quarantinedAttempts: sortSet([...store.quarantines]),
      frozenResources: sortSet(records.filter(r => store.quarantines.has(r.plan.request.idempotencyKey)).flatMap(r => r.command.resources)),
      consumedMilestones: unavailable("generic one-time milestone IDs not represented in this fixture port"), limitations });
  }
  return prefixes;
}
