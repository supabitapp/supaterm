import type { EnvironmentPresentation, NetworkStatus } from "@supaterm/client-runtime/connection";
import type { EnvironmentCatalogState } from "@supaterm/client-runtime/state/connections";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  createEnvironmentSummaryAtoms,
  leftOutEnvironmentIds,
} from "@supaterm/client-runtime/state/presentation";
import * as Atom from "effect/reactivity/Atom";

import { projectWorkspaceConnectionState } from "./workspaceModel";

export function createWorkspaceConnectionAtoms(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly networkStatusValueAtom: Atom.Atom<NetworkStatus>;
  readonly presentationAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<EnvironmentPresentation | null>;
}) {
  const { environmentsAtom } = createEnvironmentSummaryAtoms(input);
  const isReadyAtom = input.catalogValueAtom.pipe(Atom.map((catalog) => catalog.isReady));
  const stateAtom = Atom.make((get) =>
    projectWorkspaceConnectionState({
      isReady: get(isReadyAtom),
      networkStatus: get(input.networkStatusValueAtom),
      environments: get(environmentsAtom),
    }),
  ).pipe(Atom.withLabel("mobile:workspace-connection-state"));
  const leftOutEnvironmentIdsAtom = Atom.make((get) =>
    leftOutEnvironmentIds(get(environmentsAtom)),
  );
  return { environmentsAtom, stateAtom, isReadyAtom, leftOutEnvironmentIdsAtom };
}
