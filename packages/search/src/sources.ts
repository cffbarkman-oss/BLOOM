import { reconCompliance, requireReconCompliance } from "@bark/compliance";
import type { PrivacyRetentionFacts, PrivacyStorePort } from "@bark/compliance";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { CommunityIdentity, Post, Profile, SocialModerationRecord, SocialRecord, SocialService, SocialTarget, MarkupNode } from "@bark/community";
import type { MessagingRecord, MessagingService, Room } from "@bark/messaging";
import type { CanonicalTokenId, Evidence, Project } from "@bark/project";
import type { LaunchOrigin, ListingWorkflow } from "@bark/market";
import { assertFixtureEvent, isObservationTime, privacySubjectActive, type FixtureEvent, type Projection, type PrivacyVisibility } from "@bark/projection";
import type { SearchAudience, SearchDocument } from "./types.js";
import { searchDocumentAllows, type SearchIndex } from "./search.js";
import type { OwnBridgeTransferList, OwnBridgeTransferResponse } from "./own-bridge-transfer-search.js";
import type { LiveAssetSearchOptions } from "./search-live-assets.js";

export interface ProjectOriginObservation {
  readonly projectId: string;
  readonly origin: LaunchOrigin;
}

export interface ProjectVerificationObservation {
  readonly projectId: string;
  readonly name: string;
  readonly ticker: string;
  readonly state: "verified" | "unverified";
}

/** Detached synthetic metadata bound to the same project as the current projection.
 * Verification and origin are independent host observations of the exact project;
 * verification must also bind the current name and ticker (a rename invalidates
 * an old binding). Creator IDs, source/program labels and listing status establish
 * neither observation. These references are not proof of production identity. */
export interface ProjectSearchMetadata {
  readonly synthetic: true;
  readonly project: Pick<Project, "id" | "creatorId" | "chain" | "identity" | "tokenId">;
  readonly origin: Evidence<ProjectOriginObservation>;
  readonly verification: Evidence<ProjectVerificationObservation>;
}

export interface SearchSubject {
  readonly kind: SearchDocument["kind"];
  readonly id: string;
  readonly ownerId: string | null;
  readonly projectId: string | null;
}

export interface DiscoveryPermission {
  readonly visibility: SearchDocument["visibility"];
  readonly state: SearchDocument["state"];
}

/** These ports are trusted, synchronous, synthetic host composition ONLY.
 * Neither search admission nor identity proof can come from HTTP query fields.
 * discovery declares the current search-specific scope; canView intersects it
 * with current viewer permissions (including project listing rights and blocks).
 * The existing social/room reads supply additional mandatory checks, not grants.
 * TODO(frontier: F14) Q04/Q05: approved discovery, identity, public processing,
 * revocation/retention and room publication policy. No real-data grants here.
 */
export interface SearchSourcePorts {
  readonly synthetic: true;
  /** Optional synthetic deletion sidecar; when composed, it must be current
   * on refresh AND each read. It narrows, never grants, audience permission. */
  readonly privacy?: PrivacyVisibility;
  readonly projection: () => Projection;
  readonly project: (projectId: string) => ProjectSearchMetadata | null;
  /** Share the same current workflow authority as MarketService. This is an
   * additional mandatory check for managed assets, not a discovery grant. */
  readonly workflow?: Pick<ListingWorkflow, "lookup">;
  readonly social: Pick<SocialService, "listedProfile" | "listedPost" | "ownerOf" | "relationshipForMessaging">;
  readonly messaging: Pick<MessagingService, "room" | "memberships" | "eligibility">;
  /** Existing host-bound owner identity for canonical, normal owner reads. */
  readonly ownerIdentity: (principalId: string) => CommunityIdentity | null;
  readonly discovery: (subject: SearchSubject) => DiscoveryPermission | null;
  readonly canView: (subject: SearchSubject, identity: CommunityIdentity | null) => boolean;
  /** The bridge transfers that exactly this signed-in user made, read now from
   * the host's own records. Each record names its owner, and the search checks
   * that again. When absent, nobody looked and the answer says `unknown`. */
  readonly ownBridgeTransfers?: (viewer: CommunityIdentity) => OwnBridgeTransferList;
}

