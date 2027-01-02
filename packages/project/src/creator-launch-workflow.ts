/**
 * Takes a creator from a validated draft to a launched token. Test networks only.
 *
 *   1. `finalize` approves one draft revision. Its launch specification is fixed from then on.
 *   2. An external builder makes an unsigned transaction from the specification. The creator signs
 *      it and sends it elsewhere. This module holds no key and never talks to a network.
 *   3. `link` asks the host what the network shows. Only a confirmed creation of the approved mint,
 *      by the approved wallet, on the approved network attaches the token to the project.
 *
 * Editing a project appends a revision, also after the approval. So every answer comes from the
 * history, which nobody can rewrite: the first valid approval and the first valid link count. A
 * later revision that changes or drops either of them has no effect here.
 *
 * Host code decides who may append. It must never store a `launch` field that a client sent.
 */
import { isDeepStrictEqual } from "node:util";
import { VersionConflictError } from "./repository.js";
import type { Repository, VersionedRecord } from "./repository.js";
import type {
  CanonicalTokenId, Creator, CreatorId, Evidence, LaunchNetwork, LaunchSpecification, Project, ProjectConfiguration,
  ProjectId, TeamVestingPolicy, TokenCreation,
} from "./types.js";
import { validateProjectConfig } from "./validate.js";
import type { ValidationIssue } from "./validate.js";

export interface CreatorLaunchOptions {
  readonly projects: Repository<Project>;
  /** Wallet associations that the host has verified. A request cannot name a wallet. Otherwise anyone
   * could claim a token that somebody else created. */
  readonly creators: Pick<Repository<Creator>, "get">;
  /** What the network shows for this mint. Report the creator that the network records. The host
   * sets the time limit. A failure counts as unavailable. */
  readonly observeCreation: (
    query: { readonly network: LaunchNetwork; readonly mint: string },
  ) => Evidence<TokenCreation> | Promise<Evidence<TokenCreation>>;
  /** Needed only for a draft with a team allocation. */
  readonly teamPolicy?: TeamVestingPolicy;
}

export interface LaunchRequest {
  /** The signed-in creator, from the host's own session and never from the request body. */
  readonly actorId: CreatorId;
  readonly projectId: ProjectId;
}
export interface FinalizeLaunchRequest extends LaunchRequest {
  /** The revision that the creator reviewed. A newer draft is never approved instead. */
  readonly draftVersion: number;
  /** Public address of the fresh mint keypair. The key itself stays with the creator. */
  readonly mint: string;
}

export type FinalizeLaunchResult =
  | { readonly state: "finalized"; readonly specification: LaunchSpecification }
  /** Every problem found. Nothing was stored. */
  | { readonly state: "refused"; readonly issues: readonly ValidationIssue[] };

/** The launch is still open. Nothing was stored, and a later call asks again. */
export interface LaunchPending {
  readonly state: "pending";
  /**
   * - `unknown`: the observer has not seen the creation.
   * - `unavailable`: the observer could not look.
   * - `unreadable`: the answer is not a complete observation.
   * - `unconfirmed`: the creation is only processed. The network can still drop it.
   */
  readonly reason: "unknown" | "unavailable" | "unreadable" | "unconfirmed";
}
/** The confirmed creation is not the approved one, or its token already belongs to another launched project. */
export interface LaunchRefused {
  readonly state: "refused";
  readonly reason: "other-network" | "other-mint" | "other-creator" | "linked-elsewhere";
}
export type LinkLaunchResult =
  | { readonly state: "launched"; readonly project: LaunchedProject }
  | LaunchPending
  | LaunchRefused;

/** What everyone may see. Accounts, wallets, balances, private notes and later edits are not part of it. */
export interface LaunchedProject {
  readonly projectId: ProjectId;
  readonly token: CanonicalTokenId;
  /** The creator's approved terms. They are not a reading of the token itself. */
  readonly approved: Pick<LaunchSpecification, "identity" | "supply" | "path" | "creatorBuy">;
  readonly creation: Pick<TokenCreation, "signature" | "slot" | "commitment"> & {
    readonly source: string;
    readonly observedAt: string;
  };
}

const MESSAGES = Object.freeze({
  "not-your-project": "You have no project with this id.",
  "not-finalized": "Finalize the draft first.",
  "already-finalized": "This launch is already finalized with other details.",
  "project-changed": "The project now names another creator, network or token than the approved launch.",
});

