import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { inspect } from "node:util";
import type { EngineOutcome } from "@bark/alerts";
import { ListingWorkflow, type ListingRequest } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import type { FixtureEvent } from "@bark/projection";
import { WebhookInputError, WebhookService, type WebhookServiceOptions } from "../src/service.js";
import { WEBHOOK_REPLAY_WINDOW_SECONDS, signWebhook, validWebhookTime, verifyWebhookSignature } from "../src/signatures.js";
import {
  alertFiredWebhookEvent, listingStatusWebhookEvent, projectObservedWebhookEvent,
  type AlertWebhookAudience, type AlertWebhookSource, type ListingWebhookAudience,
} from "../src/sources.js";
import {
  WebhookTransportError, isPublicWebhookAddress, validateWebhookUrl, type WebhookRequest,
} from "../src/transport.js";
import { WEBHOOK_SCOPES, type SubscriptionInput, type WebhookEvent, type WebhookScope } from "../src/types.js";

/* Cross-module invariants that the per-module files do not pin: an HMAC oracle built from the RFC,
 * address sweeps against a bit-prefix oracle, event identity and disclosure, and the service's
 * limits, scope matrix and revocation. Offline: literal clocks and in-process transports only. */

const synthetic = true as const;
const digest = (...parts: readonly (string | Buffer)[]): Buffer => {
  const sha = createHash("sha256");
  for (const part of parts) sha.update(part);
  return sha.digest();
};
// A SHA-256 digest in base64url has the 43-character shape of a subscription secret.
const fixtureSecret = (label: string): string => digest("bark-webhooks-service-fixture:" + label).toString("base64url");

/** RFC 2104 written out from plain SHA-256: key padded to 64 bytes, inner then outer digest. */
function rfc2104(key: string, message: string): string {
  const block = Buffer.alloc(64);
  block.write(key, "ascii");
  const inner = digest(block.map(byte => byte ^ 0x36) as Buffer, Buffer.from(message, "utf8"));
  return digest(block.map(byte => byte ^ 0x5c) as Buffer, inner).toString("hex");
}

const input: SubscriptionInput = { url: "https://receiver.example/events", scopes: ["project.observed"] };
const event: WebhookEvent = {
  synthetic, id: "observation-one", kind: "project.observed", subjectId: "project-one", observedAt: 10, recipientIds: ["alice"],
};

/** A service whose only transport records requests in memory and answers with `status`. */
function recording(options: Partial<WebhookServiceOptions> = {}, status: () => number = () => 204) {
  const requests: WebhookRequest[] = [];
  const service = new WebhookService({
    synthetic, allows: () => true,
    transport: async request => { requests.push(request); return status(); }, ...options,
  });
  return { service, requests };
}
const refuses = (action: () => unknown, label: string): void =>
  assert.throws(action, error => error instanceof WebhookInputError && error.name === "WebhookInputError" &&
    error.message === "Invalid webhook input or capacity unavailable", label);
const refusedUrl = (url: string, label = url): void =>
  assert.throws(() => validateWebhookUrl(url), error => error instanceof WebhookTransportError &&
    error.code === "destination-refused" && error.message === "destination-refused", label);

// ---------------------------------------------------------------- signatures

test("a signature equals RFC 2104 over timestamp, dot and body, keyed by secret text", () => {
  for (const [label, text, at] of [
    ["one", "", 0], ["two", '{"synthetic":true}', 1_800_000_000], ["three", "caf\u00E9 \u{1F436}\n", 7],
    ["four", "x".repeat(200), Number.MAX_SAFE_INTEGER],
  ] as const) {
    const key = fixtureSecret(label);
    assert.equal(signWebhook(key, text, at), "v1=" + rfc2104(key, at + "." + text), label);
  }
});

test("only the fault-free combination of payload, secret, stamp, signature and receiver clock verifies", () => {
  const at = 1_800_000_000, key = fixtureSecret("matrix"), body = '{"synthetic":true,"deliveryId":"d-1"}';
  const header = signWebhook(key, body, at);
  // Clock offsets straddle both edges: 0 and 300 pass, one second outside either edge does not.
  assert.equal(WEBHOOK_REPLAY_WINDOW_SECONDS, 300);
  const clocks: readonly (readonly [number, boolean])[] = [
    [at - 300, false], [at - 1, false], [at, true], [at + 1, true], [at + 299, true], [at + 300, true], [at + 301, false],
    [at + 600, false],
  ];
  let accepted = 0, tried = 0;
  for (const text of [body, body.replace("d-1", "d-2")]) {
    for (const secret of [key, fixtureSecret("matrix-other")]) {
      for (const stamp of [at, at - 1, at + 1]) {
        for (const signature of [header, signWebhook(key, body, at + 1), signWebhook(fixtureSecret("forger"), body, at)]) {
          for (const [now, inside] of clocks) {
            assert.equal(validWebhookTime(now), true);
            const genuine = text === body && secret === key &&
              ((stamp === at && signature === header) || (stamp === at + 1 && signature === signWebhook(key, body, at + 1)));
            const age = now - stamp;
            const expected = genuine && (stamp === at ? inside : age >= 0 && age <= 300);
            assert.equal(verifyWebhookSignature(secret, text, String(stamp), signature, now), expected,
              inspect({ text, own: secret === key, stamp: stamp - at, now: now - at }));
            tried++;
            if (expected) accepted++;
          }
        }
      }
    }
  }
  assert.equal(tried, 2 * 2 * 3 * 3 * 8);
  // Four in-window clocks for the first signature; the one stamped a second later passes +1, +299, +300 and +301.
  assert.equal(accepted, 8);
});

