import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentPresentation } from "@supaterm/client-runtime/connection";
import {
  createEnvironmentPresentationAtoms,
  createEnvironmentSummaryAtoms,
} from "@supaterm/client-runtime/state/presentation";
import { EnvironmentId } from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "./server";
import { expectsPrimaryEnvironment } from "./shell";

export const environmentPresentations = createEnvironmentPresentationAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  stateAtom: environmentCatalog.stateAtom,
  serverConfigValueAtom: serverEnvironment.configValueAtom,
});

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
