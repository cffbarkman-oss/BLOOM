import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import type { EvidenceKind } from "../../src/evidence.js";
import {
  parseAstraSolRequest,
  type AstraSolCapability,
  type AstraSolRequest,
  type AstraSolResponse,
} from "../../src/astrasol-contract.js";

export const ASTRA_SOL_FAKE_PATH = "/v1/contract";
export const ASTRA_SOL_FAKE_MODES = ["ok", "partial", "degraded", "stale", "error"] as const;
export type AstraSolFakeMode = typeof ASTRA_SOL_FAKE_MODES[number];
export const astraSolFixture = {
  synthetic: true,
  subject: { kind: "token", mint: "synthetic-intelligence-token" },
  observedAt: 1_700_000_000,
} as const;

const kinds: Readonly<Record<AstraSolCapability, EvidenceKind>> = {
  discovery: "fact",
  "smart-wallets": "interpretation",
  social: "fact",
  risk: "risk",
  historical: "fact",
  reasoning: "interpretation",
  temporal: "prediction",
  regime: "interpretation",
};

/** Fixed synthetic observations; no provider, real subjects, model execution or freshness policy. */
export function syntheticAstraSolResponse(request: AstraSolRequest, status: AstraSolFakeMode): AstraSolResponse {
  const present = status === "ok" || status === "partial";
  const hasObservation = present || status === "stale";
  return {
    version: "v1",
    capability: request.capability,
    subject: request.subject,
    synthetic: true,
    status,
    provenance: {
      source: hasObservation ? "synthetic-corpus" : null,
      method: `astrasol.${request.capability}`,
      observedAt: !hasObservation ? null : status === "stale" ? 1_600_000_000 : astraSolFixture.observedAt,
    },
    modelVersion: "synthetic-v1",
    confidence: present ? { basis: "source-reported", score: 0.5 } : null,
    coverage: status === "ok" || status === "stale" ? { examined: 4, total: 4 }
      : status === "partial" ? { examined: 2, total: 4 }
      : { examined: null, total: null },
    limitations: ["Synthetic contract fixture; no production model evaluation.", `Fixture status: ${status}`],
    output: { kind: kinds[request.capability], value: present ? `Synthetic ${request.capability} output` : null },
  };
}

interface FakeReply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

/** An actual HTTP request listener exercised entirely in-process. No listening socket,
 * external network, service endpoint, credentials or live model access. */
export function createAstraSolContractFake(mode: AstraSolFakeMode = "ok", replyOverride?: (value: AstraSolResponse) => unknown) {
  const requests: AstraSolRequest[] = [];
  const server = createServer((req, res) => {
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(value));
    };
    const handle = async () => {
      if (req.url !== ASTRA_SOL_FAKE_PATH || req.method !== "POST") {
        send(404, { synthetic: true, error: "Unknown contract route" });
        return;
      }
      let request: AstraSolRequest;
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        request = parseAstraSolRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        send(400, { synthetic: true, error: "Invalid contract request" });
        return;
      }
      requests.push(request);
      const response = syntheticAstraSolResponse(request, mode);
      send(200, replyOverride === undefined ? response : replyOverride(response));
    };
    void handle().catch(() => send(500, { synthetic: true, error: "Fixture failure" }));
  });

  function request(body: unknown, method = "POST", path = ASTRA_SOL_FAKE_PATH): Promise<FakeReply> {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      synthetic: true, method, url: path, headers: { "content-type": "application/json" },
    });
    return new Promise((resolve, reject) => {
      let status = 0;
      let headers: Record<string, string> = {};
      const res = Object.assign(new EventEmitter(), {
        writeHead(code: number, values: Record<string, string>) {
          status = code;
          headers = values;
        },
        end(body: string) {
          resolve({ status, headers, body: JSON.parse(body) as unknown });
        },
        destroy() { reject(new Error("Synthetic contract response closed")); },
      });
      server.emit("request", req, res);
    });
  }

  const transport = async (value: AstraSolRequest): Promise<unknown> => {
    const reply = await request(value);
    if (reply.status !== 200) throw new TypeError("Synthetic contract request rejected");
    return reply.body;
  };
  return { synthetic: true as const, server, request, transport, requests };
}
