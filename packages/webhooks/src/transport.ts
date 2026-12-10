import { requireReconCompliance } from "@bark/compliance";
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage, type ClientRequest } from "node:http";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { isIP } from "node:net";
import { checkServerIdentity } from "node:tls";

export interface WebhookRequest {
  readonly url: string;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
}
export type WebhookTransport = (request: WebhookRequest) => Promise<number>;
export type WebhookResolver = (hostname: string) => Promise<readonly { readonly address: string; readonly family: number }[]>;
export type WebhookTransportErrorCode = "destination-refused" | "resolution-failed" | "invalid-request" |
  "timeout" | "response-too-large" | "transport-failed";

export class WebhookTransportError extends Error {
  constructor(readonly code: WebhookTransportErrorCode) {
    // These failures may enter logs. Neither a URL, resolver error, peer response
    // nor a platform exception is ever attached to this public diagnostic.
    super(code);
    this.name = "WebhookTransportError";
  }
}

const ipv4Number = (address: string): number => address.split(".").reduce((n, octet) => n * 256 + Number(octet), 0);
const ipv4Network = (address: number, base: string, bits: number): boolean => {
  const block = 2 ** (32 - bits);
  return Math.floor(address / block) === Math.floor(ipv4Number(base) / block);
};

/**
 * Conservative unicast-only destination policy. Local/special-purpose IPv4
 * networks are rejected even when individual special assignments are globally
 * routed. IPv6 is restricted to global unicast; discard transition mechanisms
 * and other special assignments rather than interpreting embedded addresses.
 * No scoped, mapped or translated addresses are admitted as ordinary IPv6.
 * This is an application address check, not qualification of a host's routing,
 * firewall, network translation or external egress environment.
 */
export function isPublicWebhookAddress(address: string): boolean {
  if (typeof address !== "string" || address.includes("%")) return false;
  const family = isIP(address);
  if (family === 4) {
    const n = ipv4Number(address);
    const refused: readonly (readonly [string, number])[] = [
      ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
      ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
      ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
      ["203.0.113.0", 24], ["224.0.0.0", 3],
      // Publicly numbered provider-local fabric services are not safe egress targets.
      ["168.63.129.16", 32],
    ];
    return !refused.some(([base, bits]) => ipv4Network(n, base, bits));
  }
  if (family === 6) {
    // Work with canonical segments (including compressed forms); no DNS lookup.
    const normalized = new URL("https://[" + address + "]/").hostname.slice(1, -1);
    const [first, second] = normalized.split(":");
    const a = Number.parseInt(first || "0", 16), b = Number.parseInt(second || "0", 16);
    return a >= 0x2000 && a < 0x4000 &&
      !(a === 0x2001 && (b < 0x0200 || b === 0x0db8)) &&
      a !== 0x2002 && a !== 0x3fff;
  }
  return false;
}

const bareHostname = (url: URL): string => url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
const localLiteral = (hostname: string): boolean => hostname === "127.0.0.1" || hostname === "::1";

