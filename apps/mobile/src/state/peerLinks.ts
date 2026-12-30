import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  linkableMachines,
  linkedEnvironmentName,
  linkedEnvironmentNames,
  supportsLinkedThreadReads,
  supportsPeerLinks,
} from "@supaterm/client-runtime/link-request";
import { createPeerLinkEnvironmentAtoms } from "@supaterm/client-runtime/state/peerLinks";
import { AuthAccessReadScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useContext, useEffect, useEffectEvent, useMemo } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironments } from "./environments";
import {
  connectedEnvironmentIdsAtom,
  environmentActionLabelsAtom,
  environmentIdentitiesAtom,
  environmentPresentations,
} from "./presentation";
import { useEnvironmentQuery } from "./query";
import { environmentSession, sessionHasScope } from "./session";

export const peerLinkEnvironment = createPeerLinkEnvironmentAtoms(connectionAtomRuntime);

export const linkSourcesAtom = Atom.make((get) => {
  const environments = get(environmentPresentations.presentationsAtom);
  if (environments.size < 2) return [];
  const labels = get(environmentActionLabelsAtom);
  return [...environments].flatMap(([environmentId, host]) => {
    if (
      host.connection.phase !== "connected" ||
      !supportsPeerLinks(host.serverConfig) ||
      !sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthAccessReadScope,
      ) ||
      !get(peerLinkEnvironment.linkInBatch.permissionAtom(environmentId))
    )
      return [];
    return [{ environmentId, label: labels.get(environmentId) ?? host.entry.target.label }];
  });
}).pipe(Atom.withLabel("mobile-peer-links:sources"));

type PeerLinkSupport = "none" | "list" | "names";

const peerLinkSupportAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): PeerLinkSupport => {
    const config = get(environmentPresentations.presentationAtom(environmentId))?.serverConfig;
    if (!supportsPeerLinks(config)) return "none";
    return supportsLinkedThreadReads(config) ? "names" : "list";
  }).pipe(Atom.withLabel(`mobile-peer-links:support:${environmentId}`)),
);

const linkedThreadReadsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    supportsLinkedThreadReads(
      get(environmentPresentations.presentationAtom(environmentId))?.serverConfig,
    ),
  ).pipe(Atom.withLabel(`mobile-peer-links:linked-thread-reads:${environmentId}`)),
);

const NO_PEER_LINK_SUPPORT_ATOM = Atom.make<PeerLinkSupport>("none").pipe(
  Atom.withLabel("mobile-peer-links:support:none"),
);
const NO_LINKED_THREAD_READS_ATOM = Atom.make(false).pipe(
  Atom.withLabel("mobile-peer-links:linked-thread-reads:none"),
);
type EnvironmentIdentities = ReadonlyArray<{
  readonly environmentId: EnvironmentId;
  readonly label: string;
}>;
const EMPTY_IDENTITIES_ATOM = Atom.make<EnvironmentIdentities>([]).pipe(
  Atom.withLabel("mobile-peer-links:identities:empty"),
);
const EMPTY_CONNECTED_IDS_ATOM = Atom.make<ReadonlyArray<EnvironmentId>>([]).pipe(
  Atom.withLabel("mobile-peer-links:connected:empty"),
);
const EMPTY_LINKED_ENVIRONMENTS: ReadonlyMap<EnvironmentId, string> = new Map();

export function useOfferedLinks(environmentId: EnvironmentId | null) {
  const support = useAtomValue(
    environmentId === null ? NO_PEER_LINK_SUPPORT_ATOM : peerLinkSupportAtom(environmentId),
  );
  const names = useEnvironmentQuery(
    environmentId !== null && support === "names"
      ? peerLinkEnvironment.names({ environmentId, input: {} })
      : null,
  );
  // An older server only lists its links, which takes access to read them.
  const listed = useEnvironmentQuery(
    environmentId !== null && support === "list"
      ? peerLinkEnvironment.list({ environmentId, input: {} })
      : null,
  );
  return {
    linkRows: names.data?.links ?? listed.data?.links,
    namesSource: support === "names" ? environmentId : null,
  };
}

