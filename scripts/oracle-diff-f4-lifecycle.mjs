// Offline comparison adapters for the independent V1 lifecycle truth sheet.
// Membership and stage/path admission candidacy are not effect authorization.
const { canTransition } = await import("../packages/lifecycle/dist/src/transition.js");

export function compareLifecycleImplementation({ state, event }) {
  // canTransition is deliberately path-independent; native proof and
  // guarded-transition facts are outside this narrow membership comparison.
  return canTransition(state, event);
}

export async function compareLifecycleAdmissionImplementation({ state, path, step }) {
  const { profile } = await import("../packages/frontier-gates/dist/src/profile.js");
  if (profile !== "test") throw new Error("F4 synthetic differential requires test profile");
  if (path !== "curve" && path !== "direct") {
    return { unavailable: "path not represented by the synthetic frontier admission API" };
  }
  const { admissible } = await import("../packages/frontier-reconcile/dist/src/guards.synthetic.js");
  // Representative synthetic route tag for the generic curve path. No route
  // claim or native qualification. admissible has no witness/consent inputs,
  // so compare only ordinary candidate cells with complete abstract proofs.
  return admissible(state, path === "direct" ? "direct-pool" : "dbc-damm-v2", step);
}
