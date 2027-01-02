import { AuthAccessReadScope, type AuthSessionState } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  isMovedThreadId,
  linkOriginIsFenced,
  type OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import type { PeerLinkSummary, PeerLinkThreadInput } from "@supaterm/contracts/peerLink";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import { type ThreadHandoffOption, WS_METHODS } from "@supaterm/contracts/rpc";
import type { ServerConfig } from "@supaterm/contracts/server";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  lazyScopedThreadKeySet,
  parseScopedThreadKey,
  scopeThreadRef,
} from "../environment/scoped.ts";
import {
  followLinkedThread,
  keepLinkedThreadView,
  type LinkedThreadView,
} from "../linkedThread.ts";
import { request, subscribe } from "../rpc/client.ts";
import { type EnvironmentCatalogState, environmentTurnedOff } from "./connections.ts";
import { type EnvironmentThreadShell, threadRuntimeIsUnsettled } from "./models.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
  environmentConnectionAtom,
  followStreamInEnvironment,
} from "./runtime.ts";
import { createEnvironmentSessionAtoms, sessionDeniesScope } from "./session.ts";
import { isRelayAddress } from "@supaterm/shared/relay/protocol";
import { normalizeSearchText, rankByName } from "@supaterm/shared/searchRanking";
import { mSource, msg, plural, part } from "gt-i18n";
import type { M } from "gt-i18n";

/** The environment a client reads through, and the linked environment's thread it reads. */
export interface LinkedThreadViewTarget {
  readonly environmentId: EnvironmentId;
  readonly input: PeerLinkThreadInput;
}

const threadViewKey = ({ environmentId, input }: LinkedThreadViewTarget) =>
  JSON.stringify({
    environmentId,
    input: { environmentId: input.environmentId, threadId: input.threadId },
  });

// Each list probes every linked machine, so a batch of links or a wake from sleep rereads it once.
const LIST_CHANGES_SETTLE = "1 second";

export const canConfigureAutomaticMoves = (link: PeerLinkSummary) =>
  link.fleet !== true &&
  link.access === "full-access" &&
  link.status !== "expired" &&
  link.automaticThreadMoves !== undefined;

