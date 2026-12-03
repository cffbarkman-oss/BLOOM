/** Exercise the implemented local service contracts with synthetic fixtures only. */
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { InMemoryCommunityRepository, PostingService, type CommunityIdentity, type CommunityRecord } from "@bark/community";
import { inMemoryCaseRepository, replayCase, type CaseEntry } from "@bark/support";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { evidenceView } from "@bark/market";
import { PAPER_MODE, referenceDisclosure } from "@bark/paper";
import { draftFixture, draftPath, withSyntheticServer } from "./service-fixtures.synthetic.js";
import type { ScenarioAction } from "./action-context.js";

export const serviceActions: Record<string, ScenarioAction> = {
  async "api-double-submit"(ctx) {
    return withSyntheticServer(ctx, { scopes: ["launchpad:draft"] }, async fixture => {
      const body = draftFixture(ctx);
      const key = ctx.nextId("idempotency");

      const missing = await fixture.request(draftPath, body, null);
      assert.equal(missing.status, 400);
      assert.equal(missing.body.error?.code, "bad_request");
      assert.equal(fixture.draftCalls(), 0);

      const first = await fixture.request(draftPath, body, key);
      assert.equal(first.body.synthetic, true);
      assert.equal(first.body.mode, "paper");
      const replay = await fixture.request(draftPath, body, key);
      const conflict = await fixture.request(draftPath, { ...body, identity: {
        ...body.identity, name: "SYNTHETIC different draft",
      } }, key);
      assert.equal(conflict.body.error?.code, "idempotency-conflict");
      return {
        first: first.status, replay: replay.status,
        sameResponse: isDeepStrictEqual(first.body, replay.body),
        conflict: conflict.status, draftCalls: fixture.draftCalls(),
      };
    });
  },

  async "api-scope"(ctx) {
    return withSyntheticServer(ctx, { scopes: ["launchpad:read"] }, async fixture => {
      const key = ctx.nextId("idempotency");
      const draft = await fixture.request(draftPath, draftFixture(ctx), key);
      const path = "/launchpad/projects/" + encodeURIComponent(fixture.projectId);
      const consent = await fixture.request(path + "/consent?mode=paper", {}, key);
      const claim = await fixture.request(path + "/claims?mode=paper", {}, key);
      for (const response of [draft, consent, claim]) assert.equal(response.body.error?.code, "unauthorized");
      return { draft: draft.status, consent: consent.status, claim: claim.status, draftCalls: fixture.draftCalls() };
    });
  },

  async "api-unknown-outcome"(ctx) {
    return withSyntheticServer(ctx, { scopes: ["launchpad:draft"], unknownOutcome: true }, async fixture => {
      const key = ctx.nextId("idempotency");
      const body = draftFixture(ctx);
      const first = await fixture.request(draftPath, body, key);
      const replay = await fixture.request(draftPath, body, key);
      // Server-generated correlation ids are inspected but not copied into the
      // deterministic result. No diagnostic/provider payload is persisted.
      for (const response of [first, replay]) {
        assert.ok(response.body.error?.requestId);
        assert.equal(response.body.mode, "paper");
        assert.ok(!JSON.stringify(response.body).includes("SYNTHETIC uncertain draft result"));
      }
      return {
        first: first.status, replay: replay.status,
        firstCode: first.body.error?.code, replayCode: replay.body.error?.code,
        draftCalls: fixture.draftCalls(),
      };
    });
  },

  "community-announcement"(ctx) {
    const projectId = ctx.nextId("project");
    const owner: CommunityIdentity = {
      principalId: ctx.nextId("creator"),
      credential: { id: ctx.nextId("community-identity"), scopes: ["read"] },
      roles: [{ role: "creator", projectId }],
      chatProjects: [projectId],
    };
    const member: CommunityIdentity = {
      principalId: ctx.nextId("member"),
      credential: { id: ctx.nextId("community-identity"), scopes: ["read"] },
      roles: [],
      chatProjects: [projectId],
    };
    const repo = new InMemoryCommunityRepository<CommunityRecord>(() => ctx.iso());
    const service = new PostingService(repo, () => ctx.now());
    const input = {
      projectId, kind: "announcement", text: "SYNTHETIC community announcement",
      source: { origin: "bark" }, idempotencyKey: ctx.nextId("announcement"),
    } as const;
    const first = service.post(owner, input);
    const replay = service.post(owner, input);
    assert.throws(() => service.post(member, input), /grant/);
    return {
      sameRecord: isDeepStrictEqual(first, replay), recordCount: repo.all().length,
      attribution: first.attribution.statement, nonCreatorRejected: true,
    };
  },

  "support-audit"(ctx) {
    const repo = inMemoryCaseRepository(() => ctx.iso());
    const receipt = { kind: "receipt", id: ctx.nextId("receipt") } as const;
    const opening: Extract<CaseEntry, { type: "opened" }> = {
      synthetic: true, id: ctx.nextId("entry"), caseId: ctx.nextId("case"),
      actorId: ctx.nextId("requester"), role: "requester", at: ctx.iso(),
      type: "opened", category: "trading", subjectId: ctx.nextId("account"),
      summary: "SYNTHETIC disputed receipt", financialImpact: "unknown", references: [receipt],
    };
    repo.append(opening, 0);
    const attemptedResolution: CaseEntry = {
      synthetic: true, id: ctx.nextId("entry"), caseId: opening.caseId,
      actorId: ctx.nextId("support-agent"), role: "support-agent", at: ctx.iso(),
      type: "status-changed", status: "resolved",
      resolution: { summary: "SYNTHETIC attempted resolution", evidence: [{ reference: receipt, state: "unknown" }] },
    };
    assert.throws(() => repo.append(attemptedResolution, 1), /Financial impact is unknown/);
    const history = repo.history(opening.caseId);
    const record = repo.get(opening.caseId);
    assert.ok(record);
    return {
      replayMatches: isDeepStrictEqual(record, replayCase(history)), status: record.status,
      financialImpact: record.financialImpact, entries: history.length, unresolvedResolutionRejected: true,
    };
  },

  "missing-evidence"(ctx) {
    // An observed project identity does not imply any risk observation.
    const address = evidence("fact", "synthetic-address", {
      state: "observed", value: { chain: "simulation", address: ctx.nextId("token") },
    });
    const view = evidenceView({ evidence, createEvidenceBundle }, ctx.nextId("project"), address, [], ctx.now());
    assert.equal(view.state, "unknown");
    const entry = view.bundle?.entries[0];
    assert.ok(entry);
    assert.equal(view.bundle?.entries.length, 1);
    assert.deepEqual(view.bundle?.grade.dataQuality, { observed: 0, unknown: 1, unavailable: 0 });
    return { state: entry.state, value: entry.value, confidence: entry.confidence, coverage: entry.coverage };
  },

  "paper-disclosure"(ctx) {
    const disclosure = referenceDisclosure(ctx.seed);
    assert.equal(disclosure.simulated, true);
    return {
      mode: PAPER_MODE, verification: disclosure.verification,
      deterministic: isDeepStrictEqual(disclosure, referenceDisclosure(ctx.seed)),
    };
  },
};