test("every attempt the worker sends expires exactly 300 seconds after its own stamp", async () => {
  const { service, requests } = recording({ maxAttempts: 3, baseDelaySeconds: 600, maxDelaySeconds: 600, random: () => 0 }, () => 503);
  const alice = service.create("alice", input);
  const bob = service.create("bob", input);
  assert.equal(service.enqueue({ ...event, recipientIds: ["alice"] }, 1_000), 1);
  // Retries wait half of 600 seconds, so each earlier signature is then on its last second.
  for (const now of [1_000, 1_300, 1_600]) assert.equal(await service.runDue(now), 1);
  assert.deepEqual(requests.map(row => row.headers["x-bark-timestamp"]), ["1000", "1300", "1600"]);
  for (const { body, headers } of requests) {
    const stamp = headers["x-bark-timestamp"], at = Number(stamp), signature = headers["x-bark-signature"];
    const verdicts = [-1, 0, 300, 301].map(age => verifyWebhookSignature(alice.secret, body, stamp, signature, at + age));
    assert.deepEqual(verdicts, [false, true, true, false], stamp);
    // Another subscription's secret never authenticates it, even at the same URL.
    assert.equal(verifyWebhookSignature(bob.secret, body, stamp, signature, at), false);
  }
});

// ---------------------------------------------------------------- destination addresses

const v4Bits = (address: string): string =>
  address.split(".").map(octet => Number(octet).toString(2).padStart(8, "0")).join("");
/** Unlike the source's division arithmetic, each refused block is a leading bit string. */
const refusedV4 = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24",
  "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
  "224.0.0.0/3", "168.63.129.16/32",
].map(block => { const [base, bits] = block.split("/"); return v4Bits(base!).slice(0, Number(bits)); });
const oracleV4 = (address: string): boolean => {
  const bits = v4Bits(address);
  return !refusedV4.some(prefix => bits.startsWith(prefix));
};

test("the IPv4 filter matches a bit-prefix oracle on every /16 and every split /24", () => {
  const counts = { public: 0, refused: 0 };
  const check = (address: string): void => {
    const expected = oracleV4(address);
    if (isPublicWebhookAddress(address) !== expected) assert.fail(address + " should be " + (expected ? "public" : "refused"));
    counts[expected ? "public" : "refused"]++;
  };
  for (let a = 0; a < 256; a++) for (let b = 0; b < 256; b++) check(`${a}.${b}.77.1`);
  // 0/8, 10/8, 127/8 and 224/3 (35 x 256), 100.64/10 (64), 172.16/12 (16), 198.18/15 (2), and two single /16 blocks.
  assert.deepEqual(counts, { public: 65_536 - 9_044, refused: 9_044 });
  for (const wide of ["192.0", "192.88", "198.51", "203.0", "168.63"]) {
    for (let c = 0; c < 256; c++) for (const d of [0, 15, 16, 17, 255]) check(`${wide}.${c}.${d}`);
  }
  // The second sweep adds five /24 blocks at five hosts each and the single provider address.
  assert.equal(counts.refused, 9_044 + 5 * 5 + 1);
});

test("the IPv6 filter matches a bit-prefix oracle on every first hextet and every 2001 second hextet", () => {
  const bits = (first: number, second: number): string =>
    first.toString(2).padStart(16, "0") + second.toString(2).padStart(16, "0");
  const carved = [bits(0x2001, 0).slice(0, 23), bits(0x2001, 0x0db8), bits(0x2002, 0).slice(0, 16), bits(0x3fff, 0).slice(0, 16)];
  let admitted = 0;
  const check = (first: number, second: number): void => {
    const prefix = bits(first, second);
    const expected = prefix.startsWith("001") && !carved.some(block => prefix.startsWith(block));
    const address = `${first.toString(16)}:${second.toString(16)}::1`;
    if (isPublicWebhookAddress(address) !== expected) assert.fail(address + " should be " + (expected ? "public" : "refused"));
    if (expected) admitted++;
  };
  for (let first = 0; first < 0x10000; first++) check(first, 0x1234);
  // 2000::/3 holds 8,192 first hextets, less 2002 and 3fff.
  assert.equal(admitted, 8_190);
  for (let second = 0; second < 0x10000; second++) check(0x2001, second);
  assert.equal(admitted, 8_190 + 0x10000 - 0x200 - 1);
});

