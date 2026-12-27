/** Case category to routing category: data only (support spec S-4, section 1.2).
 *
 * Status: proposal. The spec marks this table as a non-normative starting
 * point; no owner decision sets it, and its reviewers may change it. Open
 * question: who owns the table once named staffing exists (owner question Q06).
 *
 * The table picks a routing label only, never a queue, an assignee, a
 * financial assessment or a payment effect. `fees` is never derived, because
 * no case category maps to it. Only a person routing by hand can choose it.
 * Any value other than the five case categories is refused.
 */
import { RoutingError, type RoutingCategory } from "./routing.js";
import { CASE_CATEGORIES, type CaseCategory } from "./types.js";

/** Every routing category except `fees`, which is never chosen automatically. */
export type DerivedRoutingCategory = Exclude<RoutingCategory, "fees">;

/** The S-4 table. Frozen; the type forbids `fees` and demands every case category. */
export const CASE_ROUTING_CATEGORIES: Readonly<Record<CaseCategory, DerivedRoutingCategory>> = Object.freeze({
  trading: "wallet",
  launch: "wallet",
  claims: "claims",
  account: "account",
  moderation: "abuse",
});

/** Look up the routing category for a case category.
 * Exact, case-sensitive match on an own key only; inherited names such as
 * `constructor` or `__proto__`, other spellings and non-strings throw
 * `RoutingError("invalid")`. The error message never echoes the input.
 */
export function routingCategoryForCase(category: unknown): DerivedRoutingCategory {
  if (typeof category !== "string" || !CASE_CATEGORIES.includes(category as CaseCategory) ||
      !Object.hasOwn(CASE_ROUTING_CATEGORIES, category)) throw new RoutingError("invalid");
  return CASE_ROUTING_CATEGORIES[category as CaseCategory];
}
