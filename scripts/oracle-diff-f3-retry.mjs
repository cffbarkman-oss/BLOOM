// Offline synthetic comparison adapter. No signer, send, RPC, or runtime activation.
const unavailable = (reason, details = null) => ({ unavailable: reason, details });

async function modules() {
  const { profile } = await import("../packages/frontier-gates/dist/src/profile.js");
  if (profile !== "test") throw new Error("synthetic Table D differential requires test profile");
  const store = await import("../packages/frontier-fees/dist/src/store.js");
  const fixtures = await import("../packages/frontier-fees/dist/test/fixtures.synthetic.js");
  const quote = await import("../packages/frontier-fees/dist/src/quote.js");
  return { ...store, ...quote, fixtures };
}

// The fixture accepts unsigned base units. Keep intermediate sums wider than u64.
const u64Max = (1n << 64n) - 1n;
const isUnit = n => typeof n === "bigint" && n >= 0n && n <= u64Max;
const isLabel = value => typeof value === "string" && value.trim().length > 0;
const isDataField = (value, key) => {
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field?.enumerable && Object.hasOwn(field, "value");
};
// Only plain data may reach Object.entries, fixture defaults and array reductions.
const isRecord = value => value !== null && typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
  Reflect.ownKeys(value).every(key => typeof key === "string" && isDataField(value, key));
function isList(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
  const keys = Reflect.ownKeys(value);
  return keys.length === value.length + 1 && keys.at(-1) === "length" &&
    keys.slice(0, -1).every((key, index) => key === String(index) && isDataField(value, key));
}
const isVector = value => isRecord(value) && Object.keys(value).length > 0 &&
  Object.entries(value).every(([key, n]) => isLabel(key) && isUnit(n));
const sameCells = (a, b) => Object.keys(a).length === Object.keys(b).length &&
  Object.keys(a).every(key => Object.hasOwn(b, key));

function implementationBound(input, fitsBudget) {
  if (!isRecord(input)) return unavailable("complete retry vectors required by scalar adapter");
  const { maximum, cumulative, held, candidate, attemptsUsed, maxAttempts, unresolved } = input;
  // fitsBudget is strictly single-cell arithmetic, not a completeness,
  // attempt-count, or unresolved-operation qualification function.
  if (![maximum, cumulative, held, candidate].every(isVector)) return unavailable("complete retry vectors required by scalar adapter");
  if (![cumulative, held, candidate].every(vector => sameCells(maximum, vector))) {
    return unavailable("unlisted cells have no scalar retry-bound representation");
  }
  if (typeof attemptsUsed !== "bigint" || attemptsUsed < 0n || typeof maxAttempts !== "bigint" || maxAttempts <= 0n ||
      (unresolved !== null && typeof unresolved !== "boolean")) return unavailable("invalid retry counters or fence");
  const scalarFits = Object.keys(maximum).every(key => fitsBudget(maximum[key], cumulative[key], held[key], candidate[key]));
  if (unresolved !== false || Object.values(held).some(n => n > 0n) || attemptsUsed >= maxAttempts) {
    return unavailable("fitsBudget has no operation-fence or ordinal inputs", { scalarFits });
  }
  return scalarFits ? "fits" : "over-bound";
}

function sharedArithmetic(input, fitsBudget) {
  if (!isUnit(input.maximum) || !isUnit(input.candidate) ||
      !isList(input.existing) || !input.existing.every(isUnit)) return unavailable("unknown shared resource input");
  // Compare the documented resource-cell arithmetic for both labelled
  // resources, not sponsor authorization or multi-payer qualification.
  return fitsBudget(input.maximum, 0n, input.existing.reduce((sum, amount) => sum + amount, 0n), input.candidate);
}

const lastSecond = BigInt(Number.MAX_SAFE_INTEGER);
const isSecond = value => typeof value === "bigint" && value >= 0n && value <= lastSecond;
function legacySecond(value) {
  if (value === null) return null;
  if (!isSecond(value)) throw new RangeError("clock probe not exactly representable");
  return Number(value);
}

