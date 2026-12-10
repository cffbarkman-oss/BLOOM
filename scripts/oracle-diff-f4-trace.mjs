// Test-profile, offline adapter for the actual F4 Journal and its existing
// synthetic F3 port fixture. It measures that port, not a qualified store.
const mapOutcome = outcome => ({
  unresolved: "unresolved", confirmed: "unresolved", "finalized-unreconciled": "unresolved",
  matched: "matched-success", partial: "matched-partial", mismatch: "mismatched", incident: "mismatched",
  "proven-no-dispatch": "proven-no-dispatch", "finalized-no-success": "finalized-no-success",
})[outcome] ?? "unavailable";
const key = value => JSON.stringify(value, (_field, v) => typeof v === "bigint" ? { bigint: v.toString() } : v);
const same = (a, b) => key(a) === key(b);
const errorReason = error => error instanceof Error ? error.message : String(error);
// Do not normalize unknown programming/adapter failures into a refusal that
// could masquerade as classification agreement. These are explicit SUT
// check() reasons on the exercised synthetic journal surface.
const refusal = error => {
  const reason = errorReason(error);
  if (!(error instanceof Error) || !["shared effect fence", "authority unavailable", "funding prerequisite",
    "authority changed", "exposure cannot be excluded", "exposure fenced", "stage fenced",
    "exposure requires original live session", "missing reservation"].includes(reason)) throw error;
  return reason;
};
const unavailable = reason => ({ unavailable: reason });
const units = value => typeof value === "bigint" && value >= 0n;
const sortSet = values => [...new Set(values)].sort();

function projectOf(command) { return command.resources.find(r => r.startsWith("launch-")); }
function sourceOf(command) { return command.resources.find(r => !r.startsWith("launch-")); }

function planFor(command, prior, label, asset) {
  // The reference specifies a gross ceiling, not an exact fee/routing
  // manifest. The narrowed SUT path pins the ceiling as a *synthetic* gross
  // witness with a separate non-principal leg. Differences on unequal actual
  // gross are not exact-policy parity. No approved fee or provider formula.
  const project = projectOf(command), payer = sourceOf(command);
  if (!project || !payer || !units(command.hold) || !units(command.expected) || command.hold < command.expected)
    throw Error("abstract intent has no paired-transfer fixture representation");
  const leg = (index, to, amount) => ({ index, from: payer, to, amount, asset });
  const full = [leg("0", project + "-vault", command.expected)];
  if (command.hold !== command.expected) full.push(leg("1", project + "-nonprincipal", command.hold - command.expected));
  const retry = prior.findLast(p => p.command.operation === command.operation && p.command.milestone === command.milestone);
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
  let complete = proof && fact.complete && units(fact.actual) && units(fact.delivered);
  const transfer = (index, to, amount) => ({ index, from: payer, to, asset, amount });
  if (proof && failed && units(fact.actual)) {
    observed.push(transfer("2", plan.project + (fact.contradiction ? "-wrong-sink" : "-cost-sink"), fact.actual));
    if (units(fact.delivered) && fact.delivered > 0n) {
      observed.push(transfer("0", plan.project + "-vault", fact.delivered));
    }
  } else if (proof && units(fact.delivered)) {
    observed.push(transfer("0", plan.project + (fact.contradiction ? "-wrong-recipient" : "-vault"), fact.delivered));
    if (units(fact.actual) && fact.actual >= fact.delivered) {
      if (fact.actual > fact.delivered || plan.full.length > 1)
        observed.push(transfer("1", plan.project + "-nonprincipal", fact.actual - fact.delivered));
    } else complete = false;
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

/** Compare each prefix of the hand-entered reference trace with a real SUT
 * journal session. Catalog and review-port limits are reported explicitly. */
export async function compareTraceImplementation(commands) {
  const { profile } = await import("../packages/frontier-gates/dist/src/profile.js");
  if (profile !== "test") throw Error("F4 trace differential requires test profile");
  const { Journal } = await import("../packages/frontier-reconcile/dist/src/journal.synthetic.js");
  const { label } = await import("../packages/frontier-reconcile/dist/src/model.synthetic.js");
  const { asset, Store, proof } = await import("../packages/frontier-reconcile/dist/test/fixture.synthetic.js");
  class MeasuredStore extends Store {
    calls = [];
    reconcile(terminal) { this.calls.push(structuredClone(terminal)); super.reconcile(terminal); }
  }
  const records = [];
  const catalogRefusals = new Map();
  // Static compiled fixture catalog: pin the first proposal per attempt.
  // Changed proposals under the same ID cannot share this reviewed fixture.
  for (const command of commands) {
    if (command.kind !== "reserve" || records.some(r => r.command.attempt === command.attempt) || catalogRefusals.has(command.attempt)) continue;
    let record;
    try { record = planFor(command, records, label, asset); }
    catch (error) {
      if (errorReason(error) !== "abstract intent has no paired-transfer fixture representation") throw error;
      catalogRefusals.set(command.attempt, errorReason(error)); continue;
    }
    if (records.some(r => r.plan.message === record.plan.message)) {
      // Verify the SUT really rejects the duplicate catalog identity rather
      // than filtering silently or inventing a fresh exact message identity.
      try { Journal.create({ plans: [...records.map(r => r.plan), record.plan], observations: [] }, new MeasuredStore(), () => true); }
      catch (error) {
        if (errorReason(error) !== "duplicate plan identity") throw error;
        catalogRefusals.set(command.attempt, "SUT catalog: " + errorReason(error)); continue;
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
    const identity = key([command.attempt, command.id]);
    const content = key(command.fact);
    const earlier = observedContent.get(identity) ?? [];
    let ref = earlier.find(row => row.content === content)?.ref;
    let aliased = false;
    if (!ref) {
      // Same ref with different payload in one static catalog would deliver
      // both packets at the first lookup, violating the trace arrival order.
      // Preserve arrival with a separate fixture ref and report this facet.
      aliased = earlier.length > 0;
      ref = aliased ? command.id + "-delivery-" + index : command.id;
      const witness = witnessFor(command, record, label, asset, ref);
      if (!witness) continue;
      observations.push(witness);
      earlier.push({ content, ref }); observedContent.set(identity, earlier);
    } else aliased = ref !== command.id;
    observationRefs.set(index, { ref, aliased });
  }
  const store = new MeasuredStore();
  const revoked = new Set(), proofs = new Map();
  const authority = id => {
    const record = records.find(r => r.plan.id === id);
    return !!record && !record.command.resources.some(resource => revoked.has(resource));
  };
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
          reason = catalogRefusals.get(command.attempt) ?? "no exact fixture proposal";
          if (reason.startsWith("SUT catalog:")) decision = "denied";
          else limitations.push(reason);
        }
        else if (!same(command, record.command)) {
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
          if (errorReason(error) !== "journal continuity failure") throw error;
          intact = false; reason = errorReason(error); decision = "invalidated";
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