export function createPeerLinkEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const { initialConfigValueAtom } = createEnvironmentSessionAtoms(runtime);
  let pushes = 0;
  const changes = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:peer-links:changes",
    tag: WS_METHODS.peerLinksSubscribeChanges,
    idleTtlMs: 0,
    transform: Stream.map(() => (pushes += 1)),
  });
  const list = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:peer-links:list",
    tag: WS_METHODS.peerLinksList,
    // A linked machine that drops from this app, or comes back to it, likely did for its peers too.
    refreshTrigger: ({ environmentId }, query) => {
      // Held outside the atom, which goes with its last reader while the list stays cached.
      const connected = new Map<EnvironmentId, boolean>();
      let flips = 0;
      let lastPush = 0;
      return Atom.make((get) => {
        for (const link of Option.getOrUndefined(AsyncResult.value(get(query)))?.links ?? []) {
          const connection = AsyncResult.getOrElse(
            get(environmentConnectionAtom(runtime, link.environmentId)),
            () => null,
          );
          if (connection === null) continue;
          const up = connection[0].phase === "connected";
          if ((connected.get(link.environmentId) ?? up) !== up) flips += 1;
          connected.set(link.environmentId, up);
        }
        const config = get(initialConfigValueAtom(environmentId));
        if (config?.environment.capabilities.peerLinkChanges === true) {
          const pushed = get(changes({ environmentId, input: {} }));
          lastPush = AsyncResult.getOrElse(pushed, () => lastPush);
        }
        return `${flips}:${lastPush}`;
      }).pipe(Atom.debounce(LIST_CHANGES_SETTLE));
    },
    // Listing probes every linked environment, so a list stays fresh briefly.
    staleTimeMs: 10_000,
  });
  // Several environments' lists in one subscription, keyed by their ids joined with newlines.
  const lists = Atom.family((key: string) =>
    Atom.make((get) =>
      key === ""
        ? []
        : (key.split("\n") as EnvironmentId[]).map((environmentId) =>
            get(list({ environmentId, input: {} })),
          ),
    ).pipe(Atom.withLabel(`environment-data:peer-links:lists:${key}`)),
  );
  // Names only, for opening linked threads with thread read access; it probes nothing.
  const names = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:peer-links:names",
    tag: WS_METHODS.peerLinksNames,
    staleTimeMs: 10_000,
  });
  const refreshLinks = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) => {
    registry.refresh(list({ environmentId, input: {} }));
    registry.refresh(names({ environmentId, input: {} }));
  };
  /**
   * What a view of the thread last showed. It outlives the subscription for a while, so coming
   * back to the view shows the thread at once while the stream starts again.
   */
  const lastThreadView = Atom.family((key: string) =>
    Atom.make<LinkedThreadView | null>(null).pipe(
      Atom.setIdleTTL(5 * 60_000),
      Atom.withLabel(`environment-data:peer-links:last-thread-view:${key}`),
    ),
  );
  /**
   * A linked environment's thread, streamed while a view reads it. The subscription ends with its
   * last reader, which closes the stream at the linked environment too.
   */
  const threadView = Atom.family((key: string) => {
    const { environmentId, input } = JSON.parse(key) as LinkedThreadViewTarget;
    const kept = lastThreadView(key);
    const stream = runtime
      .atom(({ registry }) =>
        followStreamInEnvironment(
          environmentId,
          Stream.suspend(() =>
            followLinkedThread({
              items: ({ acceptTextDeltas, ifSnapshotMatches }) =>
                subscribe(WS_METHODS.peerLinksSubscribeThread, {
                  ...input,
                  ifSnapshotMatches,
                  acceptCompactTurnItems: true,
                  acceptDedupedBodies: true,
                  ...(acceptTextDeltas ? { acceptTextDeltas: true } : {}),
                  acceptCompactItemBodies: true,
                }),
              historyPage: (cursor) =>
                request(WS_METHODS.peerLinksThreadHistoryPage, { ...input, cursor }),
              previous: registry.get(kept),
            }),
          ),
        ),
      )
      .pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-data:peer-links:thread-stream:${key}`));
    return Atom.readable(
      (get) => {
        const live = get(stream);
        if (AsyncResult.isSuccess(live)) {
          get.set(kept, keepLinkedThreadView(get.once(kept), live.value));
        }
        return live;
      },
      (refresh) => refresh(stream),
    ).pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-data:peer-links:thread-view:${key}`));
  });
  return {
    refreshLinks,
    list,
    lists: (environmentIds: ReadonlyArray<EnvironmentId>) => lists(environmentIds.join("\n")),
    names,
    /**
     * Rereads `environmentId`'s link names when they lack one of `wanted`, however fresh they
     * are. Pushes reread the list, not the names, so a reader that meets a machine the names lack
     * asks once more; a read under way already answers it.
     */
    refreshNamesLacking: (
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
      wanted: ReadonlyArray<EnvironmentId>,
    ) => {
      const atom = names({ environmentId, input: {} });
      const result = registry.get(atom);
      if (!AsyncResult.isSuccess(result) || result.waiting) return;
      const known = new Set(result.value.links.map((link) => link.environmentId));
      if (wanted.every((id) => known.has(id))) return;
      registry.refresh(atom);
    },
    link: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:link",
      tag: WS_METHODS.peerLinksLink,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => refreshLinks(registry, environmentId)),
    }),
    linkInBatch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:link-in-batch",
      tag: WS_METHODS.peerLinksLink,
    }),
    setAutomaticMoves: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:set-automatic-moves",
      tag: WS_METHODS.peerLinksSetAutomaticMoves,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => refreshLinks(registry, environmentId)),
    }),
    unlink: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:unlink",
      tag: WS_METHODS.peerLinksUnlink,
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => refreshLinks(registry, environmentId)),
    }),
    threadView: (target: LinkedThreadViewTarget) => threadView(threadViewKey(target)),
    lastThreadView: (target: LinkedThreadViewTarget) => lastThreadView(threadViewKey(target)),
    /** One item of a linked environment's thread in full, for a row the reader opened. */
    threadItem: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:peer-links:thread-item",
      tag: WS_METHODS.peerLinksThreadItem,
      idleTtlMs: 0,
    }),
    /** Asks for a one-time pairing with a linked environment. Its answer is a credential: never cached. */
    pairClient: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:pair-client",
      tag: WS_METHODS.peerLinksPairClient,
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.environmentId]),
      },
    }),
    /** Asks for a pairing code from a linked environment, to link another one there. Never cached. */
    pairLink: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:pair-link",
      tag: WS_METHODS.peerLinksPairLink,
    }),
    // An agent's link card. One answer per card at a time.
    answerRequest: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:peer-links:answer-request",
      tag: WS_METHODS.peerLinksAnswerRequest,
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId, input }) =>
          JSON.stringify([environmentId, input.threadId, input.turnItemId]),
      },
      onSuccess: ({ environmentId }, registry) =>
        Effect.sync(() => refreshLinks(registry, environmentId)),
    }),
  };
}