async function implementationClock(input, { fixtures }) {
  if (!isRecord(input) || !isUnit(input.lastValidHeight) || (input.height !== null && !isUnit(input.height)) ||
      ![input.hashValid, input.clockTrusted, input.generationCurrent].every(v => v === null || typeof v === "boolean")) {
    return unavailable("invalid clock probe");
  }
  if (![input.issue, input.grant, input.quoteExpiry, input.operationExpiry, input.evidenceExpiry,
    input.sheetExpiry, input.consentExpiry, input.authorityExpiry].every(isSecond) ||
      (input.now !== null && !isSecond(input.now))) {
    return unavailable("invalid clock probe");
  }
  // The existing synthetic scope does not encode an independent authority
  // expiry. The other expiry, height and hash fields have explicit bindings.
  if (input.authorityExpiry < input.consentExpiry || (input.now !== null && input.now >= input.authorityExpiry)) {
    return unavailable("independent authority expiry is not represented in synthetic review scope");
  }
  const { grant, reviewQuote, request, InMemorySerializableStore } = fixtures;
  const base = grant("clock-probe");
  const original = base.review;
  const review = reviewQuote({
    ...original.quote,
    expiry: {
      expiresAt: legacySecond(input.quoteExpiry),
      freshness: { quotedAt: legacySecond(input.issue), lastValidBlockHeight: input.lastValidHeight },
    },
  }, {
    ...original.scope, operationExpiry: legacySecond(input.operationExpiry),
    evidenceExpiry: legacySecond(input.evidenceExpiry), sheetExpiry: legacySecond(input.sheetExpiry),
  }, { ...original.terms, sheetExpiry: legacySecond(input.sheetExpiry) });
  const g = { ...base, review, grantedAt: legacySecond(input.grant), expires: legacySecond(input.consentExpiry) };
  try {
    const db = new InMemorySerializableStore([g], g.review.caps, () => ({
      now: legacySecond(input.now), height: input.height, validHash: input.hashValid,
      trusted: input.clockTrusted, generation: input.generationCurrent ? 1n : 2n,
    }));
    return (await db.commitReservation(request(g))).kind === "committed";
  } catch (error) {
    // Restrict expected clock refusals to the store's explicit reasons.
    if (error instanceof RangeError && /invalid stored grant|review expired or stale|untrusted clock or rollback/.test(error.message)) return false;
    throw error;
  }
}

function journalState(db, decision, resources, unavailableFacets) {
  const projection = db.projection("op");
  const history = db.history();
  const reservations = history.filter(row => row.type === "reserve");
  const terminals = history.filter(row => row.type === "terminal");
  const amountMap = rows => {
    const totals = Object.fromEntries(Object.keys(resources).map(asset => [asset, 0n]));
    const lookup = Object.fromEntries(Object.entries(resources).map(([asset, id]) => [id, asset]));
    for (const row of rows) {
      const asset = lookup[row.resource] ?? row.resource;
      totals[asset] = (totals[asset] ?? 0n) + row.units;
    }
    return totals;
  };
  const frozen = history.some(row => row.type === "conflict" || row.type === "quarantine") ||
    terminals.some(row => row.outcome === "incident");
  const operation = frozen ? "frozen" : terminals.some(row => row.outcome === "success") ? "satisfied" :
    terminals.some(row => row.outcome === "partial") ? "continuation-required" : "open";
  return {
    decision,
    attemptsUsed: projection.ordinal,
    cumulative: amountMap(projection.spent),
    held: amountMap(projection.holds),
    consumedConsents: reservations.map(row => row.grant),
    attempts: reservations.map(row => {
      const terminal = terminals.find(t => t.key === row.idempotencyKey);
      return {
        ordinal: row.ordinal, consent: row.grant, request: row.idempotencyKey,
        status: terminal?.outcome ?? "reserved",
        // Reservation establishes H, but no exposure/delivery marker or
        // receipt identity is stored in this version of the synthetic journal.
        fence: null,
        terminalReceipt: null,
      };
    }),
    journalCardinality: projection.version,
    operation,
    unavailableFacets,
  };
}

