import { matchRoute, type Method, type RouteMatch } from "@bark/api";

const METHODS = ["GET", "POST"] as const satisfies readonly Method[];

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
 * There is no implicit HEAD or general OPTIONS dispatch. */
export function resolveHttpMethod(method: string | undefined, pathname: string): HttpMethodResolution {
  const candidates = METHODS.flatMap(candidate => {
    const match = matchRoute(candidate, pathname);
    return match === null ? [] : [match];
  });
  const highest = Math.max(...candidates.map(specificity));
  const mostSpecific = candidates.filter(candidate => specificity(candidate) === highest);
  return {
    match: mostSpecific.find(candidate => candidate.route.method === method) ?? null,
    allow: mostSpecific.map(candidate => candidate.route.method),
  };
}
