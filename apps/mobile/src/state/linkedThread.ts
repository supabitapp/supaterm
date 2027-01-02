import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  connectLinkedEnvironment,
  type LinkedThreadTarget,
  supportsLinkedClientPairing,
} from "@supaterm/client-runtime/linked-thread";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2Subagent } from "@supaterm/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";

import { connectPairingUrl, reachesEnvironment } from "../connection/onboarding";
import { linkedEnvironmentPrefillAtom } from "../features/connection/linkedEnvironmentPrefill";
import { buildPairingUrl } from "@supaterm/shared/remote";
import { useEnvironments } from "./environments";
import { turnOnFleetComputerCommand } from "./fleet";
import {
  peerLinkEnvironment,
  useLinkedEnvironments,
  useSupportsLinkedThreadReads,
} from "./peerLinks";
import { useEnvironmentQuery } from "./query";
import { useAtomCommand } from "./use-atom-command";
import { environmentPresentations } from "./presentation";

const NO_PRESENTATIONS_ATOM: typeof environmentPresentations.presentationsAtom = Atom.make(
  new Map(),
).pipe(Atom.withLabel("mobile-linked-thread-reach:empty-presentations"));

/**
 * What places a delegated task's thread: this app's own connections, and the links `environmentId`
 * holds. Links are listed only while a task runs somewhere this app is not connected to.
 * `isLinked` is null while `environmentId` is from before it could read its links' threads.
 */
export function useLinkedThreadReach(
  environmentId: EnvironmentId,
  subagents: ReadonlyArray<Pick<OrchestrationV2Subagent, "childThreadId" | "remoteChild">>,
) {
  // Only subscribe to environment presentations when a remote child exists so host churn elsewhere
  // does not re-render local subagent rows or sheets.
  const hasRemote = subagents.some(
    (subagent) => subagent.childThreadId === null && subagent.remoteChild !== undefined,
  );
  const presentationById = useAtomValue(
    hasRemote ? environmentPresentations.presentationsAtom : NO_PRESENTATIONS_ATOM,
  );
  const ownConnection = (id: EnvironmentId) => {
    const own = presentationById.get(id);
    return own && { connected: own.connection.phase === "connected" };
  };
  const reads = useSupportsLinkedThreadReads(environmentId);
  const remote = hasRemote
    ? subagents.flatMap((subagent) =>
        subagent.childThreadId === null &&
        subagent.remoteChild !== undefined &&
        ownConnection(subagent.remoteChild.environmentId)?.connected !== true
          ? [subagent.remoteChild.environmentId]
          : [],
      )
    : [];
  const links = useLinkedEnvironments(reads && remote.length > 0 ? environmentId : null, remote);
  return { ownConnection, isLinked: reads ? (id: EnvironmentId) => links.has(id) : null };
}

export type LinkedEnvironmentConnectState =
  | { readonly phase: "idle" | "connecting" }
  | { readonly phase: "unreachable"; readonly label: string };

/**
 * Connects this app to the environment `target` lives in. One step when the linking environment
 * can get a pairing for this app; otherwise the caller opens the add-environment screen, which
 * reads what was learned about the machine.
 */
export function useConnectLinkedEnvironment(target: LinkedThreadTarget) {
  const setPrefill = useAtomSet(linkedEnvironmentPrefillAtom);
  const { presentationById } = useEnvironments();
  const allowed = useAtomValue(
    peerLinkEnvironment.pairClient.permissionAtom(target.viaEnvironmentId),
  );
  // An older server has no way to ask; the user pairs by hand.
  const mayPair =
    allowed &&
    supportsLinkedClientPairing(presentationById.get(target.viaEnvironmentId)?.serverConfig);
  const quiet = { reportFailure: false, reportDefect: false } as const;
  const requestPairing = useAtomCommand(peerLinkEnvironment.pairClient, quiet);
  const reaches = useAtomCommand(reachesEnvironment, quiet);
  const pair = useAtomCommand(connectPairingUrl, quiet);
  const [state, setState] = useState<LinkedEnvironmentConnectState>({ phase: "idle" });
  const turnOn = useAtomCommand(turnOnFleetComputerCommand, quiet);
  const connect = async () => {
    setState({ phase: "connecting" });
    const turnedOn = await turnOn(target.environmentId);
    if (turnedOn._tag === "Success" && turnedOn.value) {
      setState({ phase: "idle" });
      return { type: "connected" } as const;
    }
    const outcome = await connectLinkedEnvironment({
      label: target.label,
      requestPairing: async () => {
        // Without it the linking environment refuses; the user can still pair by hand.
        if (!mayPair) return null;
        const result = await requestPairing({
          environmentId: target.viaEnvironmentId,
          input: { environmentId: target.environmentId },
        });
        return result._tag === "Success" ? result.value : null;
      },
      reaches: async (host, irohRelayUrls) => {
        const result = await reaches({
          host,
          environmentId: target.environmentId,
          ...(irohRelayUrls ? { irohRelayUrls } : {}),
        });
        return result._tag === "Success" && result.value;
      },
      pair: async ({ host, pairingCode, irohRelayUrls }) => {
        const result = await pair({
          pairingUrl: buildPairingUrl(host, pairingCode, irohRelayUrls ? { irohRelayUrls } : {}),
          expectedEnvironmentId: target.environmentId,
        });
        return result._tag === "Success";
      },
    });
    setState(
      outcome.type === "unreachable"
        ? { phase: "unreachable", label: outcome.label }
        : { phase: "idle" },
    );
    if (outcome.type === "manual") {
      setPrefill({
        environmentId: target.environmentId,
        label: outcome.label,
        host: outcome.host,
        ...(outcome.irohRelayUrls ? { irohRelayUrls: outcome.irohRelayUrls } : {}),
      });
    }
    return outcome;
  };
  return { state, connect };
}

/**
 * The thread of `target`, streamed through the environment that links to it. The stream runs only
 * while `active`; what it last showed stays, so coming back to the screen shows it at once.
 */
export function useLinkedThreadView(target: LinkedThreadTarget, active: boolean) {
  const viewTarget = {
    environmentId: target.viaEnvironmentId,
    input: { environmentId: target.environmentId, threadId: target.threadId },
  };
  const live = useEnvironmentQuery(active ? peerLinkEnvironment.threadView(viewTarget) : null);
  const view = useAtomValue(peerLinkEnvironment.lastThreadView(viewTarget));
  return {
    view,
    /** Why the stream is not running: it ended, or it waits to ask again. */
    error: live.failure ?? view?.error ?? null,
    /** Asks again now. */
    retry: live.refresh,
  };
}
