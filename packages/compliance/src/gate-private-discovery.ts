/**
 * The public view of a nested response, for review gate G10 (eligibility and compliance).
 *
 * PrivacyRequests exports a subject's own data to that subject. This is the other
 * direction: what anyone may see. The shapes below name every public field at every
 * level. Only named fields are read, so a new private field stays out until someone
 * adds it here.
 *
 * Three rules, the same at every level:
 * - A field without a name here is withheld. It is counted, and its value is never read.
 * - A named field with a value that does not fit refuses the whole view. So private data
 *   cannot travel inside a public name, and a gap never looks like an answer.
 * - A record that carries a `visibility` other than "public" refuses the whole view. To
 *   withhold only that marker would publish what it protects.
 *
 * A view is not permission. The caller keeps its requireReconCompliance check for the
 * operation, and visibility stays with the service that made the response.
 */
import { types } from "node:util";

type Fields = Readonly<Record<string, Shape>>;
type Closed = string | boolean | null;
type Shape =
  | { readonly is: "text" | "number" | "units" | "flag" }
  | { readonly is: "one"; readonly of: readonly Closed[] }
  | { readonly is: "missing-or"; readonly missing: null | "unknown"; readonly of: Shape }
  | { readonly is: "list"; readonly of: Shape }
  | { readonly is: "record"; readonly must: Fields; readonly may: Fields }
  | { readonly is: "by"; readonly tag: string; readonly cases: Readonly<Record<string, Fields>> };

/** A shape, plus the type of the value it lets through. `body` exists for the compiler only. */
type Public<T> = Shape & { readonly body?: T };
type BodyOf<S> = S extends { readonly body?: infer T } ? T : never;
type BodyFields<M, O> = { readonly [K in keyof M]: BodyOf<M[K]> } & { readonly [K in keyof O]?: BodyOf<O[K]> };

const text: Public<string> = { is: "text" };
/** Finite. NaN and the infinities would silently become null in JSON. */
const number: Public<number> = { is: "number" };
/** An exact whole number as a decimal string. A JS number could already have lost digits. */
const units: Public<string> = { is: "units" };
const flag: Public<boolean> = { is: "flag" };
/** A closed set, for each word that states a verdict, a listing decision or a label. */
const one = <const C extends readonly Closed[]>(...of: C): Public<C[number]> => ({ is: "one", of });
const orNull = <T>(of: Public<T>): Public<T | null> => ({ is: "missing-or", missing: null, of });
const orUnknown = <T>(of: Public<T>): Public<T | "unknown"> => ({ is: "missing-or", missing: "unknown", of });
const list = <T>(of: Public<T>): Public<readonly T[]> => ({ is: "list", of });
const record = <M extends Fields, O extends Fields = Record<never, never>>(must: M, may?: O): Public<BodyFields<M, O>> =>
  ({ is: "record", must, may: may ?? {} });
/** A record whose tag field decides which other fields it has. The tag is added to each case. */
const by = <G extends string, C extends Readonly<Record<string, Fields>>>(tag: G, cases: C): Public<{
  [K in keyof C]: BodyFields<C[K], unknown> & { readonly [P in G]: K }
}[keyof C]> => ({
  is: "by", tag, cases: Object.fromEntries(Object.entries(cases).map(([name, fields]) => [name, { ...fields, [tag]: one(name) }])),
});

const coverage = record({ examined: orNull(number), total: orNull(number) });
/** The bounded method card that the R2 marketplace view already shows. */
const card = record({
  detector: text, labels: record({ total: number, rug: number, unclear: number, survivor: number }),
  heldOutValidated: one(false), calibrationReference: one(null), caveats: list(text),
});
const provenance = {
  kind: one("fact", "interpretation", "risk"), source: orNull(text), observedAt: orNull(number), method: text, coverage,
  modelCard: orNull(card),
};
const confidence = by("basis", { "source-reported": { score: number }, heuristic: { level: one("low", "medium", "high") } });
const absent = { ...provenance, value: one(null), confidence: one(null) };
type Confidence = BodyOf<typeof confidence>;
/**
 * An observation with its provenance. A missing one has no value and no confidence, so it
 * can neither carry data nor pass for an answer. A prediction is not a marketplace observation.
 */
