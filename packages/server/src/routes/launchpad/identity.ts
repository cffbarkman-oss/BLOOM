import type { LaunchpadScope } from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import type { AccountContext } from "./ports.js";

export interface LaunchpadIdentity extends AccountContext {
  readonly principalId: string;
  readonly scopes: readonly LaunchpadScope[];
}

/** TODO(Q02): session, identity and embedded-wallet binding are undecided. No wallet operations. */
export interface IdentityProvider {
  authenticate(authorization: string | undefined, now: number): LaunchpadIdentity | null;
}

export interface KeyBinding extends AccountContext {
  readonly scopes: readonly LaunchpadScope[];
}

/** The existing key store is the sole implemented authenticator.
 * Out-of-band explicit account and launchpad grants are required, even for admin/trade keys.
 */
export class KeyIdentityProvider implements IdentityProvider {
  constructor(
    private readonly keys: KeyStore,
    private readonly bindings: ReadonlyMap<string, KeyBinding>,
  ) {}

  authenticate(authorization: string | undefined, now: number): LaunchpadIdentity | null {
    const parsed = parseAuthorization(authorization);
    if (!parsed.ok) return null;
    const verified = this.keys.verify(parsed.key, { now });
    if (!verified.ok) return null;
    const binding = this.bindings.get(verified.key.id);
    if (!binding) return null;
    return { ...structuredClone(binding), principalId: verified.key.id };
  }
}