test("no IPv4 address, public or private, is admitted inside an IPv6 wrapper form", () => {
  for (const address of [
    "127.0.0.1", "10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.255", "192.168.0.1", "192.168.255.255",
    "169.254.169.254", "224.0.0.1", "239.255.255.255", "8.8.8.8",
  ]) {
    const [a, b, c, d] = address.split(".").map(Number) as [number, number, number, number];
    const hex = ((a << 8) | b).toString(16) + ":" + ((c << 8) | d).toString(16);
    for (const wrapped of [
      "::ffff:" + address, "::ffff:" + hex, "::FFFF:" + hex.toUpperCase(), "0:0:0:0:0:ffff:" + hex, "::" + address,
      "64:ff9b::" + address, "2002:" + hex + "::1",
    ]) {
      assert.equal(isPublicWebhookAddress(wrapped), false, wrapped);
      refusedUrl("https://[" + wrapped + "]/hook");
    }
    // The bare form decides alone: only the one public sample passes as itself.
    if (address === "8.8.8.8") assert.equal(validateWebhookUrl("https://" + address + "/hook").hostname, address);
    else refusedUrl("https://" + address + "/hook");
  }
});

test("credentials and cleartext are refused on every kind of host, and the service throws its own error", () => {
  const { service } = recording();
  const local = new WebhookService({ synthetic, syntheticLocal: true });
  for (const host of ["receiver.example", "8.8.8.8", "[2606:4700::1111]", "127.0.0.1", "[::1]", "10.0.0.1"]) {
    const bad = ["user@", "user:word@", ":word@", ":@", "@", "us%40er@", "a@b@", "user%40"].map(user => "https://" + user + host + "/hook");
    bad.push("http://" + host + "/hook", "HTTP://" + host + "/hook", "http://user@" + host + "/hook");
    for (const url of bad) {
      refusedUrl(url);
      // The transport's typed error must not cross the service boundary.
      refuses(() => service.create("alice", { ...input, url }), url);
    }
    // Loopback permission never extends to a URL carrying credentials.
    refuses(() => local.create("alice", { ...input, url: "http://user@" + host + "/hook" }), host);
  }
  assert.equal(local.create("alice", { ...input, url: "http://[::1]:8080/hook" }).subscription.url, "http://[::1]:8080/hook");
  assert.deepEqual(service.list("alice"), []);
});

// ---------------------------------------------------------------- event builders

const clock = "2026-12-05T10:00:00.999Z";
const at = Math.floor(Date.parse(clock) / 1000);
const launch: FixtureEvent = {
  synthetic, id: "leak-signature:bark:launch:0", kind: "launch", signature: "leak-signature", source: "bark", index: 0, slot: 11,
  blockTime: at, observedAt: clock, chain: "solana-localnet", commitment: "finalized", projectId: "sample-project",
  mint: "leak-mint", programId: "leak-program", payload: { type: "launch", creatorAddress: "leak-creator" },
};
const launchAudience = {
  synthetic, sourceEventId: launch.id, projectId: launch.projectId, chain: launch.chain, recipientIds: ["bob", "alice", "bob"],
};
function decidedListing(): { workflow: ListingWorkflow; audience: ListingWebhookAudience } {
  const request = { id: "sample-request", projectId: "sample-project", asset: { chain: launch.chain, address: "leak-asset" },
    evidenceRefs: ["leak-evidence"] };
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => clock), {
    synthetic, legacyListing: () => null, independentReviewer: () => true,
    assetOf: () => ({ asset: request.asset, origin: { status: "observed", value: "bark-launched",
      evidence: { id: "leak-origin", source: "fixture", observedAt: clock } } }),
  });
  workflow.submit(request, "leak-requester", clock);
  workflow.startReview(request.id, "leak-reviewer", clock);
  workflow.decide(request.id, "leak-decider", clock);
  return { workflow, audience: { synthetic, requestId: request.id, projectId: request.projectId, occurrence: "decision",
    recipientIds: ["bob", "alice", "bob"] } };
}
function firing(engineId: string, eventKey: string, ruleId = "sample-rule", observedAt = at) {
  const outcome: EngineOutcome = {
    eventKey, fired: [ruleId], suppressed: [{ ruleId: "leak-suppressed", reason: "leak-reason" }], duplicate: false, sent: 0, failed: 1,
    outcomes: [{ ruleId, results: [] }] as unknown as EngineOutcome["outcomes"],
  };
  const source: AlertWebhookSource = { synthetic, engineId, outcome, observedAt };
  const audience: AlertWebhookAudience = { synthetic, engineId, sourceEventId: eventKey, ruleId, recipientIds: ["bob", "alice", "bob"] };
  return { source, audience, build: () => alertFiredWebhookEvent(source, audience) };
}
function builtEvents(): readonly WebhookEvent[] {
  const { workflow, audience } = decidedListing();
  const built = [
    projectObservedWebhookEvent(launch, launchAudience), listingStatusWebhookEvent(workflow, audience),
    firing("leak-engine", "leak-event").build(),
  ];
  return built.map(row => { assert.ok(row); return row; });
}

