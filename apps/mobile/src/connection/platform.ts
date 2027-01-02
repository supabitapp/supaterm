import { ClientCapabilities, PlatformConnectionSource } from "@supaterm/client-runtime/platform";
import { ConnectionBlockedError, Wakeups } from "@supaterm/client-runtime/connection";
import { msg } from "gt-react-native";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import Constants from "expo-constants";
import * as Network from "expo-network";
import { AppState } from "react-native";

import { authClientMetadata } from "../lib/authClientMetadata";
import * as Runtime from "../lib/runtime";
import * as SecureStore from "../persistence/secureStore";
import * as AppIdentityStorage from "./app-identity";
import { mobileApplicationStateWakeup } from "./app-state-wakeups";
import { appState } from "./background-activity";
import * as EnvironmentOwnedDataCleanup from "./environment-owned-data-cleanup";
import { createMobileNetworkState } from "./network-state";
import * as ConnectionStorage from "./storage";
import { translatableDetail } from "@supaterm/client-runtime/errors";

const mobileNetworkState = createMobileNetworkState({
  getNetworkState: () => Network.getNetworkStateAsync(),
  addNetworkStateListener: (listener) => Network.addNetworkStateListener(listener),
  addAppStateListener: (listener) => AppState.addEventListener("change", listener),
});

const layerConnectivity = mobileNetworkState.layerConnectivity;
const networkPathChanges = mobileNetworkState.networkPathChanges;

const layerWakeups = Wakeups.layer({
  isBackgrounded: Effect.sync(() => AppState.currentState === "background"),
  appState,
  changes: Stream.mergeAll(
    [
      Stream.callback<Wakeups.ConnectionWakeup>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let previous = AppState.currentState;
            return AppState.addEventListener("change", (state) => {
              const reason = mobileApplicationStateWakeup(previous, state);
              if (state !== "inactive") previous = state;
              if (reason !== null) Queue.offerUnsafe(queue, reason);
            });
          }),
          (subscription) => Effect.sync(() => subscription.remove()),
        ).pipe(Effect.asVoid),
      ),
      networkPathChanges,
    ],
    { concurrency: "unbounded" },
  ),
});

const layerCapabilities = Layer.succeedContext(
  Context.make(
    ClientCapabilities.PrimaryEnvironmentAuth,
    ClientCapabilities.PrimaryEnvironmentAuth.of({ bearerToken: Effect.succeedNone }),
  ).pipe(
    Context.add(
      ClientCapabilities.ClientPresentation,
      ClientCapabilities.ClientPresentation.of({
        metadata: authClientMetadata(Constants.expoConfig?.version),
      }),
    ),
    Context.add(
      ClientCapabilities.SshEnvironmentGateway,
      ClientCapabilities.SshEnvironmentGateway.of({
        provision: Effect.fn("ClientCapabilities.SshEnvironmentGateway.provision")(() =>
          Effect.fail(
            new ConnectionBlockedError({
              reason: "unsupported",
              ...translatableDetail(
                msg`${{ feature: "SSH" }} environments are only available in the desktop app.`,
              ),
            }),
          ),
        ),
        prepare: Effect.fn("ClientCapabilities.SshEnvironmentGateway.prepare")(() =>
          Effect.fail(
            new ConnectionBlockedError({
              reason: "unsupported",
              ...translatableDetail(
                msg`${{ feature: "SSH" }} environments are only available in the desktop app.`,
              ),
            }),
          ),
        ),
        disconnect: Effect.fn("ClientCapabilities.SshEnvironmentGateway.disconnect")(
          () => Effect.void,
        ),
      }),
    ),
  ),
);

const layerPlatformConnectionSource = Layer.succeed(
  PlatformConnectionSource.PlatformConnectionSource,
  PlatformConnectionSource.PlatformConnectionSource.of({
    registrations: Stream.empty,
  }),
);

const layerProvidedConnectionStorage = ConnectionStorage.layer.pipe(Layer.provide(Runtime.layer));

const layerProvidedAppIdentity = AppIdentityStorage.layer(
  SecureStore,
  AppIdentityStorage.fleetFile,
).pipe(Layer.provide(Runtime.layer));

type ConnectionPlatformLayerSource =
  | typeof layerProvidedAppIdentity
  | typeof layerProvidedConnectionStorage
  | typeof Runtime.layer
  | typeof layerConnectivity
  | typeof layerWakeups
  | typeof layerCapabilities
  | typeof layerPlatformConnectionSource
  | typeof EnvironmentOwnedDataCleanup.layer;

export const layer: Layer.Layer<
  Layer.Success<ConnectionPlatformLayerSource>,
  Layer.Error<ConnectionPlatformLayerSource>,
  Layer.Services<ConnectionPlatformLayerSource>
> = Layer.mergeAll(
  layerProvidedAppIdentity,
  layerProvidedConnectionStorage,
  Runtime.layer,
  layerConnectivity,
  layerWakeups,
  layerCapabilities,
  layerPlatformConnectionSource,
  EnvironmentOwnedDataCleanup.layer,
);
