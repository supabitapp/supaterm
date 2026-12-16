import type { OrchestrationV2ProjectedTurnItem } from "@supaterm/contracts";

import { handoffRequestState } from "./handoffRequest.ts";
import { linkRequestState } from "./linkRequest.ts";
import { secretRequestState } from "./secretRequest.ts";

type LogRowKind = "answered" | "pending-elsewhere";

export function agentRequestDisplayIsLogRow<Display extends { readonly kind: string }>(
  display: Display,
): display is Extract<Display, { readonly kind: LogRowKind }> {
  return display.kind === "answered" || display.kind === "pending-elsewhere";
}

export function agentRequestIsLogRow({
  item,
  visibility,
}: Pick<OrchestrationV2ProjectedTurnItem, "item" | "visibility">): boolean {
  switch (item.type) {
    case "secret_request":
      return agentRequestDisplayIsLogRow(secretRequestState(item, visibility));
    case "link_request":
      return agentRequestDisplayIsLogRow(linkRequestState(item, visibility));
    case "handoff_request":
      return agentRequestDisplayIsLogRow(handoffRequestState(item, visibility));
    default:
      return false;
  }
}