test("the three builders cover the closed scope list with one exact minimal shape", () => {
  const built = builtEvents();
  assert.deepEqual(built.map(row => row.kind), WEBHOOK_SCOPES);
  assert.equal(Object.isFrozen(WEBHOOK_SCOPES), true);
  assert.deepEqual(built.map(row => row.subjectId), ["sample-project", "sample-project", "sample-rule"]);
  for (const row of built) {
    assert.deepEqual(Object.keys(row).sort(), ["id", "kind", "observedAt", "recipientIds", "subjectId", "synthetic"]);
    assert.equal(row.synthetic, true);
    assert.match(row.id, new RegExp("^" + row.kind.replaceAll(".", "\\.") + ":[0-9a-f]{64}$"));
    // The listing time carries 999 ms and floors, so no event is stamped ahead of its source.
    assert.equal(row.observedAt, at);
    assert.deepEqual(row.recipientIds, ["alice", "bob"]);
    assert.doesNotMatch(JSON.stringify(row), /leak/);
  }
  assert.equal(new Set(built.map(row => row.id)).size, 3);
});

test("each built event reaches exactly the subscription holding its scope, with a closed body", async () => {
  const { service, requests } = recording();
  for (const scope of WEBHOOK_SCOPES) service.create("alice", { url: "https://receiver.example/" + scope, scopes: [scope] });
  const built = builtEvents();
  for (const row of built) {
    // Admission is not looser than the shape: one second before the observation is refused.
    refuses(() => service.enqueue(row, at - 1), row.kind);
  }
  for (const row of built) {
    // An extra field on the source object cannot ride along into the wire body.
    assert.equal(service.enqueue({ ...row, amount: "leak-amount" } as WebhookEvent, at), 1, row.kind);
  }
  assert.equal(await service.runDue(at), 3);
  assert.deepEqual(requests.map(row => row.url), WEBHOOK_SCOPES.map(scope => "https://receiver.example/" + scope));
  requests.forEach((request, index) => {
    const row = built[index]!;
    assert.equal(request.body, JSON.stringify({ synthetic, deliveryId: request.headers["idempotency-key"], eventId: row.id,
      kind: row.kind, subjectId: row.subjectId, observedAt: row.observedAt }));
    assert.doesNotMatch(request.body, /leak|alice|bob/);
  });
});

test("event identity keeps field boundaries apart and depends only on the occurrence itself", () => {
  // Colons are legal inside every identifier, so joined text would merge these two firings.
  const left = firing("engine:a", "b").build(), right = firing("engine", "a:b").build();
  assert.ok(left && right);
  assert.notEqual(left.id, right.id);
  assert.equal(left.id, "alert.fired:" + digest('["engine:a","b","sample-rule"]').toString("hex"));
  const base = firing("engine", "key");
  const narrowed = alertFiredWebhookEvent({ ...base.source, observedAt: at + 5 }, { ...base.audience, recipientIds: ["carol"] });
  assert.equal(narrowed?.id, base.build()?.id);
  assert.deepEqual([narrowed?.observedAt, narrowed?.recipientIds], [at + 5, ["carol"]]);
  assert.notEqual(firing("engine", "key", "other-rule").build()?.id, base.build()?.id);
});