export function createThreadHandoffEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const sameThread = {
    mode: "singleFlight" as const,
    key: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: { threadId: string };
    }) => JSON.stringify([target.environmentId, target.input.threadId]),
  };
  const adopt = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:thread-handoff:adopt",
    tag: WS_METHODS.threadHandoffAdopt,
    concurrency: sameThread,
  });
  return {
    adopt,
    options: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:thread-handoff:options",
      tag: WS_METHODS.threadHandoffOptions,
      staleTimeMs: 15_000,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:thread-handoff:start",
      tag: WS_METHODS.threadHandoffStart,
      concurrency: sameThread,
      onSuccess: (_target, registry, moved) =>
        moved.state === "departed"
          ? adopt
              .run(registry, {
                environmentId: moved.environmentId,
                input: { threadId: moved.threadId },
              })
              .pipe(Effect.ignore)
          : Effect.void,
    }),
    cancel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:thread-handoff:cancel",
      tag: WS_METHODS.threadHandoffCancel,
      concurrency: sameThread,
    }),
  };
}

type ThreadHandoff = NonNullable<OrchestrationV2ThreadShell["handoff"]>;

export const threadAwaitsAdoption = (thread: {
  readonly id: string;
  readonly linkOrigin?: OrchestrationV2ThreadShell["linkOrigin"] | null;
}): boolean =>
  isMovedThreadId(thread.id) && thread.linkOrigin != null && linkOriginIsFenced(thread.linkOrigin);

/**
 * Takes unsent drafts along when their thread moves to another machine. The thread continues
 * under a new key there and the copy left behind redirects to it, so a draft that stayed could
 * not be reached. A machine the user switched off is not followed, so its draft stays too.
 */
export function subscribeMovedThreadDrafts(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  /** Keys of drafts holding something the user wrote. */
  readonly draftKeysAtom: Atom.Atom<ReadonlyArray<string>>;
  readonly threadRefsAtom: Atom.Atom<ReadonlyArray<ScopedThreadRef>>;
  readonly threadShellAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<Pick<EnvironmentThreadShell, "handoff"> | null>;
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  /** Leaves both drafts alone when `to` already has one of its own. */
  readonly move: (from: ScopedThreadRef, to: ScopedThreadRef) => void;
}): () => void {
  const threadKeysAtom = Atom.map(input.threadRefsAtom, lazyScopedThreadKeySet);
  const movesAtom = Atom.make((get) => {
    const threadKeys = get(threadKeysAtom);
    const moves: Array<readonly [ScopedThreadRef, ScopedThreadRef]> = [];
    for (const key of get(input.draftKeysAtom)) {
      const ref = parseScopedThreadKey(key);
      if (!ref || !threadKeys.has(key)) continue;
      const handoff = get(input.threadShellAtom(ref))?.handoff;
      if (
        handoff?.state !== "departed" ||
        environmentTurnedOff(get(input.catalogValueAtom), handoff.environmentId)
      ) {
        continue;
      }
      moves.push([ref, scopeThreadRef(handoff.environmentId, handoff.threadId)]);
    }
    return moves;
  });
  return input.registry.subscribe(
    movesAtom,
    (moves) => {
      for (const [from, to] of moves) input.move(from, to);
    },
    { immediate: true },
  );
}

