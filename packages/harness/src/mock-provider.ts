import { MockProviderAdapter } from "@bark/lifecycle";
import type {
  LifecyclePolicyConfig, LifecycleStepRecord, ProviderAdapter, ProviderDraft, ProviderDraftRequest,
  ProviderObservation, UnsignedProviderPlan,
} from "@bark/lifecycle";
import type { Evidence } from "@bark/project";
import { FakeQuoteSource } from "@bark/quote";
import type { QuoteObservation, QuoteRequest, QuoteSource, SyntheticQuoteRecord } from "@bark/quote";

/** One scripted observation, not a transaction receipt obtained from a chain. */
export interface ScriptedProviderReceipt {
  readonly synthetic: true;
  readonly launchId: string;
  readonly step: Evidence<LifecycleStepRecord>;
}

export interface ScriptedMockProviderOptions {
  readonly providerId: string;
  readonly policy: LifecyclePolicyConfig;
  readonly receipts?: readonly ScriptedProviderReceipt[];
  readonly quotes?: readonly SyntheticQuoteRecord[];
}

/**
 * Local-only composition of the existing lifecycle and quote doubles.
 * Receipts are consumed once, in script order per launch. A missing or exhausted script is
 * unavailable, never a successful observation or an inferred zero. Quote lookup is by scripted
 * idempotency key only; it does not bind economics, evaluate expiry, verify consent, or authorize.
 * No execution API, transaction instructions, signing, or network connection exists.
 */
export class ScriptedMockProvider implements ProviderAdapter, QuoteSource {
  readonly synthetic = true as const;
  readonly providerId: string;
  readonly #provider: MockProviderAdapter;
  readonly #quotes: FakeQuoteSource;
  readonly #receipts = new Map<string, ScriptedProviderReceipt[]>();

  constructor(options: ScriptedMockProviderOptions) {
    this.providerId = options.providerId;
    this.#provider = new MockProviderAdapter(options.providerId, options.policy);
    this.#quotes = new FakeQuoteSource(options.quotes ?? []);
    for (const receipt of options.receipts ?? []) {
      if (receipt.synthetic !== true || typeof receipt.launchId !== "string" || receipt.launchId.trim() === "") {
        throw new TypeError("ScriptedMockProvider requires explicitly synthetic, launch-scoped receipts");
      }
      const queue = this.#receipts.get(receipt.launchId) ?? [];
      queue.push({ synthetic: true, launchId: receipt.launchId, step: structuredClone(receipt.step) });
      this.#receipts.set(receipt.launchId, queue);
    }
  }

  async draft(request: ProviderDraftRequest): Promise<ProviderDraft> {
    return this.#provider.draft(request);
  }

  async plan(draft: ProviderDraft): Promise<UnsignedProviderPlan> {
    return this.#provider.plan(draft);
  }

  async observe(launchId: string): Promise<ProviderObservation> {
    const receipt = this.#receipts.get(launchId)?.shift();
    const metadata = await this.#provider.observe(launchId);
    return receipt === undefined
      ? metadata
      : { ...metadata, synthetic: true, step: structuredClone(receipt.step) };
  }

  async getQuote(request: QuoteRequest): Promise<QuoteObservation> {
    return this.#quotes.getQuote(request);
  }
}