test("builders return null for unusable audiences, times and inconsistent outcomes", () => {
  const { source, audience } = firing("engine", "key");
  assert.ok(alertFiredWebhookEvent(source, audience));
  const { workflow, audience: listingAudience } = decidedListing();
  const sparse = ["alice"];
  sparse.length = 2;
  for (const change of [
    { recipientIds: [] }, { recipientIds: ["alice", ""] }, { recipientIds: ["-alice"] }, { recipientIds: ["a".repeat(201)] },
    { recipientIds: sparse }, { recipientIds: "alice" }, { recipientIds: undefined }, { synthetic: false }, { synthetic: "true" },
  ]) {
    assert.equal(alertFiredWebhookEvent(source, { ...audience, ...change } as AlertWebhookAudience), null, inspect(change));
    assert.equal(listingStatusWebhookEvent(workflow, { ...listingAudience, ...change } as ListingWebhookAudience), null, inspect(change));
    assert.equal(projectObservedWebhookEvent(launch, { ...launchAudience, ...change } as typeof launchAudience), null, inspect(change));
  }
  // 8.64e12 seconds is the last instant a JavaScript date can represent.
  assert.equal(firing("engine", "key", "rule", 8_640_000_000_000).build()?.observedAt, 8_640_000_000_000);
  for (const time of [8_640_000_000_001, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, "10"]) {
    assert.equal(firing("engine", "key", "rule", time as number).build(), null, inspect(time));
  }
  const { outcome } = source;
  for (const change of [
    { fired: ["sample-rule", "sample-rule"] }, { fired: ["sample-rule", "second-rule"] }, { fired: [] },
    { suppressed: [{ ruleId: "sample-rule", reason: "cooldown" }] }, { suppressed: [null] }, { suppressed: undefined },
    { outcomes: [{ ruleId: "second-rule" }] }, { duplicate: undefined }, { eventKey: "other" },
  ]) {
    assert.equal(alertFiredWebhookEvent({ ...source, outcome: { ...outcome, ...change } as EngineOutcome }, audience), null, inspect(change));
  }
  // A look-alike object is not the validated journal, whatever it answers.
  const forged = { get: (id: string) => workflow.get(id) } as unknown as ListingWorkflow;
  assert.equal(listingStatusWebhookEvent(forged, listingAudience), null);
});

// ---------------------------------------------------------------- service

test("every numeric service option accepts its two bounds and refuses one step outside", () => {
  const build = (options: object): WebhookService => new WebhookService({ synthetic, ...options } as WebhookServiceOptions);
  const bounds: readonly (readonly [string, number, number, object])[] = [
    ["maxAttempts", 1, 10, {}], ["baseDelaySeconds", 2, 3600, { maxDelaySeconds: 86_400 }],
    ["maxDelaySeconds", 7, 86_400, { baseDelaySeconds: 7 }], ["maxSubscriptions", 1, 1_000, {}],
    ["maxDeliveries", 1, 10_000, {}], ["maxBatch", 1, 1_000, {}],
  ];
  for (const [name, low, high, rest] of bounds) {
    for (const value of [low, high]) assert.ok(build({ ...rest, [name]: value }) instanceof WebhookService, name + " " + value);
    for (const value of [low - 1, high + 1, low + 0.5, Number.NaN, Number.POSITIVE_INFINITY, String(low)]) {
      refuses(() => build({ ...rest, [name]: value }), name + " " + inspect(value));
    }
  }
  for (const options of [
    { synthetic: false }, { synthetic: 1 }, { synthetic: undefined }, { syntheticLocal: "true" }, { transport: {} },
    { allows: true }, { random: 0.5 }, { marketAlerts: {} },
  ]) refuses(() => build(options), inspect(options));
  refuses(() => new WebhookService(undefined as unknown as WebhookServiceOptions), "missing options");
});

test("each non-empty scope set admits its own kinds only, and any other scope list is refused", () => {
  let admitted = 0;
  for (let mask = 1; mask < 2 ** WEBHOOK_SCOPES.length; mask++) {
    const scopes = WEBHOOK_SCOPES.filter((_, index) => (mask & (1 << index)) !== 0);
    const { service } = recording();
    assert.deepEqual(service.create("alice", { ...input, scopes }).subscription.scopes, scopes);
    for (const kind of WEBHOOK_SCOPES) {
      const count = service.enqueue({ ...event, id: "event-" + kind, kind }, 10);
      assert.equal(count, scopes.includes(kind) ? 1 : 0, scopes.join() + " <- " + kind);
      admitted += count;
    }
  }
  assert.equal(admitted, 12);
  const { service } = recording();
  const { subscription } = service.create("alice", input);
  const sparse: WebhookScope[] = ["project.observed"];
  sparse.length = 2;
  for (const scopes of [
    [], sparse, [...WEBHOOK_SCOPES, "project.observed"], ["alert.fired", "alert.fired"], ["*"], ["Project.Observed"],
    ["project.observed "], ["project"], ["__proto__"], [["alert.fired"]], [null], new Set(WEBHOOK_SCOPES), "alert.fired", undefined,
  ]) {
    const malformed = { ...input, scopes } as unknown as SubscriptionInput;
    refuses(() => service.create("alice", malformed), inspect(scopes));
    refuses(() => service.update("alice", subscription.id, malformed), inspect(scopes));
  }
  for (const malformed of [null, undefined, {}, { ...input, url: new URL(input.url) }, { ...input, url: "" }]) {
    refuses(() => service.create("alice", malformed as SubscriptionInput), inspect(malformed));
  }
  // No refused call left a row or changed the existing one.
  assert.deepEqual(service.list("alice"), [subscription]);
});