function seconds(value: string): number | null {
  if (!isObservationTime(value)) return null;
  const time = Math.floor(Date.parse(value) / 1000);
  return Number.isSafeInteger(time) && time >= 0 ? time : null;
}

function observed<T>(evidence: Evidence<T> | undefined): T | null {
  if (evidence?.status !== "observed" || !evidence.evidence?.id?.trim() ||
      !evidence.evidence.source?.trim() || seconds(evidence.evidence.observedAt) === null) return null;
  return evidence.value;
}

const flag = (value: string | undefined, yes: string, no: string): boolean | null =>
  value === yes ? true : value === no ? false : null;

function snippet(value: string, maximum: number): string {
  // Keep only inert sanitized presentation text, never raw markup, hrefs,
  // wallet associations, evidence pointers or private processing settings.
  const sliced = value.replace(/[\u0000-\u001f\u007f-\u009f]+/gu, " ").trim().slice(0, maximum);
  return /[\ud800-\udbff]$/.test(sliced) ? sliced.slice(0, -1) : sliced;
}

const plain = (content: readonly MarkupNode[]): string => content.map(node => node.text).join("");
const visible = (value: SearchDocument["visibility"]): boolean => value === "public" || value === "followers" || value === "friends";

/** Token identity is a chain/account association in its projected project.
 * Two different projects claiming the same address are not silently merged. */
export function projectedTokenSearchId(projectId: string, token: CanonicalTokenId): string {
  return createHash("sha256").update(JSON.stringify([projectId, token.chain, token.address])).digest("hex");
}

/** An event only invalidates a subject; its historical content is never
 * indexed directly. Read the current source on refresh and again before ranking.
 * The host calls these hooks AFTER accepting an event. Replayed/out-of-order
 * triggers refresh the current view rather than resurrecting old revisions.
 * Missing events can omit a current row until refresh, not disclose stale text.
 * TODO(Q08): durable feed/checkpoint delivery and bounded canonical-stack reads.
 */
export class SearchSources {
  private readonly tokenByProject = new Map<string, string>();
  private readonly projectByToken = new Map<string, string>();
  private readonly roomOwners = new Map<string, string>();
  private readonly postsByOwner = new Map<string, Set<string>>();
  private readonly roomsByOwner = new Map<string, Set<string>>();

  constructor(private readonly index: SearchIndex, private readonly ports: SearchSourcePorts) {
    if (ports?.synthetic !== true) throw new TypeError("Synthetic search sources required");
    if (ports.privacy !== undefined) index.bindPrivacy(ports.privacy);
  }

  get listingWorkflow(): Pick<ListingWorkflow, "lookup"> | undefined { return this.ports.workflow; }

  /** Independent listing check for callers that compose a bound audience.
   * Verify the exact current synthetic source document, not the caller's
   * claimed project/address association. This is an additional filter, never
   * an authorization grant; a host audience still owns viewer/privacy checks. */
  listingAllows(doc: Readonly<SearchDocument>): boolean {
    if (!searchDocumentAllows(doc)) return false;
    if (!this.ports.workflow) return true;
    if (doc.kind !== "project" && doc.kind !== "token")
      return doc.address === null && doc.associatedProjectId === undefined;
    try {
      const projectId = doc.kind === "project" ? doc.id : this.projectByToken.get(doc.id);
      if (!projectId) return false;
      return this.projectRows(projectId).some(row => isDeepStrictEqual(row.doc, doc));
    } catch { return false; }
  }

  private subjectActive(ownerId: string | null): boolean {
    return this.ports.privacy === undefined || privacySubjectActive(this.ports.privacy, ownerId);
  }

  private grant(subject: SearchSubject, sourceVisibility?: SearchDocument["visibility"]): DiscoveryPermission | null {
    if (!this.subjectActive(subject.ownerId)) return null;
    const policy = this.ports.discovery(subject);
    if (!policy || policy.state !== "visible" || !visible(policy.visibility) ||
        (sourceVisibility !== undefined && !visible(sourceVisibility))) return null;
    // Both current source visibility and host permission are independently
    // checked by current reads plus canView; neither can broaden the other.
    const visibility = policy.visibility === "public" && sourceVisibility !== undefined ? sourceVisibility : policy.visibility;
    if (visibility !== "public" && reconCompliance("eligibility-restricted").state !== "allow") return null;
    return { state: "visible", visibility };
  }