function fitsFixture(event, maximum) {
  if (!isRecord(event)) return false;
  switch (event.kind) {
    case "reserve":
      // The fixture needs positive net X after rounding and a 10 G message fee.
      return isLabel(event.request) && isLabel(event.consent) &&
        (event.partialMinimum === null || isUnit(event.partialMinimum)) &&
        isVector(event.candidate) && sameCells(event.candidate, maximum) &&
        event.candidate.X >= 2n && event.candidate.X <= maximum.X &&
        event.candidate.G >= 10n && event.candidate.G <= maximum.G;
    case "observe":
      if (event.observation === "reserve-return") return isVector(event.recovered) && sameCells(event.recovered, maximum);
      return ["possible-handoff", "lost-response", "timeout", "status-null", "confirmed",
        "cancelled", "expired", "finalized-incomplete"].includes(event.observation);
    case "terminal":
      return isLabel(event.receipt) && isUnit(event.ordinal) && event.ordinal > 0n &&
        ["failed", "success", "partial", "no-effect"].includes(event.outcome) &&
        typeof event.evidenceComplete === "boolean" && typeof event.noDispatchFence === "boolean" &&
        (event.partialReceipt === null || isUnit(event.partialReceipt)) &&
        (event.actual === null || isVector(event.actual));
    default: return false;
  }
}