const evidence = <T>(value: Public<T>): Public<BodyFields<typeof provenance, unknown> & (
  | { readonly state: "observed"; readonly value: T; readonly confidence: Confidence | null }
  | { readonly state: "unknown" | "unavailable"; readonly value: null; readonly confidence: null }
)> => by("state", {
  observed: { ...provenance, value, confidence: orNull(confidence) }, unknown: absent, unavailable: absent,
}) as Shape;

const commitment = one("confirmed", "finalized");
const age = record({
  observedAt: orNull(number), asOf: orNull(number), ageSeconds: orNull(number), limitSeconds: orNull(number),
  freshness: one("unknown", "fresh", "stale"),
});
/** The public side of a listing decision, without the actor. Discovery shows listed projects only. */
const listing = record({
  status: one("listed"),
  admission: record({
    state: one("admitted", "pending", "refused"),
    reason: one("bark-origin-observed", "external-origin-observed", "origin-not-established", "configured-policy"),
    evidenceReferences: list(record({ id: text, source: text, observedAt: text })),
  }),
  originState: one("unknown", "unavailable", "observed"),
  delistReason: one(null),
  history: list(record({
    action: one("admission", "delist"), at: text,
    reason: one("bark-origin-observed", "external-origin-observed", "origin-not-established", "configured-policy",
      "owner-request", "listing-policy", "source-unavailable", "administrative"),
    status: one("listed", "pending", "refused", "delisted"),
  })),
});
const stream = record({
  chain: text, commitment, window: record({ from: number, to: number }), coverage: one("partial"),
  gaps: list(record({
    from: number, to: number, status: one("unknown"), coverage: one("unknown"),
    source: one(null), observedAt: one(null), evidence: one(null), commitment,
  })),
  missingSlots: number,
});

const attribution = {
  statement: one("creator-statement", "user-statement"), endorsement: one("not-implied"),
  // An observed verification refuses the view. Community replay refuses it too, and the R1 and
  // R2 community views never show one.
  verification: record({ state: one("unknown", "unavailable") }),
};
const post = {
  id: text, projectId: text, createdAt: number,
  content: list(record({ kind: one("text", "strong", "emphasis", "code", "link"), text })),
  attribution: by("origin", { bark: attribution, x: { ...attribution, post: record({ postId: text, claimedHandle: text }) } }),
};

const SURFACES = {
  /** MarketService.discovery and MarketService.search. `address` is the token, never a holder. */
  marketplace: record({
    query: text, sort: text, ordering: list(text), rankingInputs: list(text), total: number,
    state: one("observed", "unknown"), coverage,
    results: list(record({
      id: text, name: evidence(text), symbol: evidence(text), address: evidence(record({ chain: text, address: text })),
      rankingInputs: record({
        recency: evidence(number), volume: evidence(number), holders: evidence(number), graduationProgress: evidence(number),
      }),
      match: text, listing: evidence(listing), commitment, stage: evidence(text), group: text,
      streamCoverage: evidence(stream), projectionAge: age,
      fieldAges: record({
        name: age, symbol: age, address: age, stage: age,
        rankingInputs: record({ recency: age, volume: age, holders: age, graduationProgress: age }),
      }),
    })),
  }),
  /**
   * PortfolioStore.view and its recorded snapshots. This view is not anonymous. Holders are
   * public on chain, so the list of held mints, and each change to it between views, can
   * still identify the wallet. Do not publish it before a sharing policy is approved (Q14).
   *
   * It withholds what points to the wallet directly: the address, the tracking id, each
   * amount and value, and the time and source of an amount. One exact amount or second can
   * be enough on its own. `freshness` still says when an amount is unknown or stale.
   */
  portfolio: record({
    synthetic: one(true), indicative: one(true), chain: text, asOf: number, coverage: one("partial", "unknown"),
    quoteMint: text, quoteDecimals: number, excludedCount: number,
    holdings: list(record({
      synthetic: one(true), indicative: one(true), mint: text, decimals: orUnknown(number),
      price: orUnknown(record({
        synthetic: one(true), indicative: one(true), source: text, observedAt: number, stale: flag,
        numerator: units, denominator: units,
      })),
    })),
  }, {
    freshness: record({
      level: one("unknown", "partial", "stale", "current"), reasons: list(text), asOf: number, maxAgeSeconds: number,
    }),
    conflicts: list(record({ synthetic: one(true), mint: text, fact: one("amount", "decimals", "price") })),
  }),
  /**
   * CommunityQueries.announcements and chat. `authorId` names an account, so it is withheld
   * and the author shows only as a role. A link keeps its label but not its target, as in
   * the R1 and R2 community views.
   */
  publication: record({
    items: list(by("kind", { announcement: { ...post, authorRole: one("creator") }, chat: post })),
  }, { nextCursor: text }),
};