/** A thread can start a move unless one is waiting, under way or done. */
export const threadCanStartHandoff = (handoff: ThreadHandoff | null | undefined): boolean =>
  handoff == null || handoff.state === "failed";

export const threadCanChangeProject = (
  thread: Pick<EnvironmentThreadShell, "lineage" | "handoff">,
): boolean =>
  thread.lineage.sideChat !== true &&
  thread.lineage.relationshipToParent !== "subagent" &&
  threadCanStartHandoff(thread.handoff);

/** Whether the host's thread shells say when a move is blocked, so `threadCanMoveNow` can be trusted. */
export const hostReportsMoveBlockers = (
  config: Pick<ServerConfig, "environment"> | null | undefined,
): boolean => config?.environment.capabilities.threadHandoffBlocked === true;

/** Whether ThreadHandoff.start would accept a move the user starts now; mirror its refusals. */
export const threadCanMoveNow = (
  thread: Pick<
    EnvironmentThreadShell,
    "handoff" | "runtime" | "source" | "archivedAt" | "pendingBackgroundTasks"
  >,
): boolean =>
  thread.archivedAt === null &&
  (thread.source.linkOrigin === undefined || !linkOriginIsFenced(thread.source.linkOrigin)) &&
  threadCanStartHandoff(thread.handoff) &&
  !threadRuntimeIsUnsettled(thread.runtime) &&
  thread.source.handoffBlocked !== true &&
  !thread.pendingBackgroundTasks.some((task) => task.kind === "subagent");

export const canTakeHandoff = (option: ThreadHandoffOption): boolean =>
  option.reason === null || option.projectSelectionRequired === true;

/**
 * The machines that match a search, those that can take the thread first, and the one to move to:
 * the picked one, else the best match, else the only machine there is. Picking or naming in full a
 * machine that cannot take the thread chooses nothing, so it never goes to one the user did not mean.
 */
export function searchHandoffTargets(
  options: ReadonlyArray<ThreadHandoffOption>,
  query: string,
  picked: EnvironmentId | null,
) {
  const ranked = rankByName(options, query, (option) => option.label);
  const movable = ranked.filter(canTakeHandoff);
  const best = ranked[0];
  const namedUnavailable =
    best !== undefined &&
    !canTakeHandoff(best) &&
    normalizeSearchText(best.label) === normalizeSearchText(query);
  const fallback =
    !namedUnavailable && (query.trim() !== "" || movable.length === 1) ? movable[0] : undefined;
  return {
    matches: [...movable, ...ranked.filter((option) => !canTakeHandoff(option))],
    chosen: picked === null ? fallback : movable.find((option) => option.environmentId === picked),
  };
}

export const threadHandoffClosesComposer = (
  handoff: ThreadHandoff | null | undefined,
): handoff is Extract<ThreadHandoff, { state: "departing" | "departed" }> =>
  handoff?.state === "departing" || handoff?.state === "departed";

export function peerLinkListState(
  session: AsyncResult.AsyncResult<AuthSessionState, unknown>,
  result:
    | AsyncResult.AsyncResult<{ readonly links: ReadonlyArray<PeerLinkSummary> }, unknown>
    | undefined,
) {
  if (sessionDeniesScope(session, AuthAccessReadScope)) return { state: "unknown" } as const;
  const list = session._tag === "Failure" ? session : result;
  if (list?._tag === "Success") return { state: "loaded", links: list.value.links } as const;
  if (list?._tag === "Failure") return { state: "error", cause: list.cause } as const;
  return { state: "loading" } as const;
}

const EXPIRY_WARNING_DAYS = 5;

export type PeerLinkHealth =
  | { readonly kind: "reachable"; readonly expiresInDays: number | null }
  | { readonly kind: "unreachable"; readonly detail: string | null }
  | { readonly kind: "failing"; readonly detail: string }
  | { readonly kind: "expired" };

/**
 * Listing only checks that the peer answers, so a link whose last call failed
 * (the peer revoked it, say) is `failing` with the recorded reason; the next
 * successful call clears it.
 */