export class LaunchWorkflowError extends Error {
  constructor(readonly code: keyof typeof MESSAGES) {
    super(MESSAGES[code]);
    this.name = "LaunchWorkflowError";
  }
}

export interface CreatorLaunchWorkflow {
  /** Repeating the same request returns the same specification. */
  finalize(request: FinalizeLaunchRequest): FinalizeLaunchResult;
  /** For the creator only, because it names their wallet. */
  specification(request: LaunchRequest): LaunchSpecification;
  /** Once the project is launched, this returns the stored launch and asks nothing. */
  link(request: LaunchRequest): Promise<LinkLaunchResult>;
  /** Undefined until the launch is linked. So it never reveals that a draft exists. */
  launched(projectId: ProjectId): LaunchedProject | undefined;
}

type Observed<T> = Extract<Evidence<T>, { readonly status: "observed" }>;

interface Approval {
  readonly creatorId: CreatorId;
  readonly specification: LaunchSpecification;
  readonly creation?: Observed<TokenCreation>;
}

const NETWORKS: readonly string[] = ["solana-devnet", "solana-localnet"] satisfies readonly LaunchNetwork[];
const CONFIGURATION = [
  "identity", "warnings", "authority", "fees", "requiredDisclosures", "layout", "content", "supply", "creatorBuy", "path",
] as const satisfies readonly (keyof ProjectConfiguration)[];
/** UTF-8 bytes that Metaplex token metadata can hold. */
const TEXT_LIMITS = Object.freeze({ name: 32, symbol: 10 });
/** An SPL token amount is a u64. The launch plan of @bark/txbuilder refuses more than 9 decimals. */
const MAX_UNITS = 2n ** 64n - 1n;
const MAX_DECIMALS = 9;

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** The number of bytes that a base58 text encodes. Undefined for any other value. */
function base58Bytes(text: unknown, maxLength: number): number | undefined {
  if (typeof text !== "string" || text.length > maxLength) return undefined;
  const bytes: number[] = [];
  let zeros = 0;
  for (const character of text) {
    let carry = BASE58.indexOf(character);
    if (carry < 0) return undefined;
    if (carry === 0 && bytes.length === 0) zeros++; // each leading "1" is one zero byte
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry % 256;
      carry = Math.floor(carry / 256);
    }
    if (carry > 0) bytes.push(carry);
  }
  return zeros + bytes.length;
}
const isAddress = (value: unknown): value is string => base58Bytes(value, 44) === 32;
const isSignature = (value: unknown): value is string => base58Bytes(value, 88) === 64;
const isText = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isTimestamp = (value: unknown): value is string => typeof value === "string" &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

/** A detached copy that nobody can change. */
function fixed<T>(value: T): T {
  const copy = structuredClone(value);
  const freeze = (part: unknown): void => {
    if (typeof part !== "object" || part === null) return;
    Object.values(part).forEach(freeze);
    Object.freeze(part);
  };
  freeze(copy);
  return copy;
}

function specify({ version, value }: VersionedRecord<Project>, creatorWallet: string, mint: string): LaunchSpecification {
  return fixed({
    projectId: value.id,
    draftVersion: version,
    network: value.chain as LaunchNetwork,
    creatorWallet,
    mint,
    identity: value.identity,
    templateVersion: value.templateVersion,
    path: value.path.kind,
    supply: value.supply,
    creatorBuy: value.creatorBuy,
    mintAuthority: "none",
    freezeAuthority: "none",
    barkFeeBps: 0,
  });
}

const pending = (reason: LaunchPending["reason"]): LaunchPending => ({ state: "pending", reason });
const refused = (reason: LaunchRefused["reason"]): LaunchRefused => ({ state: "refused", reason });
const fieldsOf = (value: unknown): Partial<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : {};

