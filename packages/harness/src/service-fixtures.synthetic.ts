/** Local-only HTTP fixtures. No provider connection, key material, or wallet capability. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDEMPOTENCY_KEY_HEADER, type LaunchpadDraftRequest, type LaunchpadScope } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import {
  createServer, InMemoryIdempotencyStore, type LaunchpadPorts,
  type DraftInput, type DraftRecord,
} from "@bark/server";
import type { ActionContext } from "./action-context.js";

export const synthetic = true as const;
export const draftPath = "/launchpad/projects?mode=paper";

export function draftFixture(ctx: ActionContext): LaunchpadDraftRequest {
  // Fictional token with zero display decimals: the supplied planning supply is
  // not a live issuance, and no actual quote asset or denomination is chosen.
  return {
    identity: { name: "SYNTHETIC API draft", symbol: "SYN", description: "SYNTHETIC draft only" },
    path: "curve", chain: "simulation", templateVersion: "synthetic-v1",
    fixedSupply: { units: BigInt(ctx.planning.maxSupply).toString(), decimals: 0 },
  };
}

function draftRecord(input: DraftInput, id: string): DraftRecord {
  const unknown = { status: "unknown" } as const;
  const common = { quoteReference: unknown, poolId: unknown, lpControl: unknown };
  return {
    id, chain: input.chain, templateVersion: input.templateVersion, identity: input.identity,
    path: input.path === "curve" ? { kind: "curve", ...common, curveStateReference: unknown, migrationTime: unknown }
      : { kind: "directPool", ...common },
    supply: {
      fixedSupply: {
        asset: { kind: "projectToken", projectId: id, chain: input.chain, decimals: input.fixedSupply.decimals },
        units: input.fixedSupply.units,
      },
      team: { kind: "none", allocationBps: 0 },
      ecosystemBps: 0,
    },
  };
}

interface WireBody {
  readonly synthetic?: true;
  readonly mode?: string;
  readonly error?: { readonly code: string; readonly requestId: string };
}

interface HttpFixture {
  readonly synthetic: true;
  readonly projectId: string;
  readonly draftCalls: () => number;
  request(path: string, body: unknown, key: string | null): Promise<{ status: number; body: WireBody }>;
}

export async function withSyntheticServer<T>(
  ctx: ActionContext,
  options: { readonly scopes: readonly LaunchpadScope[]; readonly unknownOutcome?: true },
  use: (fixture: HttpFixture) => Promise<T>,
): Promise<T> {
  const projectId = ctx.nextId("project");
  const identity = {
    principalId: ctx.nextId("principal"), beneficiaryId: ctx.nextId("beneficiary"),
    account: { id: ctx.nextId("account"), mode: "paper" as const }, scopes: options.scopes,
  };
  let draftCalls = 0;
  const ports: LaunchpadPorts = {
    createDraft(context, input) {
      draftCalls++;
      if (options.unknownOutcome) throw new Error("SYNTHETIC uncertain draft result");
      return {
        synthetic: true, account: context.account,
        value: {
          status: "observed", value: draftRecord(input, projectId),
          evidence: { id: ctx.nextId("observation"), source: "synthetic-fixture", observedAt: ctx.iso() },
        },
      };
    },
    readDraft: () => null,
    readQuote: () => null,
    readLifecycle: () => null,
    listDiscovery: () => null,
    readClaimStatus: () => null,
    listReceipts: () => null,
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-harness-synthetic-"));
  try {
    const server = createServer({
      // The launchpad ports above do not write to this event store.
      store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
      now: () => ctx.now(),
      launchpad: {
        // Test-only identity marker, not a credential or secret.
        identity: { authenticate: marker => marker === "SYNTHETIC" ? identity : null },
        ports,
        idempotency: new InMemoryIdempotencyStore(),
      },
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const base = "http://127.0.0.1:" + address.port;
      return await use({
        synthetic: true,
        projectId,
        draftCalls: () => draftCalls,
        async request(path, body, key) {
          const headers = new Headers({ Authorization: "SYNTHETIC", "Content-Type": "application/json" });
          if (key !== null) headers.set(IDEMPOTENCY_KEY_HEADER, key);
          const response = await fetch(base + path, { method: "POST", headers, body: JSON.stringify(body), redirect: "error" });
          return { status: response.status, body: await response.json() as WireBody };
        },
      });
    } finally {
      if (server.listening) {
        await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
