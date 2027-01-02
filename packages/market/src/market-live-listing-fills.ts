/**
 * Live changes to the sell listings between two snapshots.
 *
 * A snapshot is one complete read of the listings. Purchases go on after it, and the network reports each as an
 * event. This module puts the confirmed events that a snapshot does not include yet on top of it. A partly sold
 * listing then stays on offer with exactly the units left.
 *
 * Every read starts again from the host's snapshot. An event counts only above the slot of that snapshot. That
 * makes a reconnect simple, and one rule covers a snapshot that is ahead of the stream and one that lags behind it:
 *
 *   1. Subscribe to the marketplace events, and pass each one to `SellListingService.observe`.
 *   2. Then read a snapshot, at the first slot of the stream or later. Return it from the `snapshot` option.
 *   3. Now and then pass a "caught-up" notice. It keeps the snapshot fresh without a new read.
 *   4. After a lost connection, start again at 1. Until then the listings go stale by themselves. Notices count
 *      only if their slots join up with the snapshot.
 *
 * - The events are counted in chain order, so the order in which they arrive does not matter. A second delivery is
 *   recognised by its transaction and its position in it.
 * - An ended listing stays ended. No event offers it again, only a newer snapshot can.
 * - An event that cannot be read, or that contradicts its first delivery, may hide a purchase. Its listing is
 *   withdrawn until a snapshot covers that slot.
 * - What an event claims about a listing gets the same checks as a snapshot, in SellListingService. That includes
 *   the exact zero Bark fee and the rule that what is left is a whole number of lots.
 *
 * MarketService holds the events, in process memory only. They name the seller and never the buyer.
 */
import { isDeepStrictEqual } from "node:util";
import { listingOf, MAX_SELL_LISTINGS, ownValue, type SellListing, type SellListingNetwork, type SellListingTerms } from "./market-sell-listings.js";

interface ListingEventBase {
  readonly network: SellListingNetwork;
  readonly listingId: string;
  /** The owner of the listing. An event that names another one changes nothing. */
  readonly seller: string;
  readonly signature: string;
  /** Position in the transaction. One purchase can hold several fills. */
  readonly index: number;
  /** The slot of the transaction itself. */
  readonly slot: number;
  /** A processed event can still disappear, so it does not count. Pass it on again once it is confirmed. */
  readonly commitment: "processed" | "confirmed" | "finalized";
}
/** One change to one listing, as the host decoded it from a transaction. Other fields are ignored and not kept. */
export type SellListingEvent = ListingEventBase & (
  | { readonly kind: "listed";
      readonly listing: Pick<SellListing, "projectId" | "tokenMint" | "quoteMint" | "terms" | "expiresAt" | "barkFeeBps"> }
  /** A purchase of `units`, not the total sold so far. */
  | { readonly kind: "filled"; readonly units: bigint }
  /** Replaces the terms and the expiry. As in SellListing, the quantity includes what is already sold. */
  | { readonly kind: "updated"; readonly terms: SellListingTerms; readonly expiresAt: number }
  | { readonly kind: "removed" }
);
/** The host passed on every confirmed event of these slots, both ends included. */
export interface SellListingsCaughtUp {
  readonly kind: "caught-up";
  readonly network: SellListingNetwork;
  readonly from: number;
  readonly to: number;
  /** Unix seconds at which `to` was the newest confirmed slot. */
  readonly observedAt: number;
}
export type SellListingNotice = SellListingEvent | SellListingsCaughtUp;

/** What became of a notice. After "gap", "unreadable" or "too-many", read a new snapshot. */
export type SellListingObservation =
  /** Buyers and sellers see it from now on. */
  | "applied"
  /** Kept until the host has a snapshot, or until its listing is known. */
  | "waiting"
  /** The snapshot includes it, or it came before. */
  | "already-counted"
  /** The listing is sold or removed. The event cannot offer it again. */
  | "ended"
  | "already-listed"
  | "unconfirmed"
  | "other-network"
  | "other-seller"
  /** Bark cannot read it, or cannot read its listing with it. That listing, if any, is not offered until a snapshot
   * covers the slot. If only an earlier event was missing, its arrival repairs that. */
  | "unreadable"
  /** The slots do not join up with the snapshot, so events may be missing. A notice that fills the gap also helps. */
  | "gap"
  /** More events or listings than Bark takes. Nothing is offered until a snapshot fits and covers them all. */
  | "too-many";

