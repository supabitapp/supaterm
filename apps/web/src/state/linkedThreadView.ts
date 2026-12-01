import { buildPairingUrl } from "@supaterm/shared/remote";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  connectLinkedEnvironment,
  type LinkedThreadOpen,
  resolveLinkedThreadOpen,
  supportsLinkedClientPairing,
} from "@supaterm/client-runtime/linked-thread";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@supaterm/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";

import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { connectPairing, reachesEnvironment } from "../connection/onboarding";
import type { LinkedThreadSurface } from "../linkedThreadSurface";
import { buildThreadRouteParams } from "../threadRoutes";
import { useEnvironment } from "./environments";
import {
  peerLinkEnvironment,
  useLinkedThreadLabel,
  useSupportsLinkedThreadReads,
} from "./peerLinks";
import { useEnvironmentQuery } from "./query";
import type { TurnItemDetailSource } from "./queries";
import { useAtomCommand } from "./use-atom-command";

/**
 * How a click opens a thread that `panelRef` says is on a linked environment: in place when this
 * client is connected there, else as a read-only tab in that thread's right panel. Null when the
 * environment predates linked reads and this client has no other way there.
 */
export function useLinkedThreadOpener(
  panelRef: ScopedThreadRef,
  thread:
    | {
        readonly environmentId: EnvironmentId;
        readonly threadId: ThreadId;
        readonly label: string;
      }
    | undefined,
  title: string | null,
): { readonly mode: Exclude<LinkedThreadOpen, "unavailable">; readonly open: () => void } | null {
  const navigate = useNavigate();
  const viaEnvironmentId = panelRef.environmentId;
  const own = useEnvironment(thread?.environmentId ?? null);
  const connected = own?.connection.phase === "connected";
  const reads = useSupportsLinkedThreadReads(viaEnvironmentId);
  const linkedLabel = useLinkedThreadLabel(
    thread === undefined || connected ? null : viaEnvironmentId,
    thread?.environmentId ?? null,
  );
  if (thread === undefined || (own === null && !reads)) return null;
  const resolved = resolveLinkedThreadOpen({
    environmentId: thread.environmentId,
    viaEnvironmentId,
    own: own === null ? undefined : { connected },
    linked: linkedLabel !== undefined,
  });
  const mode = resolved === "direct" ? "direct" : "linked";
  return {
    mode,
    open: () => {
      if (mode === "linked") {
        useRightPanelStore.getState().openLinkedThread(panelRef, {
          viaEnvironmentId,
          environmentId: thread.environmentId,
          threadId: thread.threadId,
          label: own?.label ?? thread.label,
          title,
        });
        return;
      }
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.threadId)),
      });
    },
  };
}

type TabKey = readonly [
  panelEnvironmentId: EnvironmentId,
  panelThreadId: ThreadId,
  surfaceId: string,
  viaEnvironmentId: EnvironmentId,
  environmentId: EnvironmentId,
  threadId: ThreadId,
];

const targetOf = (
  surface: Pick<LinkedThreadSurface, "viaEnvironmentId" | "environmentId" | "threadId">,
) => ({
  environmentId: surface.viaEnvironmentId,
  input: { environmentId: surface.environmentId, threadId: surface.threadId },
});

/** One tab's subscription, which also keeps the tab's title to the thread's own. */
const tabViewAtom = Atom.family((key: string) => {
  const [panelEnvironmentId, panelThreadId, surfaceId, viaEnvironmentId, environmentId, threadId] =
    JSON.parse(key) as TabKey;
  const panelRef = scopeThreadRef(panelEnvironmentId, panelThreadId);
  const view = peerLinkEnvironment.threadView(
    targetOf({ viaEnvironmentId, environmentId, threadId }),
  );
  return Atom.readable(
    (get) => {
      const live = get(view);
      const title = AsyncResult.getOrElse(live, () => null)?.thread.projection?.thread.title;
      if (title) useRightPanelStore.getState().setLinkedThreadTitle(panelRef, surfaceId, title);
      return live;
    },
    (refresh) => refresh(view),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel(`linked-thread-tab-view:${key}`));
});

/**
 * The thread of `surface`, streamed through the environment that links to it for the tab in
 * `panelRef`'s panel. The stream runs only while `visible`; what it last showed stays.
 */
export function useLinkedThreadView(
  panelRef: ScopedThreadRef,
  surface: Pick<LinkedThreadSurface, "id" | "viaEnvironmentId" | "environmentId" | "threadId">,
  visible: boolean,
) {
  const key: TabKey = [
    panelRef.environmentId,
    panelRef.threadId,
    surface.id,
    surface.viaEnvironmentId,
    surface.environmentId,
    surface.threadId,
  ];
  const live = useEnvironmentQuery(visible ? tabViewAtom(JSON.stringify(key)) : null);
  const view = useAtomValue(peerLinkEnvironment.lastThreadView(targetOf(surface)));
  return {
    view,
    /** Why the stream is not running: it ended, or it waits to ask again. */
    error: live.failure ?? view?.error ?? null,
    /** Asks again now. */
    retry: live.refresh,
  };
}

