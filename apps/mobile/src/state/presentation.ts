import { useAtomValue } from "@effect/atom-react";
import {
  environmentConnectionDetails,
  connectionCatalogDisplayUrl,
  connectionRouteKind,
  distinctRelayLabels,
  type EnvironmentConnectionPresentation,
  type EnvironmentPresentation,
} from "@supaterm/client-runtime/connection";
import {
  createEnvironmentPresentationAtoms,
  createEnvironmentSummaryAtoms,
} from "@supaterm/client-runtime/state/presentation";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import { createMcpFailuresAtom } from "@supaterm/client-runtime/tools-settings";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentSession } from "./session";
import { startupListSettingsAtom } from "./startup-shells";
import { createThreadListEnvironmentsAtom } from "./thread-list-environments";

export const environmentPresentations = createEnvironmentPresentationAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  stateAtom: environmentCatalog.stateAtom,
  serverConfigValueAtom: serverEnvironment.configValueAtom,
});

export const mcpFailuresByEnvironmentAtom = createMcpFailuresAtom(environmentPresentations);

const savedOfflineEnvironmentIdsAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? new Set(preferences.value.offlineEnvironmentIds ?? [])
    : null;
}).pipe(Atom.withLabel("mobile:saved-offline-environment-ids"));

const environmentSummaries = createEnvironmentSummaryAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  presentationAtom: environmentPresentations.presentationAtom,
  savedOfflineEnvironmentIdsAtom,
});
export const {
  connectedEnvironmentIdsAtom,
  identitiesAtom: environmentIdentitiesAtom,
  offlineEnvironmentIdsAtom,
} = environmentSummaries;

export function installOfflineEnvironmentMemory(): () => void {
  return environmentSummaries.rememberOfflineEnvironments(
    appAtomRegistry,
    (offlineEnvironmentIds) =>
      void runAtomCommand(appAtomRegistry, saveMobilePreferences, { offlineEnvironmentIds }),
  );
}

export const threadListEnvironmentsAtom = createThreadListEnvironmentsAtom(
  environmentServerConfigsAtom,
  connectedEnvironmentIdsAtom,
);

/**
 * The snooze presets of each machine whose config is known, or was stored by the last launch. Every
 * such machine marks threads Done and snoozes them. Without the stored ones, each row gets its
 * swipe and menu after the first frame of a launch, which builds all of it again.
 */
export const threadListSnoozePresetsAtom = Atom.make(
  (get) =>
    new Map([
      ...Array.from(
        get(startupListSettingsAtom),
        ([id, settings]) => [id, settings.snoozePresets] as const,
      ),
      ...get(threadListEnvironmentsAtom).snoozePresetsByEnvironmentId,
    ]),
).pipe(
  // A config that says the same as the stored one must not render the rows again.
  Atom.withEquality(
    (left: ReadonlyMap<EnvironmentId, unknown>, right: ReadonlyMap<EnvironmentId, unknown>) =>
      JSON.stringify([...left]) === JSON.stringify([...right]),
  ),
  Atom.withLabel("thread-list-snooze-presets"),
);

export const relayLabelsAtom = Atom.make((get) =>
  distinctRelayLabels(get(environmentCatalog.catalogValueAtom).entries.values()),
);

export const environmentActionLabelsAtom = Atom.make((get) => {
  const entries = get(environmentCatalog.catalogValueAtom).entries;
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { target } of entries.values()) {
    if (seen.has(target.label)) duplicates.add(target.label);
    seen.add(target.label);
  }
  const labels = new Map(get(relayLabelsAtom));
  for (const entry of entries.values()) {
    const { label, environmentId } = entry.target;
    if (
      !duplicates.has(label) ||
      labels.has(environmentId) ||
      connectionRouteKind(entry) === "relay"
    )
      continue;
    const url = connectionCatalogDisplayUrl(entry);
    if (url) labels.set(environmentId, `${label} · ${url}`);
  }
  return labels;
});

export const environmentConnectionDetailsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    if (presentation === null) return null;
    const prepared = Option.getOrNull(
      get(environmentSession.preparedConnectionValueAtom(environmentId)),
    );
    return environmentConnectionDetails({
      entry: presentation.entry,
      connectionState: presentation.connection.phase,
      connectedTarget: prepared?.target,
      tailscaleIps: presentation.serverConfig?.irohEndpoints?.tailscaleIps,
      relayPath: (route) => get(environmentSession.relayRouteTransportAtom(route)),
      relayLatency: (route) => get(environmentSession.routeLatencyAtoms(route, true).latencyAtom),
    });
  }).pipe(Atom.withLabel(`mobile:environment-connection-address:${environmentId}`)),
);

const EMPTY_ENVIRONMENT_PRESENTATION_ATOM = Atom.make<EnvironmentPresentation | null>(null).pipe(
  Atom.withLabel("mobile-environment-presentation:empty"),
);

export function useEnvironmentPresentation(environmentId: EnvironmentId | null) {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const presentation = useAtomValue(
    environmentId === null
      ? EMPTY_ENVIRONMENT_PRESENTATION_ATOM
      : environmentPresentations.presentationAtom(environmentId),
  );
  return {
    isReady: catalog.isReady,
    presentation,
  };
}

const EMPTY_ENVIRONMENT_CONNECTION_ATOM = Atom.make<EnvironmentConnectionPresentation | null>(
  null,
).pipe(Atom.withLabel("mobile-environment-connection:empty"));

export function useEnvironmentConnection(environmentId: EnvironmentId | null) {
  const isReady = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) => catalog.isReady);
  const connection = useAtomValue(
    environmentId === null
      ? EMPTY_ENVIRONMENT_CONNECTION_ATOM
      : environmentPresentations.connectionAtom(environmentId),
  );
  return { isReady, connection };
}
