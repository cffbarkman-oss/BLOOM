import { readFileSync } from "node:fs";
import type { Evidence } from "@bark/project";
import { checkIntegerLiterals, elements, evidence, record, text } from "./codec.js";

export interface StepTimeoutPolicy {
  /** Provider-disclosed policy label, not a lifecycle transition trigger. */
  readonly step: string;
  readonly durationMs: Evidence<number>;
}

export interface ProviderTimingPolicy {
  readonly providerId: string;
  readonly policyVersion: string;
  readonly timeouts: Evidence<readonly StepTimeoutPolicy[]>;
  readonly migrationWindowMs: Evidence<number>;
}

export interface LifecyclePolicyConfig {
  /** Q01: no chosen provider or assumed timeout. */
  readonly providerPolicies: Evidence<readonly ProviderTimingPolicy[]>;
  readonly synthetic?: true;
}

export class LifecyclePolicyError extends Error {
  override readonly name = "LifecyclePolicyError";
}

type Milliseconds = (value: unknown) => number;

function duration(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new LifecyclePolicyError("expected integer milliseconds");
  }
  return value;
}

/** For lookups: parseLifecyclePolicy checks the range where a configuration enters, and refuses it there. */
function stated(value: unknown): number {
  if (typeof value !== "number") throw new LifecyclePolicyError("expected integer milliseconds");
  return value;
}

function list<T>(value: unknown, parse: (entry: unknown) => T): T[] {
  const found = elements(value);
  if (found === undefined) throw new LifecyclePolicyError("expected policy array");
  return found.map(entry => parse(entry));
}

function timeout(value: unknown, milliseconds: Milliseconds): StepTimeoutPolicy {
  const v = record(value, ["step", "durationMs"]);
  return { step: text(v.step), durationMs: evidence(v.durationMs, milliseconds) };
}

function unique<T>(entries: T[], key: (entry: T) => string): T[] {
  if (new Set(entries.map(key)).size !== entries.length) {
    throw new LifecyclePolicyError("duplicate policy label");
  }
  return entries;
}

function provider(value: unknown, milliseconds: Milliseconds): ProviderTimingPolicy {
  const v = record(value, ["providerId", "policyVersion", "timeouts", "migrationWindowMs"]);
  return {
    providerId: text(v.providerId),
    policyVersion: text(v.policyVersion),
    timeouts: evidence(v.timeouts, entries => unique(
      list(entries, entry => timeout(entry, milliseconds)), item => item.step,
    )),
    migrationWindowMs: evidence(v.migrationWindowMs, milliseconds),
  };
}

function configuration(value: unknown, milliseconds: Milliseconds): LifecyclePolicyConfig {
  try {
    const v = record(value, ["providerPolicies"], ["synthetic"]);
    const { synthetic } = v;
    if (Object.hasOwn(v, "synthetic") && synthetic !== true) {
      throw new LifecyclePolicyError("invalid synthetic marker");
    }
    return {
      providerPolicies: evidence(v.providerPolicies, entries => unique(
        list(entries, entry => provider(entry, milliseconds)), item => item.providerId,
      )),
      ...(synthetic === true ? { synthetic } : {}),
    };
  } catch (error) {
    throw new LifecyclePolicyError("invalid lifecycle policy configuration", { cause: error });
  }
}

/** Read and validate shapes only. No deadline, migration, eligibility or release evaluation. */
export function parseLifecyclePolicy(value: unknown): LifecyclePolicyConfig {
  return configuration(value, duration);
}

export function loadLifecyclePolicy(
  path: string | URL = new URL("../../../../config/lifecycle-policy.json", import.meta.url),
): LifecyclePolicyConfig {
  let input: unknown;
  try {
    const json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
    checkIntegerLiterals(json); // First: a JSON.parse error quotes the file in its message.
    input = JSON.parse(json);
  } catch (error) {
    throw new LifecyclePolicyError("cannot read lifecycle policy configuration", { cause: error });
  }
  return parseLifecyclePolicy(input);
}

/**
 * Disclose the exact configured policy for a provider; never fall back to another provider.
 * The shape is checked again, so a configuration that skipped parseLifecyclePolicy cannot pass on an
 * unknown status, an observation without evidence, or the first of two contradictory entries.
 */
export function providerTimingPolicy(config: LifecyclePolicyConfig, providerId: string): Evidence<ProviderTimingPolicy> {
  const policies = configuration(config, stated).providerPolicies; // A detached copy.
  if (policies.status !== "observed") return policies;
  const policy = policies.value.find(entry => entry.providerId === providerId);
  if (policy === undefined) {
    return { status: "unavailable", reason: "no configured timing policy for this provider" };
  }
  return { status: "observed", value: policy, evidence: policies.evidence };
}