export function validateWebhookUrl(url: string, syntheticLocal = false): URL {
  // No userinfo (even empty), ambiguous authority/path syntax, controls,
  // fragments or unbounded destinations. Use URL's canonical IP parsing
  // before checking IP ranges.
  if (typeof url !== "string" || url.length === 0 || url.length > 2048 || /[\s\x00-\x1f\x7f\\#]/u.test(url))
    throw new WebhookTransportError("destination-refused");
  const authority = /^https?:\/\/([^/?#]+)/i.exec(url);
  if (!authority || authority[1].includes("@")) throw new WebhookTransportError("destination-refused");
  let parsed: URL;
  try { parsed = new URL(url); }
  catch { throw new WebhookTransportError("destination-refused"); }
  const hostname = bareHostname(parsed);
  if (parsed.username || parsed.password || parsed.hash || parsed.port === "0")
    throw new WebhookTransportError("destination-refused");
  if (syntheticLocal === true && parsed.protocol === "http:" && localLiteral(hostname)) return parsed;
  if (parsed.protocol !== "https:") throw new WebhookTransportError("destination-refused");
  if (isIP(hostname)) {
    if (!isPublicWebhookAddress(hostname)) throw new WebhookTransportError("destination-refused");
  } else {
    // Do not admit single-label, local-discovery or known private DNS names.
    const labels = hostname.split(".");
    if (hostname.length > 253 || labels.length < 2 ||
        !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
        /(?:^|\.)(?:localhost|local|internal|lan|onion)$|(?:^|\.)home\.arpa$/.test(hostname))
      throw new WebhookTransportError("destination-refused");
  }
  return parsed;
}

const resolveAll: WebhookResolver = async hostname => lookup(hostname, { all: true, verbatim: true });

/** Connection snapshot: the only peer dialed is its checked numeric address.
 * TLS certificate identity and HTTP Host use the original URL hostname, not
 * this numeric address. No agent reuse, second DNS lookup or redirect occurs. */
export interface WebhookTarget {
  readonly protocol: "http:" | "https:";
  readonly hostname: string;
  readonly hostHeader: string;
  readonly address: string;
  readonly family: 4 | 6;
  readonly port: number;
  readonly path: string;
}

export async function resolveWebhookTarget(
  destination: string, resolve: WebhookResolver = resolveAll, syntheticLocal = false,
): Promise<WebhookTarget> {
  requireReconCompliance("publication");
  const url = validateWebhookUrl(destination, syntheticLocal);
  const hostname = bareHostname(url);
  const family = isIP(hostname);
  let answer: { readonly address: string; readonly family: number };
  if (family === 4 || family === 6) {
    answer = { address: hostname, family };
  } else {
    let answers: Awaited<ReturnType<WebhookResolver>>;
    try { answers = await resolve(hostname); }
    catch { throw new WebhookTransportError("resolution-failed"); }
    if (!Array.isArray(answers) || answers.length === 0 || answers.length > 64)
      throw new WebhookTransportError("destination-refused");
    // Check every answer, not merely the first attractive address. Copy each
    // primitive once: no mutable resolver result survives in the connection plan.
    const checked = Array.from(answers, entry => ({ address: entry?.address, family: entry?.family }));
    for (const entry of checked) {
      if (typeof entry.address !== "string" || isIP(entry.address) !== entry.family ||
          !isPublicWebhookAddress(entry.address)) throw new WebhookTransportError("destination-refused");
    }
    answer = checked[0];
  }
  const local = syntheticLocal === true && url.protocol === "http:" && localLiteral(answer.address);
  if (!local && !isPublicWebhookAddress(answer.address)) throw new WebhookTransportError("destination-refused");
  if (answer.family !== 4 && answer.family !== 6) throw new WebhookTransportError("destination-refused");
  return Object.freeze({
    protocol: local ? "http:" : "https:",
    hostname, hostHeader: url.host, address: answer.address, family: answer.family,
    port: url.port ? Number(url.port) : local ? 80 : 443, path: url.pathname + url.search,
  });
}

const MAX_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_REQUEST_BYTES = 64 * 1024;
export interface WebhookTransportOptions {
  /** Explicit trusted local-test host setting. The only HTTP exception is a
   * numeric loopback receiver; this transport makes no external DNS lookup
   * or connection in that mode. */
  readonly syntheticLocal?: boolean;
  /** Trusted resolver port; all returned addresses still pass the policy. */
  readonly resolve?: WebhookResolver;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
}

function tightenedBound(value: number | undefined, ceiling: number): number {
  if (value === undefined) return ceiling;
  if (!Number.isSafeInteger(value) || value <= 0 || value > ceiling)
    throw new WebhookTransportError("invalid-request");
  return value;
}

function checkedHeaders(input: WebhookRequest): Readonly<Record<string, string>> {
  if (!input || typeof input.body !== "string" || Buffer.byteLength(input.body) > MAX_REQUEST_BYTES ||
      !input.headers || typeof input.headers !== "object" || Array.isArray(input.headers))
    throw new WebhookTransportError("invalid-request");
  const supplied: Record<string, string> = Object.create(null) as Record<string, string>;
  const entries = Object.entries(input.headers);
  if (entries.length > 16) throw new WebhookTransportError("invalid-request");
  for (const [name, value] of entries) {
    const lower = name.toLowerCase();
    if (!/^(?:x-bark-[a-z0-9-]+|idempotency-key|content-type)$/.test(lower) || lower.length > 64 ||
        typeof value !== "string" || value.length > 1024 || !/^[\x20-\x7e]*$/.test(value) || Object.hasOwn(supplied, lower) ||
        (lower === "content-type" && value !== "application/json"))
      throw new WebhookTransportError("invalid-request");
    supplied[lower] = value;
  }
  return supplied;
}

async function sendPinned(
  target: WebhookTarget, input: WebhookRequest, signal: AbortSignal, maxResponseBytes: number,
): Promise<number> {
  const headers = { ...input.headers, host: target.hostHeader, connection: "close",
    "content-type": "application/json", "content-length": String(Buffer.byteLength(input.body)) };
  const options: RequestOptions = {
    protocol: target.protocol,
    hostname: target.address, // Numeric: no opportunity for a second resolution.
    port: target.port, path: target.path, method: "POST", family: target.family,
    agent: false, headers, signal, maxHeaderSize: 16 * 1024,
  };
  if (target.protocol === "https:") {
    options.rejectUnauthorized = true;
    options.servername = isIP(target.hostname) === 0 ? target.hostname : "";
    options.checkServerIdentity = (_hostname, certificate) => checkServerIdentity(target.hostname, certificate);
  }
  return new Promise<number>((accept, reject) => {
    const fail = (code: WebhookTransportErrorCode): void => reject(new WebhookTransportError(code));
    let req: ClientRequest;
    const onResponse = (res: IncomingMessage): void => {
      let bytes = 0;
      const declared = res.headers["content-length"];
      const tooLarge = (): void => { fail("response-too-large"); res.destroy(); req.destroy(); };
      if (typeof declared === "string" && /^\d+$/.test(declared) && BigInt(declared) > BigInt(maxResponseBytes)) {
        tooLarge();
        return;
      }
      res.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maxResponseBytes) tooLarge();
      });
      res.on("error", () => fail("transport-failed"));
      res.on("aborted", () => fail("transport-failed"));
      res.on("end", () => {
        // A partial or over-limit response is not evidence of delivery, even
        // if the remote supplied a success status.
        if (!res.complete || bytes > maxResponseBytes || res.statusCode === undefined) fail("transport-failed");
        else accept(res.statusCode);
      });
    };
    try {
      req = target.protocol === "https:" ? httpsRequest(options, onResponse) : httpRequest(options, onResponse);
      req.maxHeadersCount = 64;
      req.on("error", () => fail(signal.aborted ? "timeout" : "transport-failed"));
      req.on("upgrade", (_res, socket) => { socket.destroy(); fail("transport-failed"); });
      req.end(input.body);
    } catch { fail("transport-failed"); }
  });
}

/** One POST, no redirects, no response body or remote diagnostic returned. */
export function createWebhookTransport(options: WebhookTransportOptions = {}): WebhookTransport {
  const timeoutMs = tightenedBound(options.timeoutMs, MAX_TIMEOUT_MS);
  const maxResponseBytes = tightenedBound(options.maxResponseBytes, MAX_RESPONSE_BYTES);
  const resolve = options.resolve ?? resolveAll;
  const syntheticLocal = options.syntheticLocal === true;
  return async input => {
    requireReconCompliance("publication");
    if (!input || typeof input.url !== "string") throw new WebhookTransportError("invalid-request");
    // The local receiver mode may never use DNS or public egress.
    if (syntheticLocal && validateWebhookUrl(input.url, true).protocol !== "http:")
      throw new WebhookTransportError("destination-refused");
    // Validate the bounded request before starting network work. Snapshot mutable
    // input before awaiting DNS; caller changes cannot alter the already checked URL.
    const safeRequest: WebhookRequest = { url: input.url, body: input.body, headers: checkedHeaders(input) };
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          reject(new WebhookTransportError("timeout"));
          controller.abort();
        }, timeoutMs);
      });
      const deliver = async (): Promise<number> => {
        const target = await resolveWebhookTarget(safeRequest.url, resolve, syntheticLocal);
        if (controller.signal.aborted) throw new WebhookTransportError("timeout");
        // A profile change while resolving cannot start a previously authorized
        // request once publication becomes unavailable.
        requireReconCompliance("publication");
        return sendPinned(target, safeRequest, controller.signal, maxResponseBytes);
      };
      return await Promise.race([deliver(), deadline]);
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  };
}
