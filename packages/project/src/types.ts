/** Stored domain facts, not execution instructions or financial calculations. */
export type ProjectId = string;
export type CreatorId = string;
export type Chain = string;
export type TemplateVersion = string;
export type Timestamp = string; // UTC ISO-8601
export type AccountId = string;
export type ReceiptReference = string;
export type QuoteReference = string;
export type CurveStateReference = string;

export interface CanonicalTokenId {
  readonly chain: Chain;
  readonly address: string;
}

export interface PoolId {
  readonly chain: Chain;
  readonly address: string;
}

export interface EvidenceReference {
  readonly id: string;
  readonly source: string;
  readonly observedAt: Timestamp;
}

/** An observation of zero is different from an absent observation. */
export type Evidence<T> =
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string }
  | { readonly status: "observed"; readonly value: T; readonly evidence: EvidenceReference };

/** TODO(Q01): provider and binding format are undecided. */
export interface ProviderBinding {}
/** TODO(Q01): quote asset and integer conventions are undecided. */
export interface QuoteAsset {}
/** TODO(Q03): fee sheet and values are undecided. */
export interface FeeSheet {}

export type AssetIdentity =
  | { readonly kind: "projectToken"; readonly projectId: ProjectId; readonly chain: Chain; readonly decimals: number }
  | { readonly kind: "chainAsset"; readonly assetId: string; readonly chain: Chain; readonly decimals: number };

export interface Amount {
  readonly asset: AssetIdentity;
  readonly units: bigint;
}

export interface WalletAssociation {
  readonly chain: Chain;
  readonly address: string;
  /** Omission is private, never public. No key material is represented. */
  readonly visibility?: "private" | "public";
}

export interface Creator {
  readonly id: CreatorId;
  readonly displayName: string;
  readonly walletAssociation: Evidence<WalletAssociation>;
}

export type Mode = "paper" | "demo" | "live" | "event";

interface AccountBase {
  readonly id: AccountId;
  readonly creatorId: CreatorId;
  readonly walletAssociation: Evidence<WalletAssociation>;
}
export interface PaperAccount extends AccountBase { readonly mode: "paper" }
export interface DemoAccount extends AccountBase { readonly mode: "demo" }
export interface LiveAccount extends AccountBase { readonly mode: "live" }
export interface EventAccount extends AccountBase { readonly mode: "event"; readonly eventId: string }
export type Account = PaperAccount | DemoAccount | LiveAccount | EventAccount;

export type AccountReference =
  | { readonly mode: "paper"; readonly id: AccountId }
  | { readonly mode: "demo"; readonly id: AccountId }
  | { readonly mode: "live"; readonly id: AccountId }
  | { readonly mode: "event"; readonly id: AccountId; readonly eventId: string };

export interface Balance {
  readonly id: string;
  readonly account: AccountReference;
  readonly amount: Evidence<Amount>;
}
export interface Order {
  readonly id: string;
  readonly account: AccountReference;
  readonly projectId: ProjectId;
  readonly side: "buy" | "sell";
  readonly amount: Amount;
  readonly quoteReference: Evidence<QuoteReference>;
}
export interface Fill {
  readonly id: string;
  readonly account: AccountReference;
  readonly orderId: string;
  readonly base: Evidence<Amount>;
  readonly quote: Evidence<Amount>;
  readonly evidence: EvidenceReference;
}
export interface BeneficiaryInstruction {
  readonly id: string;
  readonly beneficiaryId: string;
  readonly evidence: EvidenceReference;
}
export interface Obligation {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly account: AccountReference;
  readonly amount: Evidence<Amount>;
  readonly beneficiaryInstructionId: string;
}
export interface Receipt {
  readonly id: string;
  readonly obligationId: string;
  readonly amount: Evidence<Amount>;
  readonly evidence: EvidenceReference;
}

/** Requested authority policy, distinct from observed on-chain control. */
export interface AuthorityDisclosure {
  readonly creatorMintAuthority: "none";
  readonly creatorFreezeAuthority: "none";
  readonly observedMintAuthority: Evidence<string>;
  readonly observedFreezeAuthority: Evidence<string>;
}
export interface FeeDisclosure {
  readonly sheetReference: Evidence<string>;
  readonly description: Evidence<string>;
  /** Policy only, not a rate, additional trade take, or allocation calculation. */
  readonly referralSource: "barkServiceContribution";
}
export interface IdentityDisclosure {
  readonly name: string;
  readonly symbol: string;
  readonly description: string;
}
export type RequiredDisclosure = "identity" | "warnings" | "authority" | "fees";
export type OptionalSection = "content" | "links";
export interface RequiredDisclosures {
  readonly identity: true;
  readonly warnings: true;
  readonly authority: true;
  readonly fees: true;
}
export interface LayoutSettings {
  readonly sectionOrder: readonly (RequiredDisclosure | OptionalSection)[];
  readonly hiddenSections: readonly OptionalSection[];
}

