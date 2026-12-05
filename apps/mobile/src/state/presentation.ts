import { useAtomValue } from "@effect/atom-react";
import {
  environmentConnectionAddress,
  type EnvironmentPresentation,
} from "@supaterm/client-runtime/connection";
import {
  createEnvironmentPresentationAtoms,
  createEnvironmentSummaryAtoms,
} from "@supaterm/client-runtime/state/presentation";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentSession } from "./session";
import { createThreadListEnvironmentsAtom } from "./thread-list-environments";
import { m } from "../i18n/messages";

export const environmentPresentations = createEnvironmentPresentationAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  stateAtom: environmentCatalog.stateAtom,
  serverConfigValueAtom: serverEnvironment.configValueAtom,
});

const rememberedOfflineEnvironmentIdsAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? new Set(preferences.value.offlineEnvironmentIds ?? [])
    : null;
}).pipe(Atom.withLabel("mobile:remembered-offline-environment-ids"));

const environmentSummaries = createEnvironmentSummaryAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  presentationAtom: environmentPresentations.presentationAtom,
  rememberedOfflineEnvironmentIdsAtom,
});
export const { connectedEnvironmentIdsAtom, offlineEnvironmentIdsAtom } = environmentSummaries;

/** App-lifetime: saves which environments are offline, so a relaunch keeps hiding them. */
export function installOfflineEnvironmentMemory(): () => void {
  return appAtomRegistry.subscribe(
    environmentSummaries.offlineEnvironmentIdsToRememberAtom,
    (environmentIds) => {
      if (environmentIds === null) return;
      void runAtomCommand(appAtomRegistry, saveMobilePreferences, {
        offlineEnvironmentIds: [...environmentIds],
      });
    },
    { immediate: true },
  );
}

export const threadListEnvironmentsAtom = createThreadListEnvironmentsAtom(
  environmentServerConfigsAtom,
  connectedEnvironmentIdsAtom,
);

export const environmentConnectionAddressAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    if (presentation === null) return null;
    const prepared = Option.getOrNull(
      get(environmentSession.preparedConnectionValueAtom(environmentId)),
    );
    return environmentConnectionAddress(
      {
        entry: presentation.entry,
        connectionState: presentation.connection.phase,
        connectedTarget: prepared?.target,
      },
      m,
    );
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
