import { guestShareAccess } from "@supaterm/contracts/guestShare";
import type { GuestShareView, GuestThreadModel } from "@supaterm/contracts/guestStream";
import type { OrchestrationV2AppThread } from "@supaterm/contracts/orchestrationV2";
import type { ServerProvider } from "@supaterm/contracts/server";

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

/** The share as its guests see it, or null once the thread has none. */
export function guestShareView(
  thread: OrchestrationV2AppThread,
  model: GuestThreadModel,
  location: Pick<GuestShareView, "projectName" | "machineName" | "workspaceRoot">,
): GuestShareView | null {
  const share = thread.guestShare;
  if (!share) return null;
  return {
    shareId: share.id,
    title: thread.title,
    expiresAt: share.expiresAt,
    model,
    access: guestShareAccess(share),
    canCancel: true,
    ...location,
  };
}