test("a malformed owner or subscription id throws, while a well-formed unknown one is absent", () => {
  const { service } = recording();
  const { subscription } = service.create("alice", input);
  const calls: readonly (readonly [string, (owner: string, id: string) => unknown, unknown])[] = [
    ["get", (owner, id) => service.get(owner, id), null], ["logs", (owner, id) => service.logs(owner, id), null],
    ["update", (owner, id) => service.update(owner, id, input), null], ["delete", (owner, id) => service.delete(owner, id), false],
  ];
  for (const [name, call, absent] of calls) {
    for (const bad of ["", " ", "-a", "a b", "a/b", "a\n", "\u00E9", "a".repeat(201), null, undefined, 7]) {
      refuses(() => call(bad as string, subscription.id), name + " owner " + inspect(bad));
      refuses(() => call("alice", bad as string), name + " id " + inspect(bad));
    }
    // Another owner's id and an id that never existed are indistinguishable.
    assert.equal(call("bob", subscription.id), absent, name);
    assert.equal(call("alice", "never-created"), absent, name);
    assert.equal(call("a".repeat(200), subscription.id), absent, name);
  }
  // Absence is decided before the new input is read, so a probe learns nothing from validation.
  assert.equal(service.update("bob", subscription.id, { url: "http://10.0.0.1/", scopes: [] }), null);
  assert.deepEqual(service.get("alice", subscription.id), subscription);
});

test("revocation is final, repeatable and limited to one subscription", async () => {
  const { service, requests } = recording({ maxSubscriptions: 2, maxDeliveries: 2 });
  const first = service.create("alice", { ...input, url: "https://receiver.example/first" });
  const second = service.create("alice", { ...input, url: "https://receiver.example/second" });
  refuses(() => service.create("bob", input), "capacity is shared");
  assert.equal(service.enqueue(event, 10), 2);
  const extra = { ...event, id: "observation-two" };
  refuses(() => service.enqueue(extra, 10), "the queue is full");
  assert.equal(service.delete("bob", first.subscription.id), false);
  assert.deepEqual([1, 2, 3].map(() => service.delete("alice", first.subscription.id)), [true, false, false]);
  assert.equal(service.get("alice", first.subscription.id), null);
  assert.equal(service.update("alice", first.subscription.id, input), null);
  assert.equal(service.logs("alice", first.subscription.id), null);
  assert.deepEqual(service.list("alice"), [second.subscription]);
  // The queued copy went with the subscription, freeing its queue slot; the sibling's copies are still sent.
  assert.equal(service.enqueue(extra, 10), 1);
  assert.equal(await service.runDue(10), 2);
  assert.deepEqual(requests.map(row => row.url), Array(2).fill("https://receiver.example/second"));
  // The freed slot yields a new identity and secret, and the old occurrence is a new delivery for it.
  const again = service.create("alice", { ...input, url: "https://receiver.example/first" });
  assert.notEqual(again.subscription.id, first.subscription.id);
  assert.notEqual(again.secret, first.secret);
  assert.deepEqual(service.logs("alice", again.subscription.id), []);
  assert.equal(service.enqueue(event, 11), 1);
  assert.equal(await service.runDue(11), 1);
  const last = requests.at(-1)!;
  assert.notEqual(last.headers["idempotency-key"], requests[0]!.headers["idempotency-key"]);
  const verify = (secret: string): boolean =>
    verifyWebhookSignature(secret, last.body, "11", last.headers["x-bark-signature"]!, 11);
  assert.deepEqual([verify(again.secret), verify(first.secret), verify(second.secret)], [true, false, false]);
});