/** Most events held for one network. A host that reads a snapshot now and then never gets near it. */
export const MAX_HELD_LISTING_EVENTS = 10_000;

type Fields = Readonly<Record<PropertyKey, unknown>>;
type HeldEvent = {
  readonly listingId: string;
  readonly seller: string;
  readonly signature: string;
  readonly index: number;
  readonly slot: number;
  /** Set if the listing had ended when this came: the slot of the snapshot in use. The event does not count on it. */
  readonly endedAt: number | null;
} & (
  | { readonly kind: "listed"; readonly row: Fields }
  | { readonly kind: "filled"; readonly units: bigint }
  | { readonly kind: "updated"; readonly terms: Fields & { readonly quantityUnits: bigint }; readonly expiresAt: unknown }
  | { readonly kind: "removed" }
  | { readonly kind: "unreadable" }
);

/** What MarketService keeps for one network. */
export interface HeldListingEvents {
  /** By listing id, each list in chain order. */
  readonly events: Map<string, readonly HeldEvent[]>;
  /** The events in all lists. */
  size: number;
  /** Events up to this slot may be missing here: dropped to make room, or not held because a snapshot included them
   * already. So an older snapshot is not used. -1 before that. */
  floor: number;
  /** The unbroken slots, both ends included, that the last "caught-up" notices vouch for. */
  coverage: { readonly from: number; readonly to: number; readonly observedAt: number } | null;
}

/** A snapshot of the right network whose envelope was checked. Its rows were not. */
export interface ListingRows {
  readonly slot: number;
  readonly observedAt: number;
  readonly listings: readonly unknown[];
}
export interface LiveListingRows extends ListingRows {
  /** By listing id: the slot of its last event. */
  readonly changedAt: Readonly<Record<string, number | undefined>>;
}
export interface LiveListings {
  /** `snapshot` is the host's current one, or null. */
  observe(notice: unknown, snapshot: ListingRows | null): SellListingObservation;
  /** The snapshot with the later events on top. Null if it is too old for the events that are still held. */
  overlay(snapshot: ListingRows): LiveListingRows | null;
}

const LISTING_ID = /^[\x21-\x7e]{1,128}$/;
/** 64 bytes in base58. */
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const LONGEST_ADDRESS = 44;
/** Within one slot the order of transactions is not known. The network took an update only while the listing was
 * open, so it comes before the purchases. */
const KINDS: readonly HeldEvent["kind"][] = ["listed", "updated", "filled", "removed", "unreadable"];

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** An own copy of flat data. An accessor reads as undefined, so the checks refuse it later. */
function flat(value: unknown): Fields {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(Reflect.ownKeys(value).map(key => [key, ownValue(value, key)]));
}

function chainOrder(a: HeldEvent, b: HeldEvent): number {
  return a.slot - b.slot || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
    (a.signature < b.signature ? -1 : a.signature > b.signature ? 1 : a.index - b.index);
}

interface CurrentListing {
  readonly row: Fields;
  readonly ended: boolean;
  /** The last slot that the row includes. */
  readonly slot: number;
}

/** One listing after the events above the snapshot slot. Null if there is no listing, or none that could change.
 * `base` is its row in the snapshot, if it has one. `events` are in chain order. The result is not checked yet. */