export function peerLinkHealth(link: PeerLinkSummary, now: DateTime.Utc): PeerLinkHealth {
  if (link.status === "expired" || DateTime.isLessThanOrEqualTo(link.expiresAt, now)) {
    return { kind: "expired" };
  }
  if (link.status === "unreachable") return { kind: "unreachable", detail: link.lastError };
  if (link.lastError !== null) return { kind: "failing", detail: link.lastError };
  const days = Math.ceil(Duration.toDays(DateTime.distance(now, link.expiresAt)));
  return { kind: "reachable", expiresInDays: days <= EXPIRY_WARNING_DAYS ? days : null };
}

/** The addresses worth showing for a link; relay addresses identify keys, not places. */
export const peerLinkAddresses = (link: PeerLinkSummary) =>
  link.urls.filter((url) => !isRelayAddress(url));

/** How a link's health reads in settings. */
export function peerLinkHealthText(health: PeerLinkHealth, resolve: M = mSource): string {
  switch (health.kind) {
    case "expired":
      return resolve(msg("Expired. Link it again."));
    case "unreachable":
      return health.detail ?? resolve(msg("Not answering right now."));
    case "failing":
      return health.detail;
    case "reachable":
      return health.expiresInDays === null
        ? resolve(msg({ context: "linked environment status" })`Reachable`)
        : resolve(
            msg`${plural({ days: health.expiresInDays }, { one: part`Expires in ${{ days: health.expiresInDays }} day. Link it again to renew.`, other: part`Expires in ${{ days: health.expiresInDays }} days. Link it again to renew.` })}`,
          );
  }
}

/** A connected environment that links to a machine at full access, so it can get a pairing code there. */
export interface LinkIntermediary {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

/** Where the pairing code for a new link comes from: the machine itself, or an intermediary. */
export type LinkPairingRoute =
  | { readonly _tag: "Direct" }
  | { readonly _tag: "Through"; readonly intermediary: LinkIntermediary };

export const DIRECT_LINK_PAIRING: LinkPairingRoute = { _tag: "Direct" };

/**
 * The hosts that can get a pairing code from `targetId`: those whose full-access link to it
 * answers. `hosts` are environments the client may ask for one.
 */
export function linkIntermediaries(input: {
  readonly targetId: EnvironmentId;
  readonly hosts: ReadonlyArray<
    LinkIntermediary & { readonly links: ReadonlyArray<PeerLinkSummary> }
  >;
  readonly now: DateTime.Utc;
}): ReadonlyArray<LinkIntermediary> {
  return input.hosts.flatMap(({ environmentId, label, links }) =>
    environmentId !== input.targetId &&
    links.some(
      (link) =>
        link.environmentId === input.targetId &&
        link.access === "full-access" &&
        peerLinkHealth(link, input.now).kind === "reachable",
    )
      ? [{ environmentId, label }]
      : [],
  );
}

export interface LinkThroughRoute {
  readonly viaEnvironmentId: EnvironmentId;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly urls: ReadonlyArray<string>;
  readonly irohRelayUrls?: IrohRelayUrls;
}

export function linkThroughRoutes(input: {
  readonly sourceEnvironmentId: EnvironmentId;
  readonly hosts: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly links: ReadonlyArray<PeerLinkSummary>;
  }>;
  readonly now: DateTime.Utc;
}): ReadonlyMap<EnvironmentId, LinkThroughRoute> {
  const routes = new Map<EnvironmentId, LinkThroughRoute>();
  for (const host of input.hosts) {
    if (host.environmentId === input.sourceEnvironmentId) continue;
    for (const link of host.links) {
      if (
        link.environmentId === input.sourceEnvironmentId ||
        link.access !== "full-access" ||
        routes.has(link.environmentId) ||
        peerLinkHealth(link, input.now).kind !== "reachable"
      ) {
        continue;
      }
      routes.set(link.environmentId, {
        viaEnvironmentId: host.environmentId,
        environmentId: link.environmentId,
        label: link.label,
        urls: link.urls,
        ...(link.irohRelayUrls === undefined ? {} : { irohRelayUrls: link.irohRelayUrls }),
      });
    }
  }
  return routes;
}
