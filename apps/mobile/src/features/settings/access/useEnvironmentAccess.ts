import { useAtomValue } from "@effect/atom-react";
import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import {
  accessUnavailableMessage,
  connectedPairingEndpoints,
  environmentAccessLists,
  pairingShareOptions,
  type PairingShareOption,
  resolvePairingLinkRoutes,
  resolvePairingShareValue,
  savedRelayConnection,
} from "@supaterm/client-runtime/environment-access";
import { AuthAccessReadScope, AuthAccessWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetInvitation } from "@supaterm/contracts/fleet";
import type { RelayConnectionInfo } from "@supaterm/contracts/relay";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";

import { environmentCatalog } from "../../../connection/catalog";
import { authEnvironment } from "../../../state/auth";
import { useEnvironmentPresentation } from "../../../state/presentation";
import { useEnvironmentQuery } from "../../../state/query";
import {
  environmentSession,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../../state/session";

/** Who can reach an environment, and what this phone's session may do about it. */
export function useEnvironmentAccess(environmentId: EnvironmentId) {
  const messages = useMessages();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const session = AsyncResult.getOrElse(sessionResult, () => null);
  const connected =
    presentation?.entry.enabled === true && presentation.connection.phase === "connected";
  const canRead = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const canWrite = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const changes = useEnvironmentQuery(
    connected && canRead ? authEnvironment.accessChanges({ environmentId, input: null }) : null,
  );
  const payload = changes.data?.type === "snapshot" ? changes.data.payload : null;
  const lists = useMemo(
    () => (payload === null ? null : environmentAccessLists(payload)),
    [payload],
  );
  return {
    presentation,
    connected,
    session,
    canRead,
    canWrite,
    /** The server's own answer behind `lists`. */
    snapshot: payload,
    lists,
    error: changes.error,
    unavailable: accessUnavailableMessage(
      { connected, session, sessionFailed: sessionResult._tag === "Failure" },
      messages,
    ),
    pairingDenial: managedCapabilityDenial(
      presentation?.serverConfig?.managedPolicy,
      "remoteClients",
      messages,
    ),
  };
}

/**
 * One pairing URL per address another device could use, the Encrypted Relay first; empty when none
 * is known. `preparedRelay` is what the environment answered when it was asked to bring its relay up; without
 * an answer, the relay address this phone saved is shared. A `fleet` invitation made with words
 * brings its own relay link.
 */
export function usePairingShareOptions(
  environmentId: EnvironmentId,
  credential: string | null,
  preparedRelay: RelayConnectionInfo | null,
  fleet?: FleetInvitation,
): ReadonlyArray<PairingShareOption> {
  const gt = useGT();
  const messages = useMessages();
  const entry = useAtomValue(environmentCatalog.catalogValueAtom).entries.get(environmentId);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  if (credential === null || entry === undefined) return [];
  const directEndpoints = presentation?.serverConfig?.directEndpoints;
  const relay =
    preparedRelay ??
    (presentation?.serverConfig?.settings.publicRelayEnabled === true
      ? savedRelayConnection(entry)
      : null);
  const routes = resolvePairingLinkRoutes(
    connectedPairingEndpoints({ entry, directEndpoints, prepared }, messages),
    {
      environmentId,
      routes: (directEndpoints ?? []).map(({ httpBaseUrl }) => httpBaseUrl),
      ...(fleet === undefined ? {} : { fleet: { kind: fleet.kind, fleetId: fleet.fleetId } }),
    },
    relay ?? undefined,
    presentation?.serverConfig?.settings,
  );
  const offeredUrl = fleet?.relay?.pairingUrl;
  const relayShare =
    offeredUrl !== undefined
      ? ({ kind: "relay", value: offeredUrl, qrShareable: true } as const)
      : relay === null
        ? null
        : resolvePairingShareValue(credential, relay.relayEndpoint, routes.pairingHints);
  return [
    ...(relayShare?.kind === "relay"
      ? [
          {
            id: "relay",
            preferenceKey: "relay",
            // oxlint-disable-next-line supaterm/no-untranslated-copy -- product name
            label: "Encrypted Relay",
            url: relayShare.value,
            detail: gt`Reachable from anywhere`,
            qrShareable: relayShare.qrShareable,
          },
        ]
      : []),
    ...pairingShareOptions(
      { endpoints: routes.endpoints, credential, pairingHints: routes.pairingHints },
      messages,
    ),
  ];
}
