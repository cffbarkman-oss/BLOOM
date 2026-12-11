import { promotionalReuseStatus, type AnnouncementScheduler, type PostingService } from "@bark/community";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import type { ListingService, ListingWorkflow } from "@bark/market";
import { requireHook, type MatrixSource } from "./hooks.js";

/** Private frontier composition. All arguments reach the underlying domain checks intact. */
export function publicationHooks(matrix?: MatrixSource) {
  return {
    review(service: Pick<ListingService, "review">, ...args: Parameters<ListingService["review"]>) {
      requireHook("listing-admit", args, matrix);
      return service.review(...args);
    },
    delist(service: Pick<ListingService, "delist">, ...args: Parameters<ListingService["delist"]>) {
      requireHook("listing-remove", args, matrix);
      return service.delist(...args);
    },
    admit(workflow: Pick<ListingWorkflow, "decide">, ...args: Parameters<ListingWorkflow["decide"]>) {
      requireHook("listing-admit", args, matrix);
      return workflow.decide(...args);
    },
    remove(workflow: Pick<ListingWorkflow, "remove">, ...args: Parameters<ListingWorkflow["remove"]>) {
      requireHook("listing-remove", args, matrix);
      return workflow.remove(...args);
    },
    post(service: Pick<PostingService, "post">, ...args: Parameters<PostingService["post"]>) {
      requireHook("community-post", args, matrix);
      return service.post(...args);
    },
    publish(service: Pick<AnnouncementScheduler, "publish">, ...args: Parameters<AnnouncementScheduler["publish"]>) {
      requireHook("publication", args, matrix);
      return service.publish(...args);
    },
    visible<T>(items: readonly T[], audience: string, channel: string): T[] {
      return items.filter(item => {
        if (!audience.trim() || !channel.trim()) return false;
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
