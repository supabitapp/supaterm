import { linkableMachine, supportsPeerLinks } from "@supaterm/client-runtime/link-request";
import { DIRECT_LINK_PAIRING } from "@supaterm/client-runtime/state/peerLinks";
import { waitForAtomValue } from "@supaterm/client-runtime/state/wait-for-atom-value";
import { AuthStandardClientScopes, type EnvironmentId } from "@supaterm/contracts";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { clientHostEnvironmentAtom } from "./clientHostEnvironment";
import { linkKnownMachine, peerLinkEnvironment } from "./peerLinks";
import { environmentPresentations } from "./presentation";
import { localEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentSession, sessionHasScope } from "./session";

export const localLinkSourceAtom = Atom.make((get) => {
  const id = get(localEnvironmentIdAtom);
  if (id === null || !get(clientHostEnvironmentAtom(id))) return null;
  const source = get(environmentPresentations.presentationAtom(id));
  if (
    source?.connection.phase !== "connected" ||
    !source.serverConfig?.environment.capabilities.peerLinkCreateOnly ||
    !supportsPeerLinks(source.serverConfig) ||
    !get(peerLinkEnvironment.link.permissionAtom(id))
  )
    return null;
  return { environmentId: id, label: source.entry.target.label };
});

export function prepareLinkOnConnect(sourceId: EnvironmentId | null) {
  if (sourceId === null) return null;
  const saved = appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries;
  return async (environmentId: EnvironmentId) => {
    if (saved.has(environmentId) || sourceId === environmentId) return;
    const target = Atom.make((get) => {
      const environment = get(environmentPresentations.presentationAtom(environmentId));
      const session = get(environmentSession.sessionStateAtom(environmentId));
      if (
        !environment?.serverConfig ||
        environment.connection.phase !== "connected" ||
        session._tag === "Initial" ||
        session.waiting
      )
        return undefined;
      if (session._tag === "Failure") return null;
      if (!AuthStandardClientScopes.every((scope) => sessionHasScope(session, scope)))
        return "limited";
      if (
        !supportsPeerLinks(environment.serverConfig) ||
        !environment.serverConfig.environment.capabilities.peerLinkPairingCodes
      )
        return null;
      return linkableMachine({ ...environment, environmentId });
    });
    const ready = await waitForAtomValue({
      registry: appAtomRegistry,
      atom: target,
      predicate: (value) => value !== undefined,
      timeoutMs: 15_000,
    });
    const machine = ready && appAtomRegistry.get(target);
    if (machine === "limited") return;
    if (
      !machine ||
      machine.urls.length === 0 ||
      appAtomRegistry.get(localLinkSourceAtom)?.environmentId !== sourceId
    )
      return "failed";
    const result = await linkKnownMachine({
      sourceId,
      machine,
      access: "full-access",
      route: DIRECT_LINK_PAIRING,
      createOnly: true,
    });
    if (result._tag !== "Linked") return "failed";
  };
}