export type PublicSurface = keyof typeof SURFACES;

/** The public body of one surface. */
export type PublicBody<S extends PublicSurface> = BodyOf<typeof SURFACES[S]>;

export interface PublicView<S extends PublicSurface> {
  /** A deeply frozen copy. It shares nothing with the input. */
  readonly body: PublicBody<S>;
  /**
   * How many fields were left out, for the host's own log. It is only a count, because an
   * unknown name can itself be private, such as a wallet address used as a key.
   */
  readonly withheld: number;
}

export type PublicViewRefusal =
  /** A public field is absent. */
  | "missing-field"
  /** The value does not fit its public field, or does not fit the state the record claims. */
  | "unexpected-value"
  /** The record says itself that it is not public. */
  | "not-public"
  /** A proxy, an accessor, a hidden property, a class instance or a hole in a list. */
  | "not-plain-data"
  | "too-large";

/** It names the public path only. It never holds a value or a name from the input. */
export class PublicViewError extends Error {
  constructor(readonly surface: PublicSurface, readonly reason: PublicViewRefusal, readonly path: string) {
    super("public " + surface + " view refused at " + (path || "the response") + ": " + reason);
    this.name = "PublicViewError";
  }
}

/**
 * One value costs 1, and a text also costs its length. A full page of 200 discovery results
 * costs about a tenth of this. The shapes bound the depth of a view, and this bounds its width.
 */
const MAX_COST = 2_000_000;
const WHOLE_NUMBER = /^(?:0|[1-9][0-9]*)$/;

/** One call of publicView. The path holds public names and list positions only. */
interface Walk {
  readonly surface: PublicSurface;
  readonly path: (string | number)[];
  cost: number;
  withheld: number;
}

function refuse(walk: Walk, reason: PublicViewRefusal): never {
  throw new PublicViewError(walk.surface, reason, walk.path.reduce<string>((path, step) =>
    typeof step === "number" ? path + "[" + step + "]" : path === "" ? step : path + "." + step, ""));
}

function spend(walk: Walk, cost: number): void {
  walk.cost += cost;
  if (walk.cost > MAX_COST) refuse(walk, "too-large");
}

function read(walk: Walk, shape: Shape, value: unknown): unknown {
  spend(walk, 1);
  switch (shape.is) {
    case "missing-or": return value === shape.missing ? value : read(walk, shape.of, value);
    case "one": return shape.of.some(item => item === value) ? value : refuse(walk, "unexpected-value");
    case "flag": return typeof value === "boolean" ? value : refuse(walk, "unexpected-value");
    case "number": return Number.isFinite(value) ? value : refuse(walk, "unexpected-value");
    case "text": case "units":
      if (typeof value !== "string") return refuse(walk, "unexpected-value");
      spend(walk, value.length);
      return shape.is === "text" || WHOLE_NUMBER.test(value) ? value : refuse(walk, "unexpected-value");
    case "list": return readList(walk, shape.of, value);
    default: return readRecord(walk, shape, value);
  }
}