test("repeated enqueue is idempotent per subscription, so a widened audience adds only the newcomers", async () => {
  const { service, requests } = recording();
  for (const owner of ["alice", "bob"]) service.create(owner, { ...input, url: "https://receiver.example/" + owner });
  assert.equal(service.enqueue(event, 10), 1);
  assert.equal(service.enqueue({ ...event, recipientIds: ["bob", "alice", "bob"] }, 10), 1);
  assert.equal(service.enqueue({ ...event, recipientIds: ["alice", "bob"] }, 10), 0);
  // Same occurrence id with different content is a conflict, before and after delivery.
  refuses(() => service.enqueue({ ...event, observedAt: 9 }, 10), "conflicting time");
  assert.equal(await service.runDue(10), 2);
  refuses(() => service.enqueue({ ...event, observedAt: 9 }, 10), "conflicting time after delivery");
  assert.equal(service.enqueue(event, 11), 0);
  assert.equal(await service.runDue(11), 0);
  assert.deepEqual(requests.map(row => row.url), ["https://receiver.example/alice", "https://receiver.example/bob"]);
  // Creation is not idempotent: the same input twice is two subscriptions with separate secrets.
  const one = service.create("carol", input), two = service.create("carol", input);
  assert.notEqual(one.subscription.id, two.subscription.id);
  assert.notEqual(one.secret, two.secret);
  assert.equal(service.enqueue({ ...event, recipientIds: ["carol"] }, 12), 2);
});

test("a real change cancels queued copies, an unchanged or refused update keeps them", async () => {
  const { service, requests } = recording();
  const { subscription } = service.create("alice", input);
  assert.equal(service.enqueue(event, 10), 1);
  refuses(() => service.update("alice", subscription.id, { ...input, url: "https://10.0.0.1/" }), "private address");
  assert.deepEqual(service.get("alice", subscription.id), subscription);
  assert.equal(await service.runDue(10), 1);
  assert.equal(requests.length, 1);
  // Repeating an identical update returns the same view each time.
  assert.deepEqual(service.update("alice", subscription.id, input), subscription);
  assert.deepEqual(service.update("alice", subscription.id, input), subscription);
  // An update that changes nothing leaves the queued copy alone, so the subscriber still receives it, once.
  assert.equal(service.enqueue({ ...event, id: "observation-two" }, 11), 1);
  assert.deepEqual(service.update("alice", subscription.id, input), subscription);
  assert.equal(service.enqueue({ ...event, id: "observation-two" }, 11), 0);
  assert.equal(await service.runDue(11), 1);
  assert.equal(await service.runDue(12), 0);
  assert.deepEqual(service.logs("alice", subscription.id)!.map(row => row.outcome), ["delivered", "delivered"]);
  assert.equal(JSON.parse(requests[1]!.body).eventId, "observation-two");
  // A change of either field cancels what waits, and nothing more is sent.
  assert.equal(service.enqueue({ ...event, id: "observation-three" }, 13), 1);
  service.update("alice", subscription.id, { ...input, scopes: ["project.observed", "alert.fired"] });
  assert.equal(await service.runDue(13), 0);
  assert.equal(service.enqueue({ ...event, id: "observation-four" }, 14), 1);
  service.update("alice", subscription.id, { url: "https://receiver.example/moved", scopes: ["project.observed", "alert.fired"] });
  assert.equal(await service.runDue(14), 0);
  assert.deepEqual(service.logs("alice", subscription.id)!.map(row => row.outcome), ["delivered", "delivered", "cancelled", "cancelled"]);
  assert.equal(requests.length, 2);
});

test("callers hold copies: mutating inputs, results or the source event changes nothing stored", async () => {
  const seen: WebhookEvent[] = [];
  const { service, requests } = recording({ allows: (_owner, row) => { seen.push(row); return true; } });
  const scopes: WebhookScope[] = ["project.observed"];
  const { subscription } = service.create("alice", { url: input.url, scopes });
  scopes[0] = "alert.fired";
  const views = [subscription, service.get("alice", subscription.id)!, service.list("alice")[0]!];
  for (const view of views) (view.scopes as WebhookScope[]).push("alert.fired");
  assert.deepEqual(service.get("alice", subscription.id)?.scopes, ["project.observed"]);
  const mutable = { ...event, recipientIds: ["alice", "mallory"] };
  assert.equal(service.enqueue(mutable, 10), 1);
  mutable.subjectId = "project-two";
  mutable.recipientIds.length = 0;
  assert.equal(await service.runDue(10), 1);
  assert.equal(JSON.parse(requests[0]!.body).subjectId, "project-one");
  service.logs("alice", subscription.id)!.length = 0;
  assert.equal(service.logs("alice", subscription.id)!.length, 1);
  // The permission port sees a frozen event naming only the owner in question.
  assert.equal(seen.length, 2);
  for (const row of seen) {
    assert.deepEqual(row, { ...event, recipientIds: ["alice"] });
    assert.equal(Object.isFrozen(row) && Object.isFrozen(row.recipientIds), true);
  }
});

test("only a literal true from the permission port admits an event", () => {
  for (const answer of [false, undefined, null, 1, "true", {}, Promise.resolve(true)]) {
    const { service } = recording({ allows: (() => answer) as unknown as () => boolean });
    service.create("alice", input);
    assert.equal(service.enqueue(event, 10), 0, inspect(answer));
  }
  const throwing = recording({ allows: () => { throw new Error("synthetic"); } }).service;
  throwing.create("alice", input);
  assert.equal(throwing.enqueue(event, 10), 0);
  // The same setup with a true answer does queue it.
  const { service } = recording();
  service.create("alice", input);
  assert.equal(service.enqueue(event, 10), 1);
});

