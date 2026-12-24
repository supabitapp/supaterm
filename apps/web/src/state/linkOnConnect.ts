import { linkableMachine, supportsPeerLinks } from "@supaterm/client-runtime/link-request";
import { DIRECT_LINK_PAIRING } from "@supaterm/client-runtime/state/peerLinks";
import { waitForAtomValue } from "@supaterm/client-runtime/state/wait-for-atom-value";
import { sessionHasFullAccess } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { clientHostEnvironmentAtom } from "./clientHostEnvironment";
import { linkKnownMachine, peerLinkEnvironment } from "./peerLinks";
import { environmentPresentations } from "./presentation";
import { localEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentSession } from "./session";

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
  return id;
}).pipe(Atom.withLabel("peer-links:local-source"));

export async function linkOnConnect(sourceId: EnvironmentId, environmentId: EnvironmentId) {
  const target = Atom.make((get) => {
    const environment = get(environmentPresentations.presentationAtom(environmentId));
    const session = get(environmentSession.sessionStateAtom(environmentId));
    if (
      !environment?.serverConfig ||
      environment.connection.phase !== "connected" ||
      session._tag === "Initial" ||
      session.waiting
    )
      return { _tag: "Pending" } as const;
    if (session._tag === "Failure") return { _tag: "Unavailable" } as const;
    if (
      !sessionHasFullAccess(session.value) ||
      !supportsPeerLinks(environment.serverConfig) ||
      !environment.serverConfig.environment.capabilities.peerLinkPairingCodes
    )
      return { _tag: "Skipped" } as const;
    return { _tag: "Ready", machine: linkableMachine({ ...environment, environmentId }) } as const;
  }).pipe(Atom.withLabel(`peer-links:on-connect:${environmentId}`));
  await waitForAtomValue({
    registry: appAtomRegistry,
    atom: target,
    predicate: (value) => value._tag !== "Pending",
    timeoutMs: 15_000,
  });
  const state = appAtomRegistry.get(target);
  if (state._tag === "Skipped") return "skipped";
  if (state._tag !== "Ready" || appAtomRegistry.get(localLinkSourceAtom) !== sourceId)
    return "failed";
  if (state.machine.urls.length === 0) return "skipped";
  const result = await linkKnownMachine({
    sourceId,
    machine: state.machine,
    access: "full-access",
    route: DIRECT_LINK_PAIRING,
    createOnly: true,
  });
  return result._tag === "Linked" ? "linked" : "failed";
}