  private projectRows(projectId: string): { subject: SearchSubject; doc: SearchDocument }[] {
    const projection = this.ports.projection();
    const metadata = this.ports.project(projectId);
    if (projection?.synthetic !== true || metadata?.synthetic !== true || metadata.project.id !== projectId) return [];
    const p = metadata.project;
    const current = projection.projects.get(projectId);
    if (!current || current.id !== projectId || current.finalized.tokenId.status !== "observed" ||
        current.finalized.tokenId.commitment !== "finalized") return [];
    const track = current.finalized;
    const token = current.finalized.tokenId.value;
    if (p.chain !== token.chain || (p.tokenId.status === "observed" && !isDeepStrictEqual(p.tokenId.value, token))) return [];
    // Resolve both the project and canonical asset against current listing
    // decisions. Check during refresh AND the read-time projectRows call,
    // before rank/count/suggestions, so an undelivered listing event cannot
    // disclose a removed listing (including another project for that asset).
    const listing = this.ports.workflow?.lookup(projectId, token);
    if (listing?.managed && (listing.visible !== true || listing.listing?.record.status !== "listed")) return [];
    const recency = track.lastObservedActivity.status === "observed" && track.lastObservedActivity.commitment === "finalized"
      ? seconds(track.lastObservedActivity.value)
      : track.launch.status === "observed" && track.launch.commitment === "finalized" &&
        Number.isSafeInteger(track.launch.value.createdAt) && track.launch.value.createdAt >= 0 ? track.launch.value.createdAt : null;
    const origin = observed(metadata.origin);
    const verification = observed(metadata.verification);
    const barkLaunched = origin?.projectId === projectId ? flag(origin.origin, "bark-launched", "external") : null;
    if (barkLaunched !== false && reconCompliance("promotion").state !== "allow") return [];
    const verifiedProject = verification?.projectId === projectId && verification.name === p.identity.name &&
      verification.ticker === p.identity.symbol ? flag(verification.state, "verified", "unverified") : null;
    const rows: { subject: SearchSubject; doc: SearchDocument }[] = [];
    const projectSubject: SearchSubject = { kind: "project", id: projectId, ownerId: p.creatorId, projectId };
    const tokenSubject: SearchSubject = { kind: "token", id: projectedTokenSearchId(projectId, token), ownerId: p.creatorId, projectId };
    const projectGrant = this.grant(projectSubject);
    // A token row is never an alternative disclosure channel for a held project.
    if (projectGrant === null) return [];
    for (const subject of [projectSubject, tokenSubject]) {
      const grant = subject.kind === "project" ? projectGrant : this.grant(subject, projectGrant.visibility);
      if (!grant) continue;
      const title = snippet(p.identity.name, 512);
      if (!title) continue;
      rows.push({ subject, doc: {
        synthetic: true, kind: subject.kind, id: subject.id, ownerId: subject.ownerId, ...grant,
        title, ticker: snippet(p.identity.symbol, 64) || null, text: snippet(p.identity.description, 4096),
        address: token.address, observedAt: recency, barkLaunched,
        verifiedProject: subject.kind === "project" ? verifiedProject : null,
        ...(subject.kind === "token" ? { associatedProjectId: projectId } : {}),
      }});
    }
    return rows;
  }

  refreshProject(projectId: string): void {
    this.index.remove("project", projectId);
    const prior = this.tokenByProject.get(projectId);
    if (prior !== undefined) {
      this.index.remove("token", prior);
      this.projectByToken.delete(prior);
      this.tokenByProject.delete(projectId);
    }
    // Compute and validate through the core before updating the association.
    // Roll back a partially inserted pair if the next insert fails.
    const rows = this.projectRows(projectId);
    try {
      for (const { doc } of rows) this.index.upsert(doc);
    } catch (error) {
      for (const { doc } of rows) this.index.remove(doc.kind, doc.id);
      throw error;
    }
    const token = rows.find(({ doc }) => doc.kind === "token")?.doc;
    if (token) {
      this.tokenByProject.set(projectId, token.id);
      this.projectByToken.set(token.id, projectId);
    }
  }