/** The one test that a creation must pass, both when it is observed and when it is read back. */
function matchCreation(answer: unknown, approved: LaunchSpecification):
  { readonly state: "matching"; readonly creation: Observed<TokenCreation> } | LaunchPending | LaunchRefused {
  let copy: Partial<Record<string, unknown>>;
  try {
    // Every field is read here, once. So what is checked below is also what is stored.
    copy = fieldsOf(structuredClone(answer));
  } catch {
    return pending("unreadable");
  }
  const { status } = copy;
  if (status === "unknown" || status === "unavailable") return pending(status);
  const { network, mint, creator, signature, slot, commitment } = fieldsOf(copy.value);
  const { id, source, observedAt } = fieldsOf(copy.evidence);
  if (status !== "observed" || !isText(network) || !isAddress(mint) || !isAddress(creator) || !isSignature(signature) ||
      typeof slot !== "number" || !Number.isSafeInteger(slot) || slot <= 0 ||
      !isText(id) || !isText(source) || !isTimestamp(observedAt)) return pending("unreadable");
  if (commitment === "processed") return pending("unconfirmed");
  if (commitment !== "confirmed" && commitment !== "finalized") return pending("unreadable");
  if (network !== approved.network) return refused("other-network");
  if (mint !== approved.mint) return refused("other-mint");
  if (creator !== approved.creatorWallet) return refused("other-creator");
  return {
    state: "matching",
    creation: {
      status: "observed",
      value: { network: approved.network, mint, creator, signature, slot, commitment },
      evidence: { id, source, observedAt },
    },
  };
}

/** The approval in a revision. Its specification must be exactly the one that `draft` gives. */
function approvalOf(draft: VersionedRecord<Project> | undefined, { launch }: Project): Approval | undefined {
  try {
    const { creatorWallet, mint } = launch!.specification;
    const specification = specify(draft!, creatorWallet, mint);
    return NETWORKS.includes(specification.network) && isDeepStrictEqual(launch!.specification, specification)
      ? { creatorId: draft!.value.creatorId, specification } : undefined;
  } catch {
    return undefined; // The repository does not check what a project holds. This is no approval.
  }
}

function approvalIn(history: readonly VersionedRecord<Project>[]): Approval | undefined {
  let approval: Approval | undefined;
  for (const [index, { value }] of history.entries()) {
    if (value.launch === undefined) continue;
    if (approval === undefined) {
      approval = approvalOf(history[index - 1], value); // Never also a link: that takes a later revision.
      continue;
    }
    const link = matchCreation(value.launch?.creation, approval.specification);
    if (link.state === "matching") return { ...approval, creation: link.creation };
  }
  return approval;
}

function publicView(specification: LaunchSpecification, creation: Observed<TokenCreation>): LaunchedProject {
  const { projectId, network, mint, identity, supply, path, creatorBuy } = specification;
  const { value: { signature, slot, commitment }, evidence: { source, observedAt } } = creation;
  return fixed({
    projectId,
    token: { chain: network, address: mint },
    approved: { identity, supply, path, creatorBuy },
    creation: { signature, slot, commitment, source, observedAt },
  });
}