async function implementationTrace(input, { fixtures, resource }) {
  // These fixed Table D traces have explicitly known X/G cells, one
  // payer and two attempts. The supplied fixture creates synthetic reviews
  // with precisely those terms. Refuse other shapes rather than defaulting.
  if (!isRecord(input) || input.maxAttempts !== 2n || !isVector(input.maximum) ||
      !sameCells(input.maximum, { X: 0n, G: 0n }) || input.maximum.G !== 50n ||
      !isList(input.events) || !input.events.every(event => fitsFixture(event, input.maximum))) {
    return unavailable("trace is outside synthetic fixture shape");
  }
  const { grant, request, clock, fixture, InMemorySerializableStore } = fixtures;
  const reserves = input.events.filter(event => event.kind === "reserve");
  const byConsent = new Map();
  const createGrant = event => grant(event.consent, "op", event.candidate.X, event.candidate.G, input.maximum.X);
  for (const event of reserves) if (!byConsent.has(event.consent)) byConsent.set(event.consent, createGrant(event));
  if (byConsent.size === 0) return unavailable("no synthetic review available");
  const grants = [...byConsent.values()];
  const assets = { X: { chain: "synthetic-chain", assetId: "X", decimals: 0 },
    G: { chain: "synthetic-chain", assetId: "G", decimals: 0 } };
  const resources = Object.fromEntries(Object.entries(assets).map(([asset, id]) => [asset, resource("payer", id)]));
  // Use a fresh, explicitly synthetic balance vector. The immutable retry
  // caps come from the input and constrain every attempt.
  const db = new InMemorySerializableStore(grants, grants[0].review.caps, clock);
  const requestByKey = new Map();
  const rows = [];
  for (const event of input.events) {
    const missing = ["exposure-fence", "terminal-receipt-identity"];
    let decision;
    const projection = db.projection("op");
    if (event.kind === "reserve") {
      const key = event.request;
      const g = createGrant(event);
      const prior = requestByKey.get(key);
      const r = { ...request(g, projection.version), idempotencyKey: key };
      if (prior) {
        if (prior.partialMinimum !== event.partialMinimum) return unavailable("unrepresentable partial minimum change");
        // Even a refused request must retain its original reviewed version.
        // A changed proposal still carries its own digest.
        r.operationVersion = prior.request.operationVersion;
        r.resources = prior.request.resources;
      } else requestByKey.set(key, { request: r, partialMinimum: event.partialMinimum });
      if (event.partialMinimum !== null) missing.push("reviewed-partial-minimum");
      try {
        const result = await db.commitReservation(r);
        decision = result.kind === "committed" ? "reserved" : "duplicate-status";
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        const reason = error.message;
        if (reason === "idempotency conflict") decision = "idempotency-conflict";
        else if (reason === "grant unavailable") decision = "consumed-consent";
        else if (reason === "gross retry cap") decision = "over-bound";
        else if (reason === "insufficient shared funds") decision = "over-bound";
        else if (reason === "operation fenced") {
          // The store's error is generic. Keep its actual reason rather
          // than assigning a guessed more specific oracle reason.
          decision = "operation-fenced";
        } else decision = "refused: " + reason;
      }
    } else if (event.kind === "observe") {
      // No observation-event transition port on this store. In particular
      // local cancellation/expiry cannot qualify F4 terminal knowledge.
      missing.push("observation-transition:" + event.observation);
      decision = null;
    } else if (event.kind === "terminal") {
      const reservation = db.history().find(row => row.type === "reserve" && row.ordinal === event.ordinal);
      const binding = reservation && requestByKey.get(reservation.idempotencyKey);
      // The store keys terminals by request. One synthetic receipt label
      // cannot settle two attempts.
      const reused = [...requestByKey.values()].some(other => other !== binding && other.terminal?.receipt === event.receipt);
      if (!binding || reused || event.actual === null || !event.evidenceComplete ||
          (event.outcome === "no-effect" && !event.noDispatchFence)) {
        // Do not invent qualified terminal evidence for the F4 port.
        missing.push("terminal-evidence-qualification");
        decision = null;
      } else {
        if (event.outcome === "partial") missing.push("recipient-minimum-attribution");
        if (event.outcome === "no-effect") missing.push("authoritative-no-dispatch-proof");
        // Debit records are unordered. The store compares ordered arrays on replay.
        const cells = Object.keys(event.actual).sort();
        const actuals = cells.map(asset => ({
          resource: Object.hasOwn(resources, asset) ? resources[asset] :
            resource("payer", { chain: "synthetic-chain", assetId: asset, decimals: 0 }),
          units: event.actual[asset],
        }));
        if (cells.some(asset => !Object.hasOwn(resources, asset))) {
          missing.push("unlisted-cell-identity-projection");
        }
        // Forward the observed outcome, not an oracle-derived incident
        // classification. Table D requires F4 to qualify actual breach/
        // partial before this port, so the classification gap stays visible.
        const terminal = { ...fixture, type: "terminal", operation: "op", key: reservation.idempotencyKey,
          outcome: event.outcome, actual: actuals };
        const prior = db.history().find(row => row.type === "terminal" && row.key === terminal.key);
        try {
          db.reconcile(terminal);
          // The store compares only outcome and amounts on replay.
          // Changed evidence makes an exact duplicate unprovable.
          if (prior && (binding.terminal.receipt !== event.receipt ||
              binding.terminal.partialReceipt !== event.partialReceipt ||
              binding.terminal.noDispatchFence !== event.noDispatchFence)) {
            return unavailable("unrepresentable terminal evidence change");
          }
          if (!prior) binding.terminal = event;
          decision = prior ? "duplicate-receipt" : "terminal-accounted";
        } catch (error) {
          if (error instanceof Error && error.message === "conflicting terminal") decision = "receipt-conflict";
          else if (error instanceof RangeError) decision = "refused: " + error.message;
          else throw error;
        }
      }
    } else throw new Error("unknown trace event");
    rows.push(journalState(db, decision, resources, missing));
  }
  return rows;
}

export async function evaluateImplementationRetry(input) {
  const deps = await modules();
  if (!isRecord(input)) throw new Error("unknown Table D input");
  switch (input.kind) {
    case "bound": return implementationBound(input.bound, deps.fitsBudget);
    case "shared": return sharedArithmetic(input, deps.fitsBudget);
    case "clock": return implementationClock(input.clock, deps);
    case "trace": return implementationTrace(input.trace, deps);
    default: throw new Error("unknown Table D input");
  }
}