/** A proxy runs its own code on every read, so it is refused before the first one. */
function isObject(walk: Walk, value: unknown): value is object {
  if (types.isProxy(value)) return refuse(walk, "not-plain-data");
  return typeof value === "object" && value !== null;
}

/** An own data property, or undefined if there is none. An accessor is refused and never runs. */
function own(walk: Walk, from: object, key: string | number): PropertyDescriptor | undefined {
  const property = Object.getOwnPropertyDescriptor(from, key);
  if (property !== undefined && (!property.enumerable || !Object.hasOwn(property, "value"))) refuse(walk, "not-plain-data");
  return property;
}

function readList(walk: Walk, of: Shape, value: unknown): unknown {
  if (!isObject(walk, value) || !Array.isArray(value)) return refuse(walk, "unexpected-value");
  if (Object.getPrototypeOf(value) !== Array.prototype) return refuse(walk, "not-plain-data");
  const { length } = value;
  // Paid before the first item, so a huge sparse list costs nothing to refuse.
  spend(walk, length);
  const copy = Array.from({ length }, (_, index) => {
    walk.path.push(index);
    const item = own(walk, value, index) ?? refuse(walk, "not-plain-data");
    const result = read(walk, of, item.value);
    walk.path.pop();
    return result;
  });
  walk.withheld += Reflect.ownKeys(value).length - 1 - length;
  return Object.freeze(copy);
}

/** The fields that a tagged record must have, picked by its own tag. */
function variant(walk: Walk, { tag, cases }: Extract<Shape, { readonly is: "by" }>, value: object): Fields {
  walk.path.push(tag);
  const name: unknown = own(walk, value, tag)?.value;
  if (name === undefined) return refuse(walk, "missing-field");
  const fields = typeof name === "string" && Object.hasOwn(cases, name) ? cases[name] : undefined;
  if (fields === undefined) return refuse(walk, "unexpected-value");
  walk.path.pop();
  return fields;
}

function readRecord(walk: Walk, shape: Extract<Shape, { readonly is: "record" | "by" }>, value: unknown): unknown {
  if (!isObject(walk, value) || Array.isArray(value)) return refuse(walk, "unexpected-value");
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return refuse(walk, "not-plain-data");
  const visibility = own(walk, value, "visibility");
  if (visibility !== undefined && visibility.value !== "public") return refuse(walk, "not-public");
  const copy: [string, unknown][] = [];
  let present = 0;
  const [must, may] = shape.is === "by" ? [variant(walk, shape, value), {}] : [shape.must, shape.may];
  for (const fields of [must, may]) {
    for (const name of Object.keys(fields)) {
      walk.path.push(name);
      const property = own(walk, value, name);
      if (property !== undefined) present++;
      // JSON leaves an undefined field out, so here it counts as absent too.
      if (property?.value !== undefined) copy.push([name, read(walk, fields[name]!, property.value)]);
      else if (fields === must) refuse(walk, "missing-field");
      walk.path.pop();
    }
  }
  walk.withheld += Reflect.ownKeys(value).length - present;
  return Object.freeze(Object.fromEntries(copy));
}

/**
 * Returns the public fields of a response, or throws a PublicViewError. There is no partial
 * answer. Each public field is read once. The input never changes, and none of its code runs.
 * A portfolio view is not anonymous: its list of mints can still identify the wallet.
 */
export function publicView<S extends PublicSurface>(surface: S, response: unknown): PublicView<S> {
  if (typeof surface !== "string" || !Object.hasOwn(SURFACES, surface)) throw new TypeError("unknown public surface");
  const walk: Walk = { surface, path: [], cost: 0, withheld: 0 };
  const body = read(walk, SURFACES[surface], response) as PublicBody<S>;
  return Object.freeze({ body, withheld: walk.withheld });
}