test("enqueue bounds the audience, reserves the market namespace and keeps its clock monotonic", () => {
  const { service } = recording();
  service.create("alice", input);
  service.create("alice", { ...input, scopes: ["alert.fired"] });
  const crowd = Array.from({ length: 1_000 }, (_, index) => index === 999 ? "alice" : "user-" + index);
  const marked = { ...event, kind: "alert.fired", id: "market-alert:" + "a".repeat(64), marketAlert: true };
  for (const malformed of [
    { ...event, recipientIds: [...crowd, "user-1000"] }, { ...event, recipientIds: [] }, { ...event, id: "a b" },
    { ...event, subjectId: "" }, { ...event, observedAt: -1 }, { ...event, id: marked.id }, { ...event, marketAlert: true },
    { ...event, marketAlert: false }, { ...marked, kind: "project.observed" }, { ...marked, id: "market-alert:" + "A".repeat(64) },
    { ...marked, id: marked.id + "0" }, { ...marked, recipientIds: ["alice", "bob"] }, null, undefined,
  ]) refuses(() => service.enqueue(malformed as WebhookEvent, 5_000), inspect(malformed, { maxArrayLength: 2 }));
  // Those refusals came at 5,000 yet did not move the clock, so 10 is still acceptable.
  assert.equal(service.enqueue({ ...event, recipientIds: crowd }, 10), 1);
  // A well-formed market event without the bound notification engine matches nothing.
  assert.equal(service.enqueue(marked as WebhookEvent, 20), 0);
  refuses(() => service.enqueue({ ...event, id: "observation-late" }, 19), "backwards clock");
  assert.equal(service.enqueue({ ...event, id: "observation-late" }, 20), 1);
  // The retry delay must still fit below the largest safe integer.
  refuses(() => service.enqueue({ ...event, id: "observation-end" }, Number.MAX_SAFE_INTEGER - 299), "no room for a retry");
  assert.equal(service.enqueue({ ...event, id: "observation-end" }, Number.MAX_SAFE_INTEGER - 300), 1);
});

test("only a complete 2xx status counts as delivered, and an unusable status is recorded as absent", async () => {
  const outcomes: readonly (readonly [unknown, "delivered" | "dead-letter", number | undefined])[] = [
    [199, "dead-letter", 199], [200, "delivered", 200], [299, "delivered", 299], [300, "dead-letter", 300],
    [302, "dead-letter", 302], [100, "dead-letter", 100], [599, "dead-letter", 599], [99, "dead-letter", undefined],
    [600, "dead-letter", undefined], [200.5, "dead-letter", undefined], [Number.NaN, "dead-letter", undefined],
    ["200", "dead-letter", undefined], [undefined, "dead-letter", undefined],
  ];
  for (const [answer, outcome, status] of outcomes) {
    const { service } = recording({ maxAttempts: 1 }, () => answer as number);
    const { subscription } = service.create("alice", input);
    service.enqueue(event, 10);
    assert.equal(await service.runDue(10), 1);
    const [log, ...rest] = service.logs("alice", subscription.id)!;
    assert.deepEqual([log?.outcome, log?.status, rest.length], [outcome, status, 0], inspect(answer));
    assert.equal(Object.hasOwn(log!, "status"), status !== undefined, inspect(answer));
  }
});

test("a URL that grows past the length limit when canonicalised is refused, never stored", () => {
  // The limit holds for the percent-encoded href, because that is what is stored and what the transport checks again.
  const base = "https://receiver.example/";
  const supplied = base + "\u00E9".repeat(400), href = base + "%C3%A9".repeat(400);
  assert.ok(supplied.length < 2_048 && href.length > 2_048);
  assert.equal(validateWebhookUrl(supplied).href, href);
  refusedUrl(href, "canonical href");
  const { service } = recording();
  refuses(() => service.create("alice", { ...input, url: supplied }), "create");
  assert.deepEqual(service.list("alice"), []);
  // A shorter path of the same kind is stored, and its own view stays valid after a round trip.
  const short = service.create("alice", { ...input, url: base + "\u00E9" }).subscription;
  assert.equal(validateWebhookUrl(short.url).href, short.url);
  refuses(() => service.update("alice", short.id, { ...input, url: supplied }), "update");
  assert.deepEqual(service.list("alice"), [short]);
  assert.deepEqual(service.update("alice", short.id, { url: short.url, scopes: short.scopes }), short);
});
