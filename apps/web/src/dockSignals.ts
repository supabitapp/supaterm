import { createEnvironmentRpcSubscriptionAtomFamily } from "@supaterm/client-runtime/state/runtime";
import { type EnvironmentId, WS_METHODS } from "@supaterm/contracts";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "./connection/runtime";
import {
  getClientSettings,
  isClientSettingsHydrated,
  subscribeClientSettings,
  subscribeClientSettingsHydration,
} from "./hooks/useSettings";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentSummaries } from "./state/presentation";

const dockSignalEvents = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:dock-signals",
  tag: WS_METHODS.subscribeDockSignals,
  // Stream atoms publish only the last value per chunk; every signal must arrive.
  transform: (stream) => stream.pipe(Stream.rechunk(1)),
});

const newestDockSignalsAtom = Atom.make((get) =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).map(
    (environmentId) =>
      [environmentId, get(dockSignalEvents({ environmentId, input: {} }))] as const,
  ),
);

/** Plays what agents send to this Mac's Dock icon, for as long as the user leaves that on. */
export function startDockSignals(): () => void {
  // An atom keeps its newest event across reconnects; `sentAt` tells a new signal from that one.
  const played = new Map<EnvironmentId, number>();
  let stopListening: (() => void) | undefined;

  const listen = () => {
    // What the atoms already hold was sent before listening started.
    let baseline = true;
    return appAtomRegistry.subscribe(
      newestDockSignalsAtom,
      (newest) => {
        for (const [environmentId, result] of newest) {
          if (!AsyncResult.isSuccess(result)) continue;
          const { sentAt, signal } = result.value;
          if (played.get(environmentId) === sentAt) continue;
          played.set(environmentId, sentAt);
          if (!baseline) window.desktopBridge?.playDockSignal(signal);
        }
        baseline = false;
      },
      { immediate: true },
    );
  };

  const sync = () => {
    if (isClientSettingsHydrated() && getClientSettings().agentDockSignalsEnabled) {
      stopListening ??= listen();
    } else {
      stopListening?.();
      stopListening = undefined;
    }
  };
  const stopSettings = subscribeClientSettings(sync);
  // A profile with no saved settings hydrates without a settings change.
  const stopHydration = subscribeClientSettingsHydration(sync);
  sync();
  return () => {
    stopSettings();
    stopHydration();
    stopListening?.();
  };
}