function currentListing(base: unknown, events: readonly HeldEvent[], snapshotSlot: number): CurrentListing | null {
  const created = base === undefined
    ? events.find((event): event is Extract<HeldEvent, { kind: "listed" }> => event.kind === "listed" && event.slot > snapshotSlot) : null;
  if (created === undefined) return null;
  const row = created?.row ?? flat(base);
  const { seller, soldUnits, removed } = row, quantityUnits = ownValue(row.terms, "quantityUnits");
  let slot = created?.slot ?? snapshotSlot;
  if (typeof seller !== "string" || typeof soldUnits !== "bigint" || typeof removed !== "boolean" || typeof quantityUnits !== "bigint")
    return created && { row, ended: false, slot };
  let sold: bigint = soldUnits, gone: boolean = removed, quantity: bigint = quantityUnits;
  let update: Extract<HeldEvent, { kind: "updated" }> | null = null, unclear = false, unreadable = false;
  for (const event of events) {
    if (event.slot <= snapshotSlot || event.kind === "listed" || event.seller !== seller) continue;
    // A late purchase still belongs in an ended listing's record.
    if (event.kind === "filled") sold += event.units;
    else if (event.kind === "removed") gone = true;
    else if (gone || sold >= quantity || event.endedAt === snapshotSlot) continue;
    else if (event.kind === "unreadable") unreadable = true;
    else {
      // Of two different updates in one slot, nobody can tell which came last. One transaction with both is clear.
      unclear = update?.slot === event.slot && (unclear || (update.signature !== event.signature &&
        !isDeepStrictEqual([update.terms, update.expiresAt], [event.terms, event.expiresAt])));
      update = event;
      quantity = event.terms.quantityUnits;
    }
    slot = Math.max(slot, event.slot);
  }
  const ended = gone || sold >= quantity;
  if (!ended && (unreadable || unclear)) return { row: { id: row.id, seller, projectId: row.projectId }, ended, slot };
  return { ended, slot, row: { ...row, soldUnits: sold, removed: gone, terms: update?.terms ?? row.terms,
    expiresAt: update ? update.expiresAt : row.expiresAt } };
}

/** `nextSlot` stands in for a slot that cannot be read. Any newer snapshot then covers the event. */
function heldEvent(notice: unknown, listingId: string, seller: string, nextSlot: number): HeldEvent {
  const [kind, signature, index, slot, units, expiresAt] =
    ["kind", "signature", "index", "slot", "units", "expiresAt"].map(key => ownValue(notice, key));
  const base = { listingId, seller, signature: "", index: 0, slot: isCount(slot) ? slot : nextSlot, endedAt: null };
  if (typeof signature !== "string" || !SIGNATURE.test(signature) || !isCount(index) || !isCount(slot)) return { ...base, kind: "unreadable" };
  const placed = { ...base, signature, index };
  if (kind === "removed") return { ...placed, kind };
  if (kind === "filled" && typeof units === "bigint" && units > 0n) return { ...placed, kind, units };
  const terms = flat(ownValue(notice, "terms")), { quantityUnits } = terms;
  if (kind === "updated" && typeof quantityUnits === "bigint") return { ...placed, kind, terms: { ...terms, quantityUnits }, expiresAt };
  if (kind !== "listed") return { ...placed, kind: "unreadable" };
  const listing = ownValue(notice, "listing");
  const [projectId, tokenMint, quoteMint, until, barkFeeBps] =
    ["projectId", "tokenMint", "quoteMint", "expiresAt", "barkFeeBps"].map(key => ownValue(listing, key));
  return { ...placed, kind, row: { id: listingId, seller, projectId, tokenMint, quoteMint, terms: flat(ownValue(listing, "terms")),
    soldUnits: 0n, removed: false, expiresAt: until, barkFeeBps } };
}

