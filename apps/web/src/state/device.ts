import { useAtomValue } from "@effect/atom-react";
import { createDeviceEnvironmentAtoms } from "@supaterm/client-runtime/state/device";
import {
  type DeviceHubAccess,
  resolveDeviceHubAccess,
} from "@supaterm/client-runtime/state/deviceHubAccess";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type {
  DeviceDetail,
  DeviceServiceState,
  DeviceSimlockIdentityInput,
} from "@supaterm/contracts/device";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentAtomList } from "./environmentAtomList";
import { environmentSession } from "./session";
import { useEnvironmentQuery } from "./query";
import { useMessages } from "gt-react";
import type * as Cause from "effect/Cause";

export const deviceEnvironment = createDeviceEnvironmentAtoms(connectionAtomRuntime);

export const deviceHostStatesAtom = environmentAtomList("web-device-host-states", (environmentId) =>
  deviceEnvironment.state({ environmentId, input: {} }),
);

const EMPTY_DEVICE_STATE: DeviceServiceState = {
  hosts: [],
  hostStatus: "disabled",
  hostStatuses: {},
  devices: [],
  sessions: [],
  onboardingCompleted: false,
  agentAccessEnabled: false,
  hubBasePath: "/api/device-hub",
  revision: 0,
};

export function readLoadedDeviceState(environmentId: EnvironmentId): DeviceServiceState | null {
  const atom = deviceEnvironment.state({ environmentId, input: {} });
  if (!appAtomRegistry.getNodes().has(atom)) return null;
  return AsyncResult.getOrElse(appAtomRegistry.get(atom), () => null);
}

export function useDeviceState(environmentId: EnvironmentId | null): {
  readonly state: DeviceServiceState;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly refresh: () => void;
} {
  const resolve = useMessages();
  const query = useEnvironmentQuery(
    environmentId === null ? null : deviceEnvironment.state({ environmentId, input: {} }),
    resolve,
  );
  return {
    state: query.data ?? EMPTY_DEVICE_STATE,
    loaded: query.data !== null,
    error: query.error,
    refresh: query.refresh,
  };
}

/**
 * Hub access for one environment. Bearer connections mint a ticket here; a
 * stream that gets a 401 back refreshes this atom and reconnects.
 * Keyed on the prepared connection so a re-pair produces new credentials.
 */
const deviceHubAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom((get) => {
      const prepared = Option.getOrNull(
        get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      if (prepared === null) return Effect.never;
      return resolveDeviceHubAccess({ prepared, hubBasePath: EMPTY_DEVICE_STATE.hubBasePath });
    })
    .pipe(Atom.setIdleTTL(60_000), Atom.withLabel(`device-hub-access:${environmentId}`)),
);

export function useDeviceHubAccess(
  environmentId: EnvironmentId | null,
  hostId = "local",
): DeviceHubAccess | null {
  const result = useAtomValue(
    environmentId === null ? EMPTY_ACCESS_ATOM : deviceHubAccessAtom(environmentId),
  );
  return AsyncResult.isSuccess(result)
    ? { ...result.value, query: { ...result.value.query, hostId } }
    : null;
}

const EMPTY_ACCESS_ATOM = Atom.make(AsyncResult.initial<DeviceHubAccess, never>()).pipe(
  Atom.withLabel("device-hub-access:empty"),
);

export function refreshDeviceHubAccess(environmentId: EnvironmentId): void {
  appAtomRegistry.refresh(deviceHubAccessAtom(environmentId));
}

export function renewDeviceHubAccess(
  environmentId: EnvironmentId,
  hostId = "local",
): Promise<DeviceHubAccess | null> {
  const atom = deviceHubAccessAtom(environmentId);
  appAtomRegistry.refresh(atom);
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, atom, { suspendOnWaiting: true }).pipe(
      Effect.map((access) => ({ ...access, query: { ...access.query, hostId } })),
      Effect.timeout("10 seconds"),
      Effect.orElseSucceed(() => null),
    ),
  );
}

export interface DeviceDetailKey {
  readonly environmentId: EnvironmentId;
  readonly hostId: string;
  readonly deviceId: string;
}

export interface DeviceDetailView {
  /** Settings the host last confirmed, by a read or by an action's answer. */
  readonly detail: DeviceDetail | null;
  readonly error: Cause.Cause<unknown> | null;
}

export const deviceDetailAtom = Atom.family((key: DeviceDetailKey) =>
  Atom.make<DeviceDetailView>({ detail: null, error: null }).pipe(
    Atom.withLabel(`device-detail:${key.hostId}:${key.deviceId}`),
  ),
);

/**
 * Reads a device's settings into its detail view while mounted. Reads and
 * actions share one serial lane per environment, so a read never answers
 * before an action that was sent ahead of it.
 */
export const deviceDetailReadAtom = Atom.family((key: DeviceDetailKey) =>
  Atom.make((get) =>
    deviceEnvironment.detail
      .run(get.registry, {
        environmentId: key.environmentId,
        input: { hostId: key.hostId, deviceId: key.deviceId },
      })
      .pipe(
        Effect.matchCause({
          onSuccess: (detail) => get.set(deviceDetailAtom(key), { detail, error: null }),
          onFailure: (cause) =>
            get.set(deviceDetailAtom(key), {
              detail: null,
              error: cause,
            }),
        }),
      ),
  ).pipe(Atom.withLabel(`device-detail-read:${key.hostId}:${key.deviceId}`)),
);

/**
 * Probes the environment's device hosts while mounted. Remote hosts report
 * their platforms only after a probe. Probing never installs or starts helpers.
 */
export const deviceHostProbeAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    deviceEnvironment.list.run(get.registry, { environmentId, input: {} }).pipe(Effect.ignore),
  ).pipe(Atom.withLabel(`device-host-probe:${environmentId}`)),
);

export const NO_DEVICE_PROBE_ATOM = Atom.make(AsyncResult.initial<void, never>()).pipe(
  Atom.withLabel("device-host-probe:none"),
);

/**
 * The Expo account an Expo host editor shows as it opens, for the saved
 * credential. Each open checks again; edits and manual checks use the command.
 */
export const deviceEasAccountCheck = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:device:eas-account-check",
  tag: WS_METHODS.deviceEasAccount,
  staleTimeMs: 0,
  idleTtlMs: 0,
});

const simlockIdentity = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:device:simlock-identity-check",
  tag: WS_METHODS.deviceSimlockIdentity,
});

class SimlockIdentityKey extends Data.Class<
  DeviceSimlockIdentityInput & {
    readonly environmentId: EnvironmentId;
  }
> {}

const simlockIdentityChecks = Atom.family(({ environmentId, ...input }: SimlockIdentityKey) =>
  Atom.make((get) => {
    get(simlockIdentity.permissionAtom(environmentId, input));
    return simlockIdentity.run(get.registry, { environmentId, input });
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`device-simlock-identity:${environmentId}`)),
);

export const deviceSimlockIdentityCheck = (target: {
  readonly environmentId: EnvironmentId;
  readonly input: DeviceSimlockIdentityInput;
}) =>
  simlockIdentityChecks(
    new SimlockIdentityKey({ ...target.input, environmentId: target.environmentId }),
  );
