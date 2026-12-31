import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetView } from "@supaterm/contracts/fleet";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { decodeFleetSecret, fleetMemberKey } from "@supaterm/shared/fleet";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Atom from "effect/reactivity/Atom";

import type * as ConnectionOnboarding from "../connection/onboarding.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  canOpenFleetComputers,
  connectFleetAsDevice,
  connectFleetThrough,
  joinFleetAsDevice,
  leaveFleetAsDevice,
  migrateConnectedToFleet,
  migrateToFleet,
} from "../fleet.ts";
import type * as ClientCapabilities from "../platform/capabilities.ts";
import { FleetDeviceStore } from "../platform/fleetDevice.ts";
import type * as EnvironmentSessions from "./environmentSessions.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  createRuntimeCommand,
} from "./runtime.ts";

/** Fleet as each client reads and changes it; one instance per app runtime. */
export function createFleetAtoms<R, E>(
  runtime: Atom.AtomRuntime<
    | EnvironmentRegistry
    | ConnectionOnboarding.ConnectionOnboarding
    | FleetDeviceStore
    | EnvironmentSessions.EnvironmentSessions
    | ClientCapabilities.ClientPresentation
    | HttpClient.HttpClient
    | SecureRandom.SecureRandom
    | R,
    E
  >,
) {
  // Both ways of opening computers sign in, so two at once would each mint a session for the same one.
  const opening = Semaphore.makeUnsafe(1);
  return {
    view: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:fleet:view",
      tag: WS_METHODS.fleetSubscribe,
    }),
    invite: createEnvironmentRpcCommand(runtime, {
      label: "fleet:invite",
      tag: WS_METHODS.fleetInvite,
    }),
    cancelInvitation: createEnvironmentRpcCommand(runtime, {
      label: "fleet:cancel-invitation",
      tag: WS_METHODS.fleetCancelInvitation,
    }),
    join: createEnvironmentRpcCommand(runtime, {
      label: "fleet:join",
      tag: WS_METHODS.fleetJoin,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "fleet:remove",
      tag: WS_METHODS.fleetRemove,
    }),
    leave: createEnvironmentRpcCommand(runtime, {
      label: "fleet:leave",
      tag: WS_METHODS.fleetLeave,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
    connectThrough: createRuntimeCommand(runtime, {
      label: "fleet:connect-through",
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId }: { readonly environmentId: EnvironmentId }) => environmentId,
      },
      execute: (input: { readonly environmentId: EnvironmentId; readonly view: FleetView }) =>
        opening.withPermits(1)(connectFleetThrough(input.environmentId, input.view)),
    }),
    joinAsDevice: createRuntimeCommand(runtime, {
      label: "fleet:join-as-device",
      concurrency: { mode: "singleFlight", key: () => "device" },
      execute: (invitationUrl: string) => joinFleetAsDevice(invitationUrl),
    }),
    connectAsDevice: createRuntimeCommand(runtime, {
      label: "fleet:connect-as-device",
      concurrency: { mode: "singleFlight", key: () => "device" },
      execute: () => opening.withPermits(1)(connectFleetAsDevice()),
    }),
    leaveAsDevice: createRuntimeCommand(runtime, {
      label: "fleet:leave-as-device",
      concurrency: { mode: "singleFlight", key: () => "device" },
      execute: () => leaveFleetAsDevice(),
    }),
    migrate: createRuntimeCommand(runtime, {
      label: "fleet:migrate",
      concurrency: { mode: "singleFlight", key: () => "migrate" },
      execute: (input: {
        readonly base: EnvironmentId;
        readonly others: ReadonlyArray<EnvironmentId>;
      }) => migrateToFleet(input.base, input.others),
    }),
    canOpenComputers: runtime.atom(canOpenFleetComputers),
    /** This device's member key, or null when it is not a Fleet device itself. */
    migrateConnected: createRuntimeCommand(runtime, {
      label: "fleet:migrate-connected",
      concurrency: { mode: "singleFlight", key: () => "migrate" },
      execute: (
        candidates: ReadonlyArray<{
          readonly environmentId: EnvironmentId;
          readonly local: boolean;
        }>,
      ) => migrateConnectedToFleet(candidates),
    }),
    deviceKey: createRuntimeCommand(runtime, {
      label: "fleet:device-key",
      execute: () =>
        FleetDeviceStore.pipe(
          Effect.flatMap((store) => store.get),
          Effect.map((identity) =>
            identity._tag === "Some"
              ? fleetMemberKey(decodeFleetSecret(identity.value.secret))
              : null,
          ),
        ),
    }),
  };
}
