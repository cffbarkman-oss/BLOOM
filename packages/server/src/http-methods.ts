import { matchRoute, type Method, type RouteMatch } from "@bark/api";

const METHODS = ["GET", "POST"] as const satisfies readonly Method[];

/** Any control character (Unicode Cc: C0, DEL, C1) or any ECMAScript
 * whitespace (space, tab, line terminators, Unicode Zs, BOM). A WHATWG
 * `URL` pathname never holds one, because the parser strips or percent-encodes
 * them. A raw one here means the caller skipped that parse. Percent-encoded
 * forms such as `%0A` stay legal: decoding params is the route matcher's job. */
const UNSAFE_PATH_CHARACTER = /[\p{Cc}\s]/u;

/** Same literal-segment precedence as the canonical route matcher. In
 * particular, a static POST route must not be interpreted as a parameter to
 * a less-specific GET route. */
function specificity(match: RouteMatch): number {
  return match.route.path.split("/").filter(part => part !== "" && !part.startsWith(":")).length;
}

export interface HttpMethodResolution {
  /** A match only for the actual, allowed method. Invalid params remain
   * marked on the match for the existing input-validation boundary. */
  readonly match: RouteMatch | null;
  /** Empty for an unknown path. Never includes implicitly inferred methods. */
  readonly allow: readonly Method[];
}

/** Resolve a path's allowed methods from the existing route contract.
 * The route matcher remains responsible for extracting and validating params.
 * Keep only the most-specific path matches, even across different methods.
 * There is no implicit HEAD or general OPTIONS dispatch.
 *
 * Inputs are checked at runtime for untyped callers. A non-string pathname, or
 * a method that is neither a string nor undefined, throws a TypeError. A raw
 * control character or whitespace anywhere in the pathname throws a RangeError.
 * Error messages never echo the input. An unknown path returns an empty
 * resolution. */
export function resolveHttpMethod(method: string | undefined, pathname: string): HttpMethodResolution {
  if (typeof pathname !== "string") throw new TypeError("resolveHttpMethod: pathname must be a string");
  if (method !== undefined && typeof method !== "string") {
    throw new TypeError("resolveHttpMethod: method must be a string or undefined");
  }
  if (UNSAFE_PATH_CHARACTER.test(pathname)) {
    throw new RangeError("resolveHttpMethod: pathname must not contain control characters or whitespace");
  }
  const candidates = METHODS.flatMap(candidate => {
    const match = matchRoute(candidate, pathname);
    return match === null ? [] : [match];
  });
  // Unknown path: answer explicitly instead of taking Math.max() of nothing (-Infinity).
  if (candidates.length === 0) return { match: null, allow: [] };
  const highest = Math.max(...candidates.map(specificity));
  const mostSpecific = candidates.filter(candidate => specificity(candidate) === highest);
  return {
    match: mostSpecific.find(candidate => candidate.route.method === method) ?? null,
    allow: mostSpecific.map(candidate => candidate.route.method),
  };
}
