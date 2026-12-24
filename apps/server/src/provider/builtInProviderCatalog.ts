import type { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import type * as Stream from "effect/Stream";
import type { ManagedServerProvider } from "@supaterm/provider-core/server/snapshot";

export type ProviderSnapshotSource = {
  readonly supportsReviewGuides?: boolean;
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly getSnapshot: ManagedServerProvider["getSnapshot"];
  readonly refresh: ManagedServerProvider["refresh"];
  readonly streamChanges: Stream.Stream<ServerProvider>;
};
