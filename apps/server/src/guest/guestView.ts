import {
  ProjectId,
  ProviderInstanceId,
  isProviderSendTurnSupportedImageMimeType,
  type ChatAttachment,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2TurnItem,
  type OrchestrationV2ThreadProjection,
  type GuestShareGuest,
  type GuestShareId,
} from "@supaterm/contracts";
import { guestItem } from "./guestItems.ts";
import type {
  GuestShareView,
  GuestThreadModel,
  OrchestrationV2AppThread,
  ServerProvider,
} from "@supaterm/contracts";

/** The thread's model as the owner's composer labels it, from the configured providers. */
export function guestThreadModel(
  selection: OrchestrationV2AppThread["modelSelection"],
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">>,
): GuestThreadModel {
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  const model = provider?.models.find((candidate) => candidate.slug === selection.model);
  return {
    driver: provider?.driver ?? null,
    name: model?.name ?? selection.model,
    ...(model?.shortName === undefined ? {} : { shortName: model.shortName }),
    ...(model?.subProvider === undefined ? {} : { subProvider: model.subProvider }),
  };
}

/** The share as `guest` sees it, or null once nobody can open it. */
export function guestShareView(
  thread: OrchestrationV2AppThread,
  guest: GuestShareGuest,
  model: GuestThreadModel,
  voice: boolean,
): GuestShareView | null {
  const share = thread.guestShare;
  if (!share?.permission) return null;
  return {
    shareId: share.id,
    title: thread.title,
    guest,
    messages: share.messages.filter((message) => message.status !== "dismissed"),
    model,
    permission: share.permission,
    ...(share.sendUntil === undefined ? {} : { sendUntil: share.sendUntil }),
    ...(voice ? { voice } : {}),
  };
}

export const threadOf = (event: OrchestrationV2DomainEvent): OrchestrationV2AppThread | null => {
  switch (event.type) {
    case "thread.guest-share-updated":
    case "thread.metadata-updated":
    case "thread.model-selection-updated":
    case "thread.provider-switched":
    // Raising the mode stops guests who may send from doing so.
    case "thread.runtime-mode-updated":
      return event.payload;
    default:
      return null;
  }
};

/** A guest sees that a file changed, never the text of the change, whatever its status. */
export const withoutFileText = (item: OrchestrationV2TurnItem): OrchestrationV2TurnItem => {
  if (item.type !== "file_change") return guestItem(item);
  const { diffStr: _diff, oldStr: _old, newStr: _new, ...shown } = item;
  return shown;
};
export const rowWithoutFileText = <Row extends { readonly item: OrchestrationV2TurnItem }>(
  row: Row,
): Row => ({ ...row, item: withoutFileText(row.item) });

export const guestTimelineEvents = new Set<OrchestrationV2DomainEvent["type"]>([
  "run.created",
  "run.updated",
  "run-attempt.created",
  "run-attempt.updated",
  "node.updated",
  "subagent.updated",
  "runtime-request.updated",
  "message.updated",
  "turn-item.updated",
  "plan.updated",
]);

function guestThread(thread: OrchestrationV2AppThread): OrchestrationV2AppThread {
  const instanceId = ProviderInstanceId.make("guest");
  return {
    id: thread.id,
    title: thread.title,
    createdBy: thread.createdBy,
    creationSource: thread.creationSource,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    projectId: ProjectId.make("guest"),
    providerInstanceId: instanceId,
    modelSelection: { instanceId, model: thread.modelSelection.model },
    runtimeMode: thread.runtimeMode,
    branch: null,
    worktreePath: null,
    lineage: {
      rootThreadId: thread.id,
      parentThreadId: null,
      relationshipToParent: thread.lineage.relationshipToParent,
    },
    activeProviderThreadId: null,
    forkedFrom: null,
    archivedAt: null,
    deletedAt: null,
    doneAt: null,
    doneOverride: null,
    lastVisitedAt: null,
  };
}

export const endsShareFor = (shareId: GuestShareId) => (event: OrchestrationV2DomainEvent) => {
  if (event.type === "thread.archived" || event.type === "thread.deleted") return true;
  const updated = threadOf(event);
  return updated !== null && updated.guestShare?.id !== shareId;
};
export function inlineGuestAttachment(attachment: ChatAttachment) {
  return (
    attachment.type === "image" && isProviderSendTurnSupportedImageMimeType(attachment.mimeType)
  );
}

export function guestProjection(projection: OrchestrationV2ThreadProjection) {
  return {
    ...projection,
    thread: guestThread(projection.thread),
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    turnItems: projection.turnItems.map(withoutFileText),
    visibleTurnItems: projection.visibleTurnItems.map(rowWithoutFileText),
  };
}