export function createCreatorLaunchWorkflow(options: CreatorLaunchOptions): CreatorLaunchWorkflow {
  const { projects, creators, observeCreation, teamPolicy } = options;

  /** A missing project and a project of someone else give the same error, so neither is revealed. */
  function ownProject(actorId: unknown, projectId: ProjectId) {
    const history = projects.history(projectId);
    const latest = history.at(-1);
    const approval = approvalIn(history);
    // Once approved, the approving creator stays the owner of the launch, whatever a later edit says.
    if (latest === undefined || !isText(actorId) || actorId !== (approval ?? latest.value).creatorId) {
      throw new LaunchWorkflowError("not-your-project");
    }
    return { latest, approval };
  }
  function ownApproval(actorId: unknown, projectId: ProjectId) {
    const { latest, approval } = ownProject(actorId, projectId);
    if (approval === undefined) throw new LaunchWorkflowError("not-finalized");
    return { latest, approval };
  }

  /** One token is the launch of one project only. This reads every history, but only once per launch.
   * A launched project has at least three revisions: draft, approval and link. */
  function launchedElsewhere(projectId: ProjectId, network: string, mint: string): boolean {
    return projects.all().some(({ id, version }) => {
      if (id === projectId || version < 3) return false;
      const creation = approvalIn(projects.history(id))?.creation?.value;
      return creation?.network === network && creation.mint === mint;
    });
  }

  function verifiedWallet(creatorId: CreatorId, network: string): string | undefined {
    const wallet = creators.get(creatorId)?.value.walletAssociation;
    return wallet?.status === "observed" && wallet.value.chain === network && isAddress(wallet.value.address)
      ? wallet.value.address : undefined;
  }

  function draftIssues(draft: Project): ValidationIssue[] {
    const configuration = Object.fromEntries(CONFIGURATION.filter(key => Object.hasOwn(draft, key)).map(key => [key, draft[key]]));
    const issues = [...validateProjectConfig(configuration, teamPolicy)];
    if (issues.length === 0) {
      for (const field of ["name", "symbol"] as const) {
        const text = draft.identity[field];
        if (/\p{Surrogate}/u.test(text) || Buffer.byteLength(text) > TEXT_LIMITS[field]) {
          issues.push({ path: `identity.${field}`, message: `expected well-formed text of at most ${TEXT_LIMITS[field]} UTF-8 bytes` });
        }
      }
      const { asset, units } = draft.supply.fixedSupply;
      if (asset.kind !== "projectToken" || asset.projectId !== draft.id || asset.chain !== draft.chain) {
        issues.push({ path: "supply.fixedSupply.asset", message: "expected this project's own token on the project's network" });
      }
      if (units > MAX_UNITS) issues.push({ path: "supply.fixedSupply.units", message: `expected at most ${MAX_UNITS} base units` });
      if (asset.decimals > MAX_DECIMALS) {
        issues.push({ path: "supply.fixedSupply.asset.decimals", message: `expected at most ${MAX_DECIMALS} decimals` });
      }
    }
    if (!NETWORKS.includes(draft.chain)) issues.push({ path: "chain", message: `expected ${NETWORKS.join(" or ")}` });
    if (!isText(draft.templateVersion)) issues.push({ path: "templateVersion", message: "expected plain text" });
    if (draft.tokenId?.status === "observed") issues.push({ path: "tokenId", message: "the project already has a token" });
    return issues;
  }

  return Object.freeze({
    finalize({ actorId, projectId, draftVersion, mint }: FinalizeLaunchRequest): FinalizeLaunchResult {
      const { latest, approval } = ownProject(actorId, projectId);
      if (approval !== undefined) {
        const { specification } = approval;
        if (specification.draftVersion === draftVersion && specification.mint === mint) return { state: "finalized", specification };
        throw new LaunchWorkflowError("already-finalized");
      }
      const { value: draft, version } = latest;
      if (draftVersion !== version) throw new VersionConflictError(draft.id, draftVersion, version);

      const wallet = verifiedWallet(draft.creatorId, draft.chain);
      const issues = draftIssues(draft);
      if (wallet === undefined) {
        issues.push({ path: "creator.walletAssociation", message: "expected a verified wallet on the project's network" });
      }
      if (!isAddress(mint)) issues.push({ path: "mint", message: "expected a Solana address" });
      else if (mint === wallet) issues.push({ path: "mint", message: "expected an address of its own, not the creator's wallet" });
      if (wallet === undefined || issues.length > 0) return { state: "refused", issues };

      const specification = specify(latest, wallet, mint);
      projects.append({ ...draft, launch: { specification, creation: { status: "unknown" } } }, version);
      return { state: "finalized", specification };
    },

    specification({ actorId, projectId }: LaunchRequest): LaunchSpecification {
      return ownApproval(actorId, projectId).approval.specification;
    },

    async link({ actorId, projectId }: LaunchRequest): Promise<LinkLaunchResult> {
      const before = ownApproval(actorId, projectId).approval;
      let answer: unknown;
      if (before.creation === undefined) {
        const { network, mint } = before.specification;
        try {
          answer = await observeCreation({ network, mint });
        } catch {
          answer = { status: "unavailable" };
        }
      }
      // Read again: during the wait the project may have been edited, or linked by another call.
      const { latest: { value: project, version }, approval: { creatorId, specification, creation } } = ownApproval(actorId, projectId);
      if (creation !== undefined) return { state: "launched", project: publicView(specification, creation) };

      const match = matchCreation(answer, specification);
      if (match.state !== "matching") return match;
      const { network, mint } = specification;
      if (launchedElsewhere(projectId, network, mint)) return refused("linked-elsewhere");
      const token: CanonicalTokenId = { chain: network, address: mint };
      if (project.creatorId !== creatorId || project.chain !== network ||
          (project.tokenId?.status === "observed" && !isDeepStrictEqual(project.tokenId.value, token))) {
        throw new LaunchWorkflowError("project-changed");
      }
      projects.append({
        ...project,
        tokenId: { status: "observed", value: token, evidence: match.creation.evidence },
        launch: { specification, creation: match.creation },
      }, version);
      return { state: "launched", project: publicView(specification, match.creation) };
    },

    launched(projectId: ProjectId): LaunchedProject | undefined {
      const approval = approvalIn(projects.history(projectId));
      return approval?.creation && publicView(approval.specification, approval.creation);
    },
  });
}