  projectionEvent(event: FixtureEvent): void {
    assertFixtureEvent(event);
    if (event.commitment === "finalized") this.refreshProject(event.projectId);
  }

  private ownerIdentity(ownerId: string): CommunityIdentity | null {
    const identity = this.ports.ownerIdentity(ownerId);
    return identity?.principalId === ownerId ? identity : null;
  }

  private profileRow(profile: Profile): { subject: SearchSubject; doc: SearchDocument } | null {
    if (reconCompliance("publication").state !== "allow") return null;
    const subject: SearchSubject = { kind: "profile", id: profile.id, ownerId: profile.id, projectId: null };
    const grant = this.grant(subject, profile.privacy.visibility);
    if (!grant) return null;
    return { subject, doc: { synthetic: true, kind: "profile", id: profile.id, ownerId: profile.id, ...grant,
      title: snippet(profile.displayName, 512), handle: profile.handle, ticker: null, text: snippet(plain(profile.bio), 4096),
      address: null, observedAt: null, barkLaunched: null, verifiedProject: null } };
  }

  private postRow(post: Post, owner: Profile): { subject: SearchSubject; doc: SearchDocument } | null {
    if (reconCompliance("publication").state !== "allow") return null;
    const subject: SearchSubject = { kind: "post", id: post.id, ownerId: post.authorId, projectId: post.link.kind === "project" ? post.link.id : null };
    if (owner.id !== post.authorId || !visible(owner.privacy.visibility)) return null;
    // A public post must not make an otherwise private/held author searchable.
    if (!this.profileRow(owner)) return null;
    const grant = this.grant(subject, post.visibility);
    if (!grant) return null;
    const text = snippet(plain(post.content), 4096);
    if (!text) return null;
    return { subject, doc: { synthetic: true, kind: "post", id: post.id, ownerId: post.authorId, ...grant,
      title: snippet(text, 512), ticker: null, text, address: null, observedAt: post.updatedAt,
      barkLaunched: null, verifiedProject: null } };
  }

  private readSocial(target: SocialTarget, identity: CommunityIdentity): { subject: SearchSubject; doc: SearchDocument } | null {
    if (target.kind === "profile") {
      const profile = this.ports.social.listedProfile(identity, target.id);
      return profile?.id === target.id ? this.profileRow(profile) : null;
    }
    const post = this.ports.social.listedPost(identity, target.id);
    if (post?.id !== target.id) return null;
    const owner = this.ports.social.listedProfile(identity, post.authorId);
    return owner ? this.postRow(post, owner) : null;
  }

  private remember(map: Map<string, Set<string>>, ownerId: string, id: string): void {
    let ids = map.get(ownerId);
    if (!ids) { ids = new Set(); map.set(ownerId, ids); }
    ids.add(id);
  }

  refreshSocial(target: SocialTarget): void {
    this.index.remove(target.kind, target.id);
    const ownerId = this.ports.social.ownerOf(target);
    if (!ownerId || !this.subjectActive(ownerId)) return;
    if (target.kind === "post") this.remember(this.postsByOwner, ownerId, target.id);
    const identity = this.ownerIdentity(ownerId);
    if (!identity) return;
    const row = this.readSocial(target, identity);
    if (row && row.doc.ownerId === ownerId) this.index.upsert(row.doc);
  }

  private refreshAuthor(id: string): void {
    this.refreshSocial({ kind: "profile", id });
    for (const postId of this.postsByOwner.get(id) ?? []) this.refreshSocial({ kind: "post", id: postId });
    for (const roomId of this.roomsByOwner.get(id) ?? []) this.refreshRoom(roomId, id);
  }

