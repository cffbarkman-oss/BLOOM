/**
 * Circuit breaker over a fixed list of endpoints: closed, open or half-open for each one.
 *
 * It only chooses which endpoint a read tries next. It never refuses one, so every endpoint
 * stays reachable.
 *
 * - Closed: the endpoint keeps its configured place. `failureThreshold` failures in a row open it.
 * - Open: the endpoint goes to the back of the order until `cooldownMs` has passed.
 * - Half-open: the cooldown is over. One read at a time tries it in its configured place, as a
 *   trial. Other reads still see it as open. An answer closes it. A failure opens it again.
 *
 * Pure: no network, timer or environment, and no clock except the `now` the caller supplies.
 * Endpoints are positions in the caller's list, so no URL or host ever reaches this module.
 */

export interface EndpointBreakerOptions {
  /** The caller's clock in milliseconds, ideally monotonic: `() => performance.now()`. */
  now: () => number;
  /** Failures in a row that open an endpoint. Default 3. */
  failureThreshold?: number;
  /** How long an open endpoint stays at the back. The default is 30000 ms. */
  cooldownMs?: number;
}

/**
 * What one attempt showed about its endpoint:
 * - `answered`: it gave a usable answer.
 * - `failed`: it is down, broken or rate limiting.
 * - `inconclusive`: its reply proves neither of the above, or it was never sent a request.
 * - `abandoned`: the attempt was cut short before any reply.
 */
export type EndpointVerdict = "answered" | "failed" | "inconclusive" | "abandoned";

export interface EndpointClaim {
  /** Position of the endpoint to try. */
  endpoint: number;
  /** Report how the attempt ended. Only the first report counts. */
  report(verdict: EndpointVerdict): void;
}

export interface EndpointBreaker {
  /**
   * Pick one of the `untried` positions, given in configured order, and claim it. The caller must
   * report every claim: an unreported trial keeps its endpoint at the back for good.
   */
  claim(untried: readonly number[]): EndpointClaim;
}

interface Circuit {
  /** When the current cooldown began, or null while closed. */
  openedAt: number | null;
  /** Failures in a row while closed. */
  failures: number;
  trialRunning: boolean;
}

function checkPositive(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(name + " must be a positive integer");
}

/**
 * Build a breaker for `endpointCount` endpoints, all closed. A bad `now` throws a `TypeError` here
 * and a bad threshold or cooldown a `RangeError`, so neither can surface later in a read.
 */
export function createEndpointBreaker(endpointCount: number, options: EndpointBreakerOptions): EndpointBreaker {
  if (typeof options !== "object" || options === null) throw new TypeError("breaker must be an object");
  const { now, failureThreshold = 3, cooldownMs = 30_000 } = options;
  if (typeof now !== "function") throw new TypeError("breaker.now must be a function");
  checkPositive("breaker.failureThreshold", failureThreshold);
  checkPositive("breaker.cooldownMs", cooldownMs);

  // The order is only a hint, so a clock that breaks later must not break a read: it reads as NaN.
  const readNow = (): number => {
    try {
      const at: unknown = Reflect.apply(now, options, []);
      return typeof at === "number" ? at : Number.NaN;
    } catch {
      return Number.NaN;
    }
  };
  if (!Number.isFinite(readNow())) throw new TypeError("breaker.now must return a finite number");

  const newCircuit = (openedAt: number | null): Circuit => ({ openedAt, failures: 0, trialRunning: false });
  const circuits = Array.from({ length: endpointCount }, () => newCircuit(null));

  /** Closed, or half-open with no trial running. */
  const isPreferred = ({ openedAt, trialRunning }: Circuit, at: number): boolean => {
    if (openedAt === null) return true;
    const waited = at - openedAt;
    // A clock that stepped back or gave NaN ends the cooldown, so no endpoint is ever stranded.
    const coolingDown = waited >= 0 && waited < cooldownMs;
    return !coolingDown && !trialRunning;
  };

  const claim = (untried: readonly number[]): EndpointClaim => {
    const at = readNow();
    const preferred = untried.find((position) => {
      const candidate = circuits[position];
      return candidate !== undefined && isPreferred(candidate, at);
    });
    // Nothing preferred: every endpoint left is open, so take them in configured order.
    const endpoint = preferred ?? untried[0];
    const circuit = endpoint === undefined ? undefined : circuits[endpoint];
    if (endpoint === undefined || circuit === undefined) throw new RangeError("no known endpoint to claim");
    const trial = preferred !== undefined && circuit.openedAt !== null;
    if (trial) circuit.trialRunning = true;

    let reported = false;
    const report = (verdict: EndpointVerdict): void => {
      if (reported) return;
      reported = true;
      // Opening and closing replace the circuit. A result from before that change is old news.
      if (circuits[endpoint] !== circuit) return;
      if (trial) circuit.trialRunning = false;
      if (verdict === "answered") {
        if (circuit.openedAt === null) circuit.failures = 0;
        else circuits[endpoint] = newCircuit(null);
      } else if (verdict === "failed") {
        if (circuit.openedAt !== null) {
          // A failed trial or last resort is fresh proof, so the cooldown starts over.
          circuit.openedAt = readNow();
        } else {
          circuit.failures += 1;
          if (circuit.failures >= failureThreshold) circuits[endpoint] = newCircuit(readNow());
        }
      } else if (verdict === "abandoned" && trial) {
        // No reply is no recovery. Without a new cooldown, a hung endpoint would be first in line
        // for every read of a caller that keeps cancelling the trial.
        circuit.openedAt = readNow();
      }
    };
    return { endpoint, report };
  };

  return { claim };
}