/** The live listings of one network over the events that MarketService holds for it. */
export function liveListings(network: SellListingNetwork, held: HeldListingEvents): LiveListings {
  /** An older snapshot would miss the dropped events, so it is not used from now on. */
  const drop = (through: number): void => {
    held.floor = Math.max(held.floor, through);
    held.size = 0;
    for (const [listingId, events] of held.events) {
      const kept = events.filter(event => event.slot > through);
      held.size += kept.length;
      if (kept.length > 0) held.events.set(listingId, kept);
      else held.events.delete(listingId);
    }
  };
  const caughtUp = (notice: unknown, snapshotSlot: number | null): SellListingObservation => {
    const [from, to, observedAt] = ["from", "to", "observedAt"].map(key => ownValue(notice, key));
    if (!isCount(from) || !isCount(to) || from > to || typeof observedAt !== "number" || !Number.isFinite(observedAt) || observedAt < 0)
      return "unreadable";
    const last = held.coverage, newest = last === null || to >= last.to;
    if (last !== null && from <= last.to + 1 && to + 1 >= last.from)
      held.coverage = { from: Math.min(from, last.from), ...(newest ? { to, observedAt } : { to: last.to, observedAt: last.observedAt }) };
    else if (newest) held.coverage = { from, to, observedAt };
    if (snapshotSlot === null) return "waiting";
    return held.coverage!.from > snapshotSlot + 1 ? "gap" : to < snapshotSlot ? "already-counted" : "applied";
  };

  const overlay: LiveListings["overlay"] = snapshot => {
    if (snapshot.slot < held.floor) return null;
    const changedAt: Record<string, number | undefined> = Object.create(null);
    const inSnapshot: Record<string, true | undefined> = Object.create(null);
    const listings: unknown[] = [];
    const show = (id: string, base: unknown): void => {
      const current = currentListing(base, held.events.get(id)!, snapshot.slot);
      if (current !== null) changedAt[id] = current.slot;
      if (current !== null || base !== undefined) listings.push(current?.row ?? base);
    };
    for (const row of snapshot.listings) {
      const id = ownValue(row, "id");
      if (typeof id !== "string" || !held.events.has(id)) listings.push(row);
      else { inSnapshot[id] = true; show(id, row); }
    }
    for (const id of held.events.keys()) if (!inSnapshot[id]) show(id, undefined);
    const { coverage } = held;
    const vouched = coverage !== null && coverage.from <= snapshot.slot + 1 && coverage.to >= snapshot.slot;
    return { listings, changedAt, slot: vouched ? coverage.to : snapshot.slot,
      observedAt: vouched ? Math.max(snapshot.observedAt, coverage.observedAt) : snapshot.observedAt };
  };

  return {
    overlay,
    observe(notice, given) {
      const snapshot = given !== null && given.slot >= held.floor ? given : null;
      if (ownValue(notice, "network") !== network) return "other-network";
      if (ownValue(notice, "kind") === "caught-up") return caughtUp(notice, snapshot?.slot ?? null);
      const commitment = ownValue(notice, "commitment"), listingId = ownValue(notice, "listingId"), seller = ownValue(notice, "seller");
      if (commitment !== "confirmed" && commitment !== "finalized") return "unconfirmed";
      if (typeof listingId !== "string" || !LISTING_ID.test(listingId) || typeof seller !== "string" || seller.length > LONGEST_ADDRESS)
        return "unreadable";
      const counted = snapshot?.slot ?? held.floor;
      let event = heldEvent(notice, listingId, seller, counted + 1);
      if (event.slot <= counted) {
        // It is not held, so a snapshot that lacks it is not used from now on.
        held.floor = Math.max(held.floor, event.slot);
        return "already-counted";
      }

      const events = held.events.get(listingId) ?? [];
      const known = events.find(other => other.signature === event.signature && other.index === event.index && other.seller === seller);
      if (known) {
        // Count it from the later slot. A snapshot between the two may not include it.
        const slot = Math.max(known.slot, event.slot);
        const same = isDeepStrictEqual({ ...known, slot, endedAt: null }, { ...event, slot });
        const { signature, index } = known;
        const merged: HeldEvent = same ? { ...known, slot } : { listingId, seller, signature, index, slot, endedAt: null, kind: "unreadable" };
        held.events.set(listingId, events.map(other => other === known ? merged : other).sort(chainOrder));
        return merged.kind === "unreadable" ? "unreadable" : "already-counted";
      }

      let before: CurrentListing | null = null, after: CurrentListing | null = null;
      if (snapshot !== null) {
        const rows = snapshot.listings.filter(row => ownValue(row, "id") === listingId);
        // Two rows with one id are both refused, so no event can change either.
        const current = (all: readonly HeldEvent[]) => rows.length > 1 ? null : currentListing(rows[0], all, snapshot.slot);
        before = current(events);
        if (before !== null && before.row.seller !== seller) return "other-seller";
        if (event.kind === "listed" && (before !== null || rows.length > 0)) return "already-listed";
        if (before?.ended) event = { ...event, endedAt: snapshot.slot };
        after = current([...events, event].sort(chainOrder));
      }
      if (held.size >= MAX_HELD_LISTING_EVENTS && snapshot !== null) drop(snapshot.slot);
      if (held.size >= MAX_HELD_LISTING_EVENTS) {
        drop([...held.events.values()].flat().reduce((latest, { slot }) => Math.max(latest, slot), event.slot));
        return "too-many";
      }
      held.events.set(listingId, [...(held.events.get(listingId) ?? []), event].sort(chainOrder));
      held.size++;
      if (before?.ended) return "ended";
      if (event.kind === "unreadable" || (after !== null && listingOf(after.row) === null)) return "unreadable";
      if (snapshot === null || after === null) return "waiting";
      return event.kind === "listed" && overlay(snapshot)!.listings.length > MAX_SELL_LISTINGS ? "too-many" : "applied";
    },
  };
}
