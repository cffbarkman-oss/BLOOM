import type { Evidence } from "@bark/project";
import type { LifecycleStepRecord } from "./states.js";
import { parseLifecyclePolicy, providerTimingPolicy } from "./policy.js";
import type { LifecyclePolicyConfig, ProviderTimingPolicy } from "./policy.js";

export interface ProviderDraftRequest {
  readonly launchId: string;
  readonly path: "curve" | "direct-pool";
}

interface ProviderDisclosure {
  readonly providerId: string;
  /** Configuration disclosure, not verified provider acceptance (TODO(Q01)). */
  readonly timingPolicy: Evidence<ProviderTimingPolicy>;
  readonly synthetic?: true;
}

export interface ProviderDraft extends ProviderDraftRequest, ProviderDisclosure {}

/** Metadata only: no instructions, serialized transaction, signature, or sending surface. */
export interface UnsignedProviderPlan extends ProviderDraft {
  readonly kind: "metadata-only";
  readonly unsigned: true;
  readonly broadcastable: false;
  readonly execution: "TODO(frontier: F6)";
}

export interface ProviderObservation extends ProviderDisclosure {
  readonly launchId: string;
  readonly step: Evidence<LifecycleStepRecord>;
}

/** TODO(Q01): provider bindings, supported routes, and evidence format are undecided. */
export interface ProviderAdapter {
  readonly providerId: string;
  draft(request: ProviderDraftRequest): Promise<ProviderDraft>;
  plan(draft: ProviderDraft): Promise<UnsignedProviderPlan>;
  observe(launchId: string): Promise<ProviderObservation>;
}

/** Simulation mock only. Cannot build, sign, broadcast, or observe a chain transaction. */
export class MockProviderAdapter implements ProviderAdapter {
  readonly providerId: string;
  readonly #config: LifecyclePolicyConfig;

  constructor(providerId: string, config: LifecyclePolicyConfig) {
    this.providerId = providerId;
    this.#config = parseLifecyclePolicy(config);
  }

  async draft(request: ProviderDraftRequest): Promise<ProviderDraft> {
    return this.describe(request);
  }

  async plan(draft: ProviderDraft): Promise<UnsignedProviderPlan> {
    if (draft.providerId !== this.providerId) throw new Error("provider draft mismatch");
    return {
      ...this.describe(draft),
      kind: "metadata-only",
      unsigned: true,
      broadcastable: false,
      execution: "TODO(frontier: F6)",
    };
  }

  async observe(launchId: string): Promise<ProviderObservation> {
    return {
      launchId,
      providerId: this.providerId,
      timingPolicy: providerTimingPolicy(this.#config, this.providerId),
      synthetic: true,
      step: { status: "unavailable", reason: "mock has no provider observations" },
    };
  }

  private describe(request: ProviderDraftRequest): ProviderDraft {
    // Pick fields rather than spreading caller-owned data into the simulation result.
    return {
      launchId: request.launchId,
      path: request.path,
      providerId: this.providerId,
      timingPolicy: providerTimingPolicy(this.#config, this.providerId),
      synthetic: true,
    };
  }
}