/** A linked environment the add-environment dialog opens for, with what is known about it filled in. */
export interface AddEnvironmentPrefill {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly host: string | null;
  readonly relayUrl?: string;
}

export const addEnvironmentPrefillAtom = Atom.make<AddEnvironmentPrefill | null>(null).pipe(
  Atom.withLabel("add-environment-prefill"),
);

export type LinkedEnvironmentConnectState =
  | { readonly phase: "idle" | "connecting" }
  | { readonly phase: "unreachable"; readonly label: string }
  /** The user pairs with a code of their own; `prefill` reopens the dialog for it. */
  | { readonly phase: "manual"; readonly prefill: AddEnvironmentPrefill };

// Kept like the tab's reads, so the tab still says what happened after a visit to Settings.
const linkedEnvironmentConnectAtom = Atom.family((key: string) =>
  Atom.make<LinkedEnvironmentConnectState>({ phase: "idle" }).pipe(
    Atom.setIdleTTL(5 * 60_000),
    Atom.withLabel(`linked-environment-connect:${key}`),
  ),
);

/**
 * Connects this client to the environment `surface`'s thread lives in. One step when the linking
 * environment can get a pairing for this client: the thread then opens there and the tab closes.
 * Otherwise the add-environment dialog opens for that machine.
 */
export function useConnectLinkedEnvironment(
  panelRef: ScopedThreadRef,
  surface: LinkedThreadSurface,
) {
  const navigate = useNavigate();
  const setPrefill = useAtomSet(addEnvironmentPrefillAtom);
  const allowed = useAtomValue(
    peerLinkEnvironment.pairClient.permissionAtom(surface.viaEnvironmentId),
  );
  const via = useEnvironment(surface.viaEnvironmentId);
  // An older server has no way to ask; the user pairs by hand.
  const mayPair = allowed && supportsLinkedClientPairing(via?.serverConfig);
  const quiet = { reportFailure: false, reportDefect: false } as const;
  const requestPairing = useAtomCommand(peerLinkEnvironment.pairClient, quiet);
  const reaches = useAtomCommand(reachesEnvironment, quiet);
  const pair = useAtomCommand(connectPairing, quiet);
  const [state, setState] = useAtom(
    linkedEnvironmentConnectAtom(`${scopedThreadKey(panelRef)}:${surface.id}`),
  );
  const addWithCode = (prefill: AddEnvironmentPrefill) => {
    setPrefill(prefill);
    void navigate({ to: "/settings/connections" });
  };
  const connect = async () => {
    setState({ phase: "connecting" });
    let tabClosed = false;
    // A tab can close and reopen with the same ID while pairing is in flight.
    const stopWatchingTab = useRightPanelStore.subscribe((state) => {
      const { surfaces } = selectThreadRightPanelState(state.byThreadKey, panelRef);
      if (!surfaces.some((tab) => tab.id === surface.id)) tabClosed = true;
    });
    const outcome = await connectLinkedEnvironment({
      label: surface.label,
      requestPairing: async () => {
        // Without it the linking environment refuses; the user can still pair by hand.
        if (!mayPair) return null;
        const result = await requestPairing({
          environmentId: surface.viaEnvironmentId,
          input: { environmentId: surface.environmentId },
        });
        return result._tag === "Success" ? result.value : null;
      },
      reaches: async (host, relayUrl) => {
        const result = await reaches({
          host,
          environmentId: surface.environmentId,
          ...(relayUrl ? { relayUrl } : {}),
        });
        return result._tag === "Success" && result.value;
      },
      pair: async ({ host, pairingCode, relayUrl }) => {
        const result = await pair({
          pairingUrl: buildPairingUrl(host, pairingCode, relayUrl ? { relayUrl } : {}),
          expectedEnvironmentId: surface.environmentId,
        });
        return result._tag === "Success";
      },
    }).finally(stopWatchingTab);
    if (outcome.type === "unreachable") {
      setState({ phase: "unreachable", label: outcome.label });
      return outcome;
    }
    if (outcome.type === "connected") {
      setState({ phase: "idle" });
      if (tabClosed) return outcome;
      // The thread opens where every thread on a connected environment does, so its tab is done.
      useRightPanelStore.getState().closeSurface(panelRef, surface.id);
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(surface.environmentId, surface.threadId)),
      });
      return outcome;
    }
    const prefill = {
      environmentId: surface.environmentId,
      label: outcome.label,
      host: outcome.host,
      ...(outcome.relayUrl ? { relayUrl: outcome.relayUrl } : {}),
    };
    setState({ phase: "manual", prefill });
    addWithCode(prefill);
    return outcome;
  };
  return { state, connect, addWithCode };
}

/** Where a linked thread's expanded rows read an item in full: through the linking environment. */
export const linkedThreadItemSource =
  (target: Pick<LinkedThreadSurface, "viaEnvironmentId" | "environmentId">): TurnItemDetailSource =>
  (input) =>
    peerLinkEnvironment.threadItem({
      environmentId: target.viaEnvironmentId,
      input: { environmentId: target.environmentId, ...input },
    });