/**
 * The machines `environmentId` links to, by name, while it offers links, and none otherwise.
 * Its agents can read threads there, and so can a client allowed to read threads on it.
 * A `wanted` machine this app is not connected to and the names lack makes them reread.
 * Given `wanted`, only those machines carry this app's own names; the rest keep the link's.
 */
export function useLinkedEnvironments(
  environmentId: EnvironmentId | null,
  wanted: ReadonlyArray<EnvironmentId> = [],
): ReadonlyMap<EnvironmentId, string> {
  const { linkRows, namesSource } = useOfferedLinks(environmentId);
  const wantedOthers =
    namesSource === null ? [] : [...new Set(wanted)].filter((id) => id !== namesSource).sort();
  // Select only the disconnected subset of `wanted` as a primitive so unrelated host churn does not re-render callers.
  const missingKey = useAtomValue(
    wantedOthers.length > 0 ? connectedEnvironmentIdsAtom : EMPTY_CONNECTED_IDS_ATOM,
    (connectedIds) =>
      wantedOthers.length === 0
        ? ""
        : wantedOthers.filter((id) => !connectedIds.includes(id)).join("\0"),
  );
  const refreshKey =
    namesSource === null || missingKey === "" ? "" : `${namesSource}\0${missingKey}`;
  const registry = useContext(RegistryContext);
  const refreshLacking = useEffectEvent(() => {
    if (namesSource === null || wantedOthers.length === 0) return;
    const connectedIds = registry.get(connectedEnvironmentIdsAtom);
    const missing = wantedOthers.filter((id) => !connectedIds.includes(id));
    if (missing.length > 0) peerLinkEnvironment.refreshNamesLacking(registry, namesSource, missing);
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- links made outside this app are not pushed, so meeting an unknown machine asks the server again
  useEffect(() => {
    if (refreshKey !== "") refreshLacking();
  }, [refreshKey]);
  // Select only the named machines' local names, as a primitive, so other catalog changes do not re-render callers.
  const localNames = useAtomValue(
    linkRows && linkRows.length > 0 ? environmentIdentitiesAtom : EMPTY_IDENTITIES_ATOM,
    (identities) =>
      JSON.stringify(
        identities.filter(
          (identity) =>
            (wanted.length === 0 || wanted.includes(identity.environmentId)) &&
            linkRows?.some((link) => link.environmentId === identity.environmentId),
        ),
      ),
  );
  return useMemo(
    () =>
      linkRows && linkRows.length > 0
        ? linkedEnvironmentNames({
            links: linkRows,
            environments: JSON.parse(localNames) as EnvironmentIdentities,
          })
        : EMPTY_LINKED_ENVIRONMENTS,
    [linkRows, localNames],
  );
}

/**
 * Reads, when called, the name `environmentId` links `target` by, or `undefined`. Keeps the
 * names loaded without re-rendering on any machine's local name, for press handlers.
 */
export function useLinkedEnvironmentNameReader(environmentId: EnvironmentId | null) {
  const { linkRows } = useOfferedLinks(environmentId);
  const registry = useContext(RegistryContext);
  return (target: EnvironmentId): string | undefined =>
    linkRows === undefined
      ? undefined
      : linkedEnvironmentName({
          links: linkRows,
          environmentId: target,
          localLabel:
            registry
              .get(environmentIdentitiesAtom)
              .find((identity) => identity.environmentId === target)?.label ?? null,
        });
}

/** Whether this app can read threads on the machines `environmentId` links to, through it. */
export function useSupportsLinkedThreadReads(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(
    environmentId === null ? NO_LINKED_THREAD_READS_ATOM : linkedThreadReadsAtom(environmentId),
  );
}

/**
 * The user's other machines, for picking one to link `environmentId` to. Reads that
 * environment's links only while `enabled`, since listing them asks every linked machine
 * whether it answers.
 */
export function useLinkableMachines(environmentId: EnvironmentId, enabled: boolean) {
  const { environments } = useEnvironments();
  const links = useEnvironmentQuery(
    enabled ? peerLinkEnvironment.list({ environmentId, input: {} }) : null,
  );
  return linkableMachines({
    environments,
    threadEnvironmentId: environmentId,
    links: links.data?.links ?? [],
  });
}
