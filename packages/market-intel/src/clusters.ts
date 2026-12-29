/**
 * Wallet clustering.
 *
 * Wallets are linked when one funded the other (first funding event) or when
 * they co-signed a transaction. Linked wallets are merged transitively into a
 * cluster using a union-find with path compression, so a funding tree of any
 * depth collapses into a single identity.
 *
 * This is evidence, not proof: shared funding happens between friends too.
 * Callers should surface cluster size alongside the evidence that formed it.
 *
 * An exchange or a service funds many people who have nothing to do with each
 * other. So a funder labelled as one by the caller links nobody. Its
 * transfers count in the funders and the total of a cluster, but they never
 * join two wallets. A wallet with no other link is in no cluster, because its
 * links are not known to be absent.
 */

/** Label kinds of an address that funds many unrelated wallets. */
export const SHARED_FUNDER_KINDS = Object.freeze(["exchange", "service"] as const);
export type SharedFunderKind = (typeof SHARED_FUNDER_KINDS)[number];

/**
 * A label the caller already holds for an address. A LabelRecord of
 * @bark/labels fits as it is. Pass only labels you accept, because confidence,
 * age and conflicts are not judged here. A label can only take a funding link
 * away, so a kind outside SHARED_FUNDER_KINDS has no effect.
 */
export interface FunderLabel {
  address: string;
  kind: string;
  /** Who asserts the label. A label without a source is refused. */
  source: string;
}

/** The accepted label behind one shared funder. */
export interface SharedFunder {
  funder: string;
  kind: SharedFunderKind;
  source: string;
}

/**
 * Finds the labelled exchanges and services by address. Several labels for one
 * address give the first by kind and then by source. The order of the list has
 * no effect. A malformed label throws.
 */
export function sharedFunders(labels: readonly FunderLabel[] = []): Readonly<Record<string, SharedFunder | undefined>> {
  if (!Array.isArray(labels)) throw new TypeError("funder labels must be an array");
  const found = Object.create(null) as Record<string, SharedFunder | undefined>;
  // An index loop, so a hole in a sparse array is refused like any other non-object.
  for (let position = 0; position < labels.length; position += 1) {
    const { address, kind, source } = (labels[position] ?? {}) as Partial<Record<keyof FunderLabel, unknown>>;
    for (const text of [address, kind, source]) {
      if (typeof text !== "string" || text.trim().length === 0) {
        throw new TypeError("a funder label needs an address, a kind and a source");
      }
    }
    const shared = SHARED_FUNDER_KINDS.find((candidate) => candidate === kind);
    if (shared === undefined) continue;
    const label: SharedFunder = { funder: address as string, kind: shared, source: source as string };
    const known = found[label.funder];
    if (known === undefined || label.kind < known.kind || (label.kind === known.kind && label.source < known.source)) {
      found[label.funder] = label;
    }
  }
  return found;
}

export interface FundingEdge {
  wallet: string;
  funder: string;
  lamports?: bigint;
  slot?: number;
  /**
   * Stable occurrence identity supplied by the evidence producer. Distinct
   * transfers, even with identical participants, slot and amount, must use
   * distinct identities. Replays must use the original identity. Legacy edges
   * without an identity are deduplicated by their complete observation tuple;
   * these cannot distinguish otherwise identical transfers.
   */
  occurrenceId?: string;
}

export interface WalletCluster {
  id: string;
  wallets: string[];
  /**
   * Wallets that funded at least one member. Each one is in this cluster too,
   * except a labelled exchange or service: funding alone does not join it.
   */
  funders: string[];
  /** Sum of known amounts for distinct observed funding edges. */
  totalLamports: bigint;
  /** Number of distinct funding sources - a fan-in of many is suspicious. */
  fundingSourceCount: number;
}

interface Node {
  parent: string;
  size: number;
}

export interface WalletClustererOptions {
  /** Labels already held for funders. Funding from a labelled exchange or service links no wallets here. */
  funderLabels?: readonly FunderLabel[];
}

export class WalletClusterer {
  private readonly nodes = new Map<string, Node>();
  private readonly fundedBy = new Map<string, Set<string>>();
  private readonly lamports = new Map<string, bigint>();
  private readonly fundingObservations = new Map<string, string>();
  /** Both sides of every transfer from or to a labelled exchange or service. */
  private readonly sharedParties = new Set<string>();
  private readonly shared: ReturnType<typeof sharedFunders>;

  constructor(options: WalletClustererOptions = {}) {
    this.shared = sharedFunders(options.funderLabels);
  }