export type TeamSchedule =
  | { readonly kind: "none"; readonly allocationBps: 0 }
  | { readonly kind: "linear"; readonly allocationBps: number; readonly cliffMonths: number; readonly linearMonths: number };

/** Inventory shares are parts of the fixed supply, never extra minted supply. */
export interface SupplyConfiguration {
  readonly fixedSupply: Amount;
  readonly team: TeamSchedule;
  readonly ecosystemBps: number;
}
export type LPControl =
  | { readonly kind: "controlled"; readonly controller: string }
  | { readonly kind: "locked"; readonly reference: string }
  | { readonly kind: "burned"; readonly reference: string };

interface PathFacts {
  readonly quoteReference: Evidence<QuoteReference>;
  readonly poolId: Evidence<PoolId>;
  readonly lpControl: Evidence<LPControl>;
}
export interface CurvePath extends PathFacts {
  readonly kind: "curve";
  readonly curveStateReference: Evidence<CurveStateReference>;
  readonly migrationTime: Evidence<Timestamp>;
}
export interface DirectPoolPath extends PathFacts {
  readonly kind: "directPool";
}
export type LaunchPath = CurvePath | DirectPoolPath;

export interface ProjectConfiguration {
  readonly identity: IdentityDisclosure;
  readonly warnings: Evidence<readonly string[]>;
  readonly authority: AuthorityDisclosure;
  readonly fees: FeeDisclosure;
  readonly requiredDisclosures: RequiredDisclosures;
  readonly layout: LayoutSettings;
  readonly content: readonly string[];
  readonly supply: SupplyConfiguration;
  readonly creatorBuy: boolean;
  readonly path: LaunchPath;
}

/** The networks that a launch can be approved for. `Project.chain` uses the same names. Mainnet is left out on purpose. */
export type LaunchNetwork = "solana-devnet" | "solana-localnet";

/** What the creator approved for one launch. It never changes. A builder needs nothing else from the project. */
export interface LaunchSpecification {
  readonly projectId: ProjectId;
  /** The draft revision that the creator approved. */
  readonly draftVersion: number;
  readonly network: LaunchNetwork;
  /** Pays for the launch and signs it. The network must record this wallet as the token's creator. */
  readonly creatorWallet: string;
  /** Public address of the token that the launch creates. */
  readonly mint: string;
  readonly identity: IdentityDisclosure;
  readonly templateVersion: TemplateVersion;
  readonly path: LaunchPath["kind"];
  /** Exact base units. The team and ecosystem shares are parts of the fixed supply. */
  readonly supply: SupplyConfiguration;
  readonly creatorBuy: boolean;
  readonly mintAuthority: "none";
  readonly freezeAuthority: "none";
  /** Bark takes nothing. The venue's and the network's own fees are not stated here. */
  readonly barkFeeBps: 0;
}

/** One token creation, as the network shows it. */
export interface TokenCreation {
  readonly network: LaunchNetwork;
  readonly mint: string;
  /** The wallet that the network records as the creator. */
  readonly creator: string;
  readonly signature: string;
  readonly slot: number;
  /** "processed" can still be dropped by the network. */
  readonly commitment: "processed" | "confirmed" | "finalized";
}

export interface ProjectLaunch {
  readonly specification: LaunchSpecification;
  /** Unknown until the approved creation has been observed. */
  readonly creation: Evidence<TokenCreation>;
}

export interface Project extends ProjectConfiguration {
  readonly id: ProjectId;
  readonly creatorId: CreatorId;
  readonly chain: Chain;
  readonly templateVersion: TemplateVersion;
  /** Stable project identity does not depend on either token or pool attachment. */
  readonly tokenId: Evidence<CanonicalTokenId>;
  readonly fundingBalances: Evidence<readonly Balance[]>;
  readonly beneficiaryInstruction: Evidence<BeneficiaryInstruction>;
  readonly claimReceiptReference: Evidence<ReceiptReference>;
  readonly evidence: readonly EvidenceReference[];
  /** Absent in a draft. An edit can still change or drop it, so ask the creator launch workflow.
   * That one reads the revisions in which the launch was approved and linked. */
  readonly launch?: ProjectLaunch;
}

/** Preferred pilot configuration, not a finalized launch policy. */
export interface TeamVestingPolicy {
  readonly status: "preferred";
  readonly inventorySource: "fixedSupply";
  readonly pilots: readonly {
    readonly maxAllocationBps: number;
    readonly cliffMonths: number;
    readonly linearMonths: number;
  }[];
}