  socialEvent(record: SocialRecord): void {
    switch (record.kind) {
      case "profile": this.refreshAuthor(record.profile.id); break;
      case "post": this.refreshSocial({ kind: "post", id: record.post.id }); break;
      // Viewer-specific consent and relations are evaluated on every search.
      case "wallet": case "follow": case "friendship": case "preference": break;
    }
  }

  /** Reversal/appeal decisions lack a target; the host supplies the accepted
   * action's association, never a caller-selected moderation target. */
  moderationEvent(record: SocialModerationRecord, association?: SocialTarget): void {
    const target = record.kind === "moderation" ? record.action.target :
      record.kind === "reversal" || record.kind === "appeal-decision" ? association : undefined;
    if (!target) return;
    if (target.kind === "profile") this.refreshAuthor(target.id);
    else this.refreshSocial(target);
  }

  private roomRow(room: Room, owner: Profile): { subject: SearchSubject; doc: SearchDocument } | null {
    if (reconCompliance("eligibility-restricted").state !== "allow") return null;
    const subject: SearchSubject = { kind: "room", id: room.id, ownerId: room.ownerId, projectId: room.kind === "group" ? null : room.projectId };
    if (owner.id !== room.ownerId || !this.profileRow(owner)) return null;
    // Existing rooms have no public discovery flag. Only an explicit synthetic
    // host grant permits indexing title metadata; eligibility and membership
    // remain mandatory per search even if the grant says public.
    const grant = this.grant(subject, owner.privacy.visibility);
    if (!grant) return null;
    return { subject, doc: { synthetic: true, kind: "room", id: room.id, ownerId: room.ownerId, ...grant,
      title: snippet(room.title, 512), ticker: null, text: "", address: null,
      observedAt: room.createdAt, barkLaunched: null, verifiedProject: null } };
  }

  refreshRoom(id: string, ownerId: string): void {
    this.index.remove("room", id);
    this.roomOwners.delete(id);
    if (!this.subjectActive(ownerId)) return;
    const identity = this.ownerIdentity(ownerId);
    if (!identity) return;
    const room = this.ports.messaging.room(identity, id);
    if (room?.id !== id || room.ownerId !== ownerId) return;
    this.roomOwners.set(id, ownerId);
    this.remember(this.roomsByOwner, ownerId, id);
    const profile = this.ports.social.listedProfile(identity, ownerId);
    const row = profile ? this.roomRow(room, profile) : null;
    if (row) this.index.upsert(row.doc);
  }

  messagingEvent(record: MessagingRecord): void {
    if (record.kind === "room") this.refreshRoom(record.room.id, record.room.ownerId);
    // Membership and eligibility are live. Never index messages, DMs, invites
    // or message-request text as rooms/posts.
  }

  /** Bind this derived store to a synthetic privacy worker. The marker
   * writer must persist first in a separate authoritative sidecar; neither
   * the search service nor a request can supply an invented retention rule.
   */
  privacyStore(
    facts: (ownerId: string) => PrivacyRetentionFacts,
    appendMarker: (ownerId: string) => void,
  ): PrivacyStorePort {
    if (this.ports.privacy?.synthetic !== true) throw new Error("Privacy sidecar required");
    return {
      id: "search",
      synthetic: true,
      exportRows: ownerId => this.index.privacyRows(ownerId),
      retentionFacts: ownerId => {
        requireReconCompliance("privacy");
        return facts(ownerId);
      },
      tombstone: ownerId => {
        requireReconCompliance("privacy");
        appendMarker(ownerId);
        if (this.ports.privacy?.state(ownerId) !== "tombstoned") throw new Error("Unconfirmed privacy marker");
      },
      purge: ownerId => this.withdrawSubject(ownerId),
      pseudonymize: () => {
        requireReconCompliance("privacy");
        throw new Error("Search index is not an append-only journal");
      },
    };
  }