  private ensure(wallet: string): Node {
    const existing = this.nodes.get(wallet);
    if (existing !== undefined) {
      return existing;
    }
    const node: Node = { parent: wallet, size: 1 };
    this.nodes.set(wallet, node);
    return node;
  }

  private findKnown(wallet: string): string {
    const node = this.nodes.get(wallet)!;
    if (node.parent === wallet) {
      return wallet;
    }
    const root = this.findKnown(node.parent);
    node.parent = root;
    return root;
  }

  /** A lookup never introduces an identity for which no evidence was ingested. */
  find(wallet: string): string | null {
    return this.nodes.has(wallet) ? this.findKnown(wallet) : null;
  }

  union(a: string, b: string): void {
    this.ensure(a);
    this.ensure(b);
    const rootA = this.findKnown(a);
    const rootB = this.findKnown(b);
    if (rootA === rootB) {
      return;
    }
    const nodeA = this.nodes.get(rootA) as Node;
    const nodeB = this.nodes.get(rootB) as Node;
    if (nodeA.size < nodeB.size) {
      nodeA.parent = rootB;
      nodeB.size += nodeA.size;
    } else {
      nodeB.parent = rootA;
      nodeA.size += nodeB.size;
    }
  }

  addFunding(edge: FundingEdge): void {
    const observation = JSON.stringify([edge.wallet, edge.funder, edge.slot ?? null, edge.lamports?.toString() ?? null]);
    if (edge.occurrenceId !== undefined && (typeof edge.occurrenceId !== "string" || edge.occurrenceId.trim().length === 0)) {
      throw new Error("funding occurrence identity must be nonempty");
    }
    const identity = edge.occurrenceId === undefined
      ? JSON.stringify(["legacy", observation])
      : JSON.stringify(["occurrence", edge.occurrenceId]);
    const known = this.fundingObservations.get(identity);
    if (known !== undefined) {
      if (known !== observation) throw new Error("conflicting funding occurrence");
      return;
    }
    if (this.shared[edge.funder] === undefined && this.shared[edge.wallet] === undefined) {
      this.union(edge.wallet, edge.funder);
    } else {
      // Withdrawals share an exchange, and so do deposits. Neither shows a common owner.
      for (const party of [edge.wallet, edge.funder]) {
        this.ensure(party);
        this.sharedParties.add(party);
      }
    }
    const existing = this.fundedBy.get(edge.wallet) ?? new Set<string>();
    existing.add(edge.funder);
    this.fundedBy.set(edge.wallet, existing);
    if (edge.lamports !== undefined) {
      this.lamports.set(edge.wallet, (this.lamports.get(edge.wallet) ?? 0n) + edge.lamports);
    }
    this.fundingObservations.set(identity, observation);
  }

  addCoSigners(wallets: string[]): void {
    if (wallets.length < 2) {
      return;
    }
    const first = wallets[0] as string;
    for (let i = 1; i < wallets.length; i += 1) {
      this.union(first, wallets[i] as string);
    }
  }

  get size(): number {
    return this.nodes.size;
  }

  /**
   * The linked wallets, largest cluster first. A one-wallet cluster tells callers
   * "looked up, no links". A wallet that a labelled exchange or service funded, or
   * that sent funds to one, does have a link. That link was only left out. So
   * without another link it is not listed, and callers keep it as unknown.
   */
  clusters(): WalletCluster[] {
    const grouped = new Map<string, string[]>();
    for (const wallet of this.nodes.keys()) {
      const root = this.findKnown(wallet);
      const members = grouped.get(root) ?? [];
      members.push(wallet);
      grouped.set(root, members);
    }

    const out: WalletCluster[] = [];
    for (const [root, wallets] of grouped) {
      if (wallets.length === 1 && this.sharedParties.has(root)) {
        continue;
      }
      const funders = new Set<string>();
      let total = 0n;
      for (const wallet of wallets) {
        for (const funder of this.fundedBy.get(wallet) ?? []) {
          if (funder !== wallet) {
            funders.add(funder);
          }
        }
        total += this.lamports.get(wallet) ?? 0n;
      }
      out.push({
        id: root,
        wallets: wallets.sort(),
        funders: [...funders].sort(),
        totalLamports: total,
        fundingSourceCount: funders.size,
      });
    }

    out.sort((a, b) => b.wallets.length - a.wallets.length);
    return out;
  }

  /** The cluster of clusters() that lists the wallet. Null when none does. */
  clusterOf(wallet: string): WalletCluster | null {
    const root = this.find(wallet);
    if (root === null) return null;
    for (const cluster of this.clusters()) {
      if (cluster.id === root) {
        return cluster;
      }
    }
    return null;
  }
}
