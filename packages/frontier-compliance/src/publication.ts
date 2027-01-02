import { promotionalReuseStatus, type AnnouncementScheduler, type PostingService } from "@bark/community";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import type { ListingService, ListingWorkflow } from "@bark/market";
import { requireHook, type MatrixSource } from "./hooks.js";

/** Nothing a reader could see. trim() alone keeps zero-width and control characters; U+2800 is the blank Braille cell. */
const UNREADABLE = /^[\s\p{Default_Ignorable_Code_Point}\p{Cc}\u2800]*$/u;

/** A scope name that is not text stops the call: a pattern would read undefined as the word "undefined". */
function isBlank(name: string): boolean {
  if (typeof name !== "string") throw new TypeError("publication scope name must be text");
  return UNREADABLE.test(name);
}

/**
 * The list a source judges. A source cannot use it to swap, add or drop an argument of the domain call. The objects
 * in the list stay the caller's own. The host judges the very objects that the domain gets, so it must only read them.
 */
function frozenCopy(args: readonly unknown[]): readonly unknown[] {
  return Object.freeze([...args]);
}

/** Private frontier composition. All arguments reach the underlying domain checks intact. */
export function publicationHooks(matrix?: MatrixSource) {
  return {
    review(service: Pick<ListingService, "review">, ...args: Parameters<ListingService["review"]>) {
      requireHook("listing-admit", frozenCopy(args), matrix);
      return service.review(...args);
    },
    delist(service: Pick<ListingService, "delist">, ...args: Parameters<ListingService["delist"]>) {
      requireHook("listing-remove", frozenCopy(args), matrix);
      return service.delist(...args);
    },
    admit(workflow: Pick<ListingWorkflow, "decide">, ...args: Parameters<ListingWorkflow["decide"]>) {
      requireHook("listing-admit", frozenCopy(args), matrix);
      return workflow.decide(...args);
    },
    remove(workflow: Pick<ListingWorkflow, "remove">, ...args: Parameters<ListingWorkflow["remove"]>) {
      requireHook("listing-remove", frozenCopy(args), matrix);
      return workflow.remove(...args);
    },
    post(service: Pick<PostingService, "post">, ...args: Parameters<PostingService["post"]>) {
      requireHook("community-post", frozenCopy(args), matrix);
      return service.post(...args);
    },
    publish(service: Pick<AnnouncementScheduler, "publish">, ...args: Parameters<AnnouncementScheduler["publish"]>) {
      requireHook("publication", frozenCopy(args), matrix);
      return service.publish(...args);
    },
    visible<T>(items: readonly T[], audience: string, channel: string): T[] {
      return items.filter(item => {
        if (isBlank(audience) || isBlank(channel)) return false;
        try {
          requireHook("publication", { item, audience, channel }, matrix);
          return true;
        } catch (error) {
          if (error instanceof OwnerDecisionPending) throw error;
          return false;
        }
      });
    },
    reuse(scope: { revision: string; audience: string; channel: string }) {
      requireHook("promotion", scope, matrix);
      return promotionalReuseStatus();
    },
  };
}
