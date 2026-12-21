import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentConnectionPresentation,
  EnvironmentPresentation,
} from "@supaterm/client-runtime/connection";
import {
  createEnvironmentPresentationAtoms,
  createEnvironmentSummaryAtoms,
} from "@supaterm/client-runtime/state/presentation";
import { EnvironmentId, type HostPressure, type ServerConfig } from "@supaterm/contracts";
import { isAgentMcpServerOff } from "@supaterm/shared/agentTools";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { shallow } from "zustand/shallow";

import { environmentCatalog } from "../connection/catalog";
import {
  rememberPrimaryEnvironment,
  type RememberedPrimaryEnvironment,
} from "../environments/primary/remembered";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { getClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentServerConfigsAtom, primaryServerConfigAtom, serverEnvironment } from "./server";
import { environmentShell, expectsPrimaryEnvironment } from "./shell";

const presentationConfigAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    if (config === null) return null;
    const { hostPressure: _hostPressure, ...presentation } = config;
    const previous = Option.getOrNull(get.self<Omit<ServerConfig, "hostPressure"> | null>());
    return previous !== null && shallow(previous, presentation) ? previous : presentation;
  }).pipe(Atom.withLabel(`web-environment-presentation-config:${environmentId}`)),
);

export const environmentPresentations = createEnvironmentPresentationAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  stateAtom: environmentCatalog.stateAtom,
  serverConfigValueAtom: presentationConfigAtom,
});

export function hasMcpGateway(environment: EnvironmentPresentation) {
  return (
    environment.serverConfig?.environment.capabilities.agentMcpServerUpdates === true &&
    environment.serverConfig.settings.mcpGatewayEnabled
  );
}

export const mcpFailuresByEnvironmentAtom = Atom.make((get) => {
  const presentations = get(environmentPresentations.presentationsAtom);
  return [...get(environmentPresentations.providersByEnvironmentAtom)].flatMap(
    ([environmentId, providers]) => {
      const environment = presentations.get(environmentId);
      if (
        environment?.connection.phase !== "connected" ||
        !environment.serverConfig?.environment.capabilities.agentMcpServerUpdates
      )
        return [];
      const { settings } = environment.serverConfig;
      const gateway = settings.mcpGatewayEnabled;
      const failures = providers.flatMap((provider) =>
        !provider.enabled
          ? []
          : (provider.mcpStartupFailures ?? [])
              .filter(
                ({ name, projectId, signIn }) =>
                  !isAgentMcpServerOff(settings, name, projectId) &&
                  !(signIn && settings.dismissedMcpSignIns.includes(name)),
              )
              .map((failure) => ({
                ...failure,
                instanceId: provider.instanceId,
                provider: provider.displayName ?? provider.driver,
              })),
      );
      if (!failures.length) return [];
      return [{ environmentId, label: environment.entry.target.label, failures, gateway }];
    },
  );
}).pipe(Atom.withLabel("web-mcp-startup-failures"));

export const hasMcpFailuresAtom = Atom.make((get) => get(mcpFailuresByEnvironmentAtom).length > 0);

// Host telemetry replaces the config on every sample. Only pressure widgets read the samples.
export const environmentHostPressureAtom = Atom.make((get) => {
  const next = new Map<EnvironmentId, HostPressure>();
  for (const [environmentId, config] of get(environmentServerConfigsAtom)) {
    if (config.hostPressure !== undefined) next.set(environmentId, config.hostPressure);
  }
  const previous = Option.getOrNull(get.self<ReadonlyMap<EnvironmentId, HostPressure>>());
  return previous !== null && shallow(previous, next) ? previous : next;
}).pipe(Atom.withLabel("web-environment-host-pressure"));

const OFFLINE_ENVIRONMENTS_STORAGE_KEY = "supaterm:offline-environments:v1";
const StoredOfflineEnvironmentIds = Schema.Array(EnvironmentId);

export const environmentSummaries = createEnvironmentSummaryAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  presentationAtom: environmentPresentations.presentationAtom,
  savedOfflineEnvironmentIdsAtom: Atom.make<ReadonlySet<EnvironmentId> | null>(
    new Set(
      readLocalStorageValue(OFFLINE_ENVIRONMENTS_STORAGE_KEY, [], StoredOfflineEnvironmentIds),
    ),
  ),
});

export function startOfflineEnvironmentMemory(): void {
  environmentSummaries.rememberOfflineEnvironments(appAtomRegistry, (offlineEnvironmentIds) =>
    writeLocalStorageValue(
      OFFLINE_ENVIRONMENTS_STORAGE_KEY,
      offlineEnvironmentIds,
      [],
      StoredOfflineEnvironmentIds,
    ),
  );
}

const livePrimaryEnvironmentAtom = Atom.make((get): RememberedPrimaryEnvironment | null => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null || get(environmentShell.statusAtom(environmentId)) !== "live") {
    return null;
  }
  const environment = get(primaryServerConfigAtom)?.environment;
  if (environment?.environmentId !== environmentId) return null;
  const { label, serverVersion } = environment;
  const previous = Option.getOrNull(get.self<RememberedPrimaryEnvironment | null>());
  const next = { environmentId, label, serverVersion };
  return previous !== null && shallow(previous, next) ? previous : next;
}).pipe(Atom.withLabel("web-live-primary-environment"));

export function startPrimaryEnvironmentMemory(): void {
  appAtomRegistry.subscribe(
    livePrimaryEnvironmentAtom,
    (environment) => {
      // First-run setup needs the server's own answer about the workspace, so it never opens early.
      if (environment !== null && getClientSettings().onboardingCompletedAt !== null) {
        rememberPrimaryEnvironment(environment);
      }
    },
    { immediate: true },
  );
}

const EMPTY_ENVIRONMENT_PRESENTATION_ATOM = Atom.make<EnvironmentPresentation | null>(null).pipe(
  Atom.withLabel("web-environment-presentation:empty"),
);

/** The catalog has loaded without a usable connection to the environment (as `enabledEnvironmentIds` counts them). */
export const environmentUnreachableAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) => {
    if (environmentId === null) return false;
    const catalog = get(environmentCatalog.catalogValueAtom);
    if (!catalog.isReady) return false;
    // The catalog is ready before primary discovery lands; until then it cannot prove absence.
    if (
      expectsPrimaryEnvironment() &&
      !Array.from(catalog.entries.values()).some(
        (entry) => entry.target._tag === "PrimaryConnectionTarget",
      )
    ) {
      return false;
    }
    const entry = catalog.entries.get(environmentId);
    return !entry?.enabled || entry.unsupportedReason !== undefined;
  }),
);

const EMPTY_ENVIRONMENT_CONNECTION_ATOM = Atom.make<EnvironmentConnectionPresentation | null>(
  null,
).pipe(Atom.withLabel("web-environment-connection:empty"));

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

export function useEnvironmentConnection(environmentId: EnvironmentId | null) {
  const isReady = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) => catalog.isReady);
  const connection = useAtomValue(
    environmentId === null
      ? EMPTY_ENVIRONMENT_CONNECTION_ATOM
      : environmentPresentations.connectionAtom(environmentId),
  );
  return { isReady, connection };
}