  /** Discard subject-owned terms and transient ownership associations after
   * a committed deletion marker. A stale event cannot restore them because
   * grant() consults current privacy state. No call without a current
   * tombstone is allowed to claim physical index withdrawal.
   */
  withdrawSubject(ownerId: string): void {
    requireReconCompliance("privacy");
    const privacy = this.ports.privacy;
    if (!privacy || privacy.synthetic !== true || privacy.state(ownerId) !== "tombstoned") {
      throw new Error("Current privacy tombstone required");
    }
    for (const { kind, id } of this.index.removeOwner(ownerId)) {
      if (kind === "room") this.roomOwners.delete(id);
      if (kind === "project") {
        const token = this.tokenByProject.get(id);
        if (token !== undefined) this.projectByToken.delete(token);
        this.tokenByProject.delete(id);
      }
      if (kind === "token") {
        const project = this.projectByToken.get(id);
        if (project !== undefined) this.tokenByProject.delete(project);
        this.projectByToken.delete(id);
      }
    }
    // Previously non-indexable rooms may still have remembered ownership.
    for (const [room, owner] of this.roomOwners) if (owner === ownerId) this.roomOwners.delete(room);
    this.roomsByOwner.delete(ownerId);
    this.postsByOwner.delete(ownerId);
  }

  /** Create for each trusted viewer/request. No retained authorization cache.
   * Compare the *current* narrowed view, so a missed edit/withdrawal event
   * cannot return stale words, names, scores, suggestions or address links. */
  audience(identity: CommunityIdentity | null): SearchAudience {
    const viewer = identity === null ? null : structuredClone(identity);
    return {
      viewerId: viewer?.principalId ?? null,
      canView: doc => {
        try {
          let row: { subject: SearchSubject; doc: SearchDocument } | null | undefined;
          if (doc.kind === "project" || doc.kind === "token") {
            const projectId = doc.kind === "project" ? doc.id : this.projectByToken.get(doc.id);
            if (!projectId) return false;
            const rows = this.projectRows(projectId);
            row = rows.find(current => current.doc.kind === doc.kind && current.doc.id === doc.id);
            const project = rows.find(current => current.doc.kind === "project");
            if (!project || this.ports.canView(project.subject, viewer) !== true) return false;
            // Host canView must also enforce blocks for creators in non-social
            // namespaces. Where social relationships are known, apply blocks here.
            if (viewer && project.doc.ownerId && project.doc.ownerId !== viewer.principalId &&
                this.ports.social.relationshipForMessaging(viewer, project.doc.ownerId).blocked) return false;
          } else {
            if (viewer === null) return false;
            if (doc.kind === "profile" || doc.kind === "post") row = this.readSocial({ kind: doc.kind, id: doc.id }, viewer);
            else if (doc.kind === "room") {
              const room = this.ports.messaging.room(viewer, doc.id);
              if (room?.id !== doc.id || this.roomOwners.get(doc.id) !== room.ownerId ||
                  !this.ports.messaging.memberships(viewer, room.id).some(member => member.roomId === room.id &&
                    member.principalId === viewer.principalId && member.state === "active") ||
                  this.ports.messaging.eligibility(viewer, room.id).eligible !== true) return false;
              const owner = this.ports.social.listedProfile(viewer, room.ownerId);
              row = owner ? this.roomRow(room, owner) : null;
            }
          }
          if (!row || (viewer === null && row.doc.visibility !== "public") || !isDeepStrictEqual(doc, row.doc)) return false;
          if ((doc.kind === "post" || doc.kind === "room") && (doc.ownerId === null ||
              this.ports.canView({ kind: "profile", id: doc.ownerId, ownerId: doc.ownerId, projectId: null }, viewer) !== true)) return false;
          return this.ports.canView(row.subject, viewer) === true;
        } catch { return false; }
      },
    };
  }

  /** Find the signed-in user's own bridge transfers, for example with "mayan usdc
   * completed". `identity` comes from the host, never from a query, and is null when
   * nobody is signed in. No user can search the transfers of another one. */
  searchOwnBridgeTransfers(query: string, identity: CommunityIdentity | null, options: LiveAssetSearchOptions): OwnBridgeTransferResponse {
    const viewer = identity === null ? null : structuredClone(identity);
    return this.index.searchOwnBridgeTransfers(query, viewer?.principalId ?? null, () =>
      viewer === null || this.ports.ownBridgeTransfers === undefined ? { state: "unknown" } : this.ports.ownBridgeTransfers(viewer), options);
  }
}
