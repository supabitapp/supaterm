import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@supaterm/client-runtime/environment";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { connectionAddressLabel } from "@supaterm/client-runtime/connection";
import { threadLinkWebFallback } from "@supaterm/client-runtime/thread-web-links";
import { THREAD_LINK_WEB_ORIGIN_PARAM } from "@supaterm/shared/promptLinks";
import { Link, useLocation, useNavigate, useRouterState } from "@tanstack/react-router";
import { use, useEffect, useRef, useState } from "react";
import { BackgroundThreadContext } from "./chat/backgroundThread";
import { environmentTurnedOff } from "@supaterm/client-runtime/state/connections";
import { parseThreadKey, threadKey } from "@supaterm/client-runtime/state/entities";
import {
  threadErrorText,
  threadFamilyRead,
  threadRouteTagVisibility,
  ThreadSyncError,
  visibilityParentKey,
} from "@supaterm/client-runtime/state/threads";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "~/connection/catalog";
import ChatView from "./ChatView";
import { openMovedThread } from "../lib/sideThreadNavigation";
import { waitForDraftHeroTransition } from "./chat/draftHeroTransition";
import { ThreadTimelineLoading } from "./chat/ThreadTimelineLoading";
import { PoppedOutThreadState } from "./ThreadPopoutHost";
import { ChatPanePageHeader } from "./chatPanes/ChatPanePageHeader";
import { Button } from "./ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { isPaneInputOwner } from "../chatPanes/paneScope";
import { useChatPaneStore } from "../chatPanes/store";
import {
  resolveDraftPromotionNavigationTarget,
  useComposerDraftStore,
} from "../composerDraftStore";
import { isElectron } from "../env";
import { useDelayedStatus } from "../hooks/useDelayedStatus";
import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import { useThreadPopout } from "../threadPopoutStore";
import { useAnyEnvironmentHiding, useQuietThreadShell } from "../state/entities";
import { environmentUnreachableAtom } from "../state/presentation";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "../state/server";
import { environmentShell, useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells, threadFamilies } from "../state/threads";
import { usePendingThreadCreation, useThreadOutboxLoaded } from "../state/threadOutbox";
import { useThreadState } from "../state/entities";
import {
  buildThreadRouteParams,
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
  type ThreadRouteRenderState,
  type ThreadRouteTarget,
  isThreadRoutePathname,
} from "../threadRoutes";
import { T, useMessages } from "gt-react";
import { openExternalLink } from "../lib/openExternalLink";
import { useRawLocationSearch } from "./promptLinks/useRawLocationSearch";

const NO_THREAD = Atom.make(undefined);
const PARENT_WAIT_MS = 5_000;

/**
 * Keeps the family of an open thread the shell leaves out (an older Done thread) in the shell
 * rows until the route leaves it, so every reader of its shell row finds it. Returns whether the
 * shell rows include what the family read has brought so far.
 */
export function useOpenThreadFamily(threadRef: ScopedThreadRef | null, missing: boolean) {
  const key = threadRef === null ? null : scopedThreadKey(threadRef);
  // Sticks to the route thread, so the row the family brings in does not release it.
  const [mountedKey, setMountedKey] = useState<string | null>(null);
  const nextKey = missing || mountedKey === key ? key : null;
  if (nextKey !== mountedKey) setMountedKey(nextKey);
  const [mergedKey, setMergedKey] = useState<string | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- holds the open thread's family in the thread family registry until the route leaves it
  useEffect(() => {
    const ref = mountedKey === null ? null : parseScopedThreadKey(mountedKey);
    if (ref === null) return;
    const release = threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId);
    // oxlint-disable-next-line react/set-state-in-effect -- Records that the family reached the registry, which the effect just did.
    setMergedKey(mountedKey);
    return () => {
      release();
      setMergedKey(null);
    };
  }, [mountedKey]);
  return key !== null && mergedKey === key;
}

/**
 * The load error of an unloaded thread, or null. Each retry clears the error while it runs, so
 * the failure stays until a retry succeeds or the thread changes.
 */
function useThreadLoadFailure(
  threadRef: ScopedThreadRef | null,
  renderState: ThreadRouteRenderState,
  error: Option.Option<ThreadSyncError>,
): ThreadSyncError | null {
  const key = threadRef === null ? null : scopedThreadKey(threadRef);
  const [last, setLast] = useState<{ key: string; error: ThreadSyncError } | null>(null);
  const next =
    renderState === "failed" && key !== null && Option.isSome(error)
      ? last?.key === key && last.error.message === error.value.message
        ? last
        : { key, error: error.value }
      : renderState === "loading" && last?.key === key
        ? last
        : null;
  if (next !== last) setLast(next);
  return next?.error ?? null;
}

/**
 * Unkeyed, and rendered from the `_chat` layout rather than the leaf routes, so navigating between
 * server threads reuses one ChatView instance. Draft promotion runs in the draft store; this only
 * follows the redirect it leaves behind. Only the focused pane follows the URL; a background pane
 * changes its own thread, so a draft promoting behind the user never moves the URL.
 */
export function ThreadRouteView({
  target,
  paneId,
}: {
  target: Exclude<ThreadRouteTarget, { kind: "linked" }>;
  paneId: string;
}) {
  const navigate = useNavigate();
  // Under Settings or Usage the thread stays mounted but must not move the route.
  const background = use(BackgroundThreadContext);
  // Matches still name the thread being left while a navigation away from it loads.
  const navigating = useRouterState({ select: (state) => state.isLoading });
  const draftId = target.kind === "draft" ? target.draftId : null;
  const draftSession = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const draftRedirect = useComposerDraftStore((store) =>
    draftId === null ? null : store.getPromotedDraftRedirect(draftId),
  );
  const draftThreadRef = draftSession
    ? (draftSession.promotedTo ?? scopeThreadRef(draftSession.environmentId, draftSession.threadId))
    : null;
  const serverThreadRef = target.kind === "server" ? target.threadRef : null;
  const serverThreadShell = useQuietThreadShell(serverThreadRef);
  const pendingCreation = usePendingThreadCreation(serverThreadRef ?? draftThreadRef);
  const outboxLoaded = useThreadOutboxLoaded();
  // A send queued while the host is offline opens its thread before the host creates it; the
  // draft stays until the store promotes it.
  const pendingRedirect =
    draftSession && pendingCreation && !pendingCreation.payload.background
      ? resolveDraftPromotionNavigationTarget({
          serverThreadRef: null,
          serverThread: null,
          pendingThreadRef: scopeThreadRef(
            pendingCreation.payload.environmentId,
            pendingCreation.payload.input.threadId,
          ),
        })
      : null;
  const redirectTarget: ScopedThreadRef | null =
    target.kind !== "draft" ? null : draftSession ? pendingRedirect : draftRedirect;
  // One view per thread: its own window has the chat, so this one offers the way back.
  const poppedOut = useThreadPopout(serverThreadRef) !== undefined;

  const shellStatus = useEnvironmentShellStatus(serverThreadRef?.environmentId ?? null);
  const environmentUnreachable = useAtomValue(
    environmentUnreachableAtom(serverThreadRef?.environmentId ?? null),
  );
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(shellStatus);
  const draftThread = useComposerDraftStore((store) =>
    serverThreadRef ? store.getDraftThreadByRef(serverThreadRef) : null,
  );
  // Reached from the sidebar before finalize, the thread still has its draft.
  const serverThreadDraftId = useComposerDraftStore((store) =>
    serverThreadRef ? store.getDraftIdByRef(serverThreadRef) : null,
  );
  // The ChatView that carried a draft keeps its key through the redirect to its thread, and only
  // until the route leaves that thread, so later visits reuse the shared unkeyed ChatView.
  const [handoffKey, setHandoffKey] = useState<{ threadKey: string; key: string } | null>(null);
  const nextHandoffKey =
    draftId !== null && draftSession === null && draftRedirect
      ? handoffKey?.key === draftId
        ? handoffKey
        : { threadKey: scopedThreadKey(draftRedirect), key: draftId }
      : serverThreadRef && handoffKey?.threadKey === scopedThreadKey(serverThreadRef)
        ? handoffKey
        : serverThreadRef && serverThreadDraftId
          ? { threadKey: scopedThreadKey(serverThreadRef), key: serverThreadDraftId }
          : null;
  if (nextHandoffKey !== handoffKey) {
    setHandoffKey(nextHandoffKey);
  }
  // Until the shell lists the thread, its own load (HTTP, then the socket)
  // decides whether it exists. Read only then: once listed, ChatView keeps
  // this stream open and its updates need not re-render the route.
  const unlistedThreadRef =
    target.kind === "server" && serverThreadShell === null && draftThread === null
      ? target.threadRef
      : null;
  const unlistedThreadDetail = useThreadState(unlistedThreadRef);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const unlistedThread = Option.getOrNull(Option.map(unlistedThreadDetail.data, (p) => p.thread));
  const unlistedParentKey =
    unlistedThreadRef === null || unlistedThread === null
      ? null
      : visibilityParentKey(unlistedThreadRef.environmentId, unlistedThread);
  const unlistedParentShell = useQuietThreadShell(
    unlistedParentKey === null ? null : parseThreadKey(unlistedParentKey),
  );
  const hidingAnywhere = useAnyEnvironmentHiding();
  const draftRedirectShell = useQuietThreadShell(draftRedirect ?? null);
  const hiddenByTagFilter = serverThreadRef !== null && hiddenKeys.has(threadKey(serverThreadRef));
  // A saved shell can list a subagent without its older Done parent, which hides the subagent
  // until its family brings the parent in.
  const listedParentKey =
    hiddenByTagFilter && serverThreadShell !== null
      ? visibilityParentKey(serverThreadRef.environmentId, {
          lineage: serverThreadShell.lineage,
          delegatedFrom: serverThreadShell.delegatedFrom ?? undefined,
        })
      : null;
  const listedParentShell = useQuietThreadShell(
    listedParentKey === null ? null : parseThreadKey(listedParentKey),
  );
  const listedParentMissing = listedParentKey !== null && listedParentShell === null;
  const familyMerged = useOpenThreadFamily(
    serverThreadRef,
    bootstrapComplete && (unlistedThreadRef !== null || listedParentMissing),
  );
  // A new visit cannot rely on cached detail to decide whether a root is visible.
  const needsVisibilityCheck =
    hidingAnywhere &&
    unlistedThreadRef !== null &&
    !(
      unlistedParentKey !== null &&
      unlistedParentShell !== null &&
      !hiddenKeys.has(unlistedParentKey)
    );
  const checkingVisibility = useAtomValue(
    serverThreadRef !== null && (needsVisibilityCheck || listedParentMissing)
      ? threadFamilies.familyAtom(serverThreadRef.environmentId, serverThreadRef.threadId)
      : NO_THREAD,
    (family) => family !== undefined && threadFamilyRead(family) === "pending",
  );
  // An answer read before the shell is live, or kept from an earlier visit, is not in the rows yet.
  const awaitingParent = listedParentMissing && (!familyMerged || checkingVisibility);
  const removedAt = useAtomValue(
    unlistedThreadRef === null
      ? NO_THREAD
      : environmentShell.stateValueAtom(unlistedThreadRef.environmentId),
    (shell) => shell?.removedAt.get(unlistedThreadRef!.threadId),
  );
  // Only a continuously open route can keep its cached detail through a partial shell.
  const key = serverThreadRef === null ? null : scopedThreadKey(serverThreadRef);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const previouslyOpen = key !== null && openKey === key;
  const hiddenTags = useAtomValue(
    needsVisibilityCheck
      ? serverEnvironment.hiddenThreadTagsAtom(unlistedThreadRef.environmentId)
      : NO_THREAD,
  );
  // An already visible thread can stay mounted while its family loads, unless its parent is hidden
  // or, for a root, its detail learned a hidden tag first.
  const staysOpen =
    previouslyOpen &&
    checkingVisibility &&
    (unlistedParentKey === null
      ? !hiddenTags?.some((tag) => unlistedThread?.tags?.includes(tag))
      : !hiddenKeys.has(unlistedParentKey));
  const tagVisibility = threadRouteTagVisibility({
    ref: serverThreadRef,
    hiddenKeys,
    hidingAnywhere,
    membership:
      unlistedThreadRef === null || staysOpen
        ? "listed"
        : // A fresh shell can omit a visible Done root until its family arrives.
          bootstrapComplete && unlistedThread !== null && familyMerged && !checkingVisibility
          ? "unlisted"
          : "pending",
    loadedParentKey: unlistedParentShell === null ? null : unlistedParentKey,
  });
  const visibility =
    hiddenByTagFilter && awaitingParent ? (previouslyOpen ? "visible" : "pending") : tagVisibility;
  // An offline or silent server may never answer. The chat still opens if a late answer allows it.
  const parentWaitExpired =
    useDelayedStatus(
      key ?? "",
      visibility === "pending" && (awaitingParent || unlistedThread !== null) ? true : null,
      PARENT_WAIT_MS,
    ) !== null;
  const renderState = resolveThreadRouteRenderState({
    previouslyOpen,
    removedAt,
    bootstrapComplete,
    serverThreadExists: serverThreadShell !== null,
    serverThreadDeleted: serverThreadShell?.deletedAt != null,
    unlistedThreadDetail,
    draftThreadExists: draftThread !== null,
    pendingThreadExists: pendingCreation !== null,
    outboxLoaded,
    environmentUnreachable,
  });
  const nextOpenKey =
    renderState === "ready" && visibility === "visible" && (bootstrapComplete || openKey === key)
      ? key
      : null;
  if (nextOpenKey !== openKey) setOpenKey(nextOpenKey);
  const loadFailure = useThreadLoadFailure(
    unlistedThreadRef,
    renderState,
    unlistedThreadDetail.error,
  );
  const hiddenDraft = draftThreadRef !== null && hiddenKeys.has(threadKey(draftThreadRef));
  const hiddenRedirect = draftRedirect != null && hiddenKeys.has(threadKey(draftRedirect));
  const hidden = hiddenDraft || hiddenRedirect || visibility === "hidden";
  const handoff = serverThreadShell?.handoff ?? unlistedThread?.handoff;
  const showServerThread =
    renderState === "ready" || (renderState === "loading" && serverThreadShell !== null);
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const moved =
    showServerThread &&
    handoff?.state === "departed" &&
    !environmentTurnedOff(catalog, handoff.environmentId)
      ? handoff
      : null;
  const followInThisPane = useChatPaneStore(
    (state) => moved !== null && (state.layout === null || state.layout.focusedPaneId === paneId),
  );
  const followedMove = useRef<string | null>(null);
  const draftGone = target.kind === "draft" && draftSession === null && draftRedirect === null;

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- moves the URL or this pane's own target, outside React
  useEffect(() => {
    if (hidden) {
      if (!useChatPaneStore.getState().close(paneId, { remember: false }) && !background)
        void navigate({ to: "/", replace: true });
      return;
    }
    if (!moved) followedMove.current = null;
    if (background) return;
    if (draftGone) {
      if (useChatPaneStore.getState().forgetThread(target)) return;
      void navigate({ to: "/", replace: true });
      return;
    }
    if (
      moved &&
      serverThreadRef &&
      visibility === "visible" &&
      followInThisPane &&
      followedMove.current !== moved.handoffId
    ) {
      followedMove.current = moved.handoffId;
      openMovedThread(serverThreadRef, moved, navigate, true);
      return;
    }
    if (!redirectTarget) return;
    let cancelled = false;
    void waitForDraftHeroTransition().then(() => {
      if (cancelled) return;
      if (!isPaneInputOwner(paneId)) {
        useChatPaneStore.getState().retarget(paneId, { kind: "server", threadRef: redirectTarget });
        return;
      }
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(redirectTarget),
        replace: true,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [
    background,
    draftGone,
    target,
    navigate,
    paneId,
    redirectTarget,
    hidden,
    moved,
    followInThisPane,
    serverThreadRef,
    visibility,
  ]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears pending file drops and navigates the router home once a server thread is confirmed missing
  useEffect(() => {
    if (target.kind !== "server" || !bootstrapComplete) {
      return;
    }
    if (renderState === "missing") {
      const { clearPendingFileDropsForThread } = useSidebarPendingFileDropStore.getState();
      clearPendingFileDropsForThread(target.threadRef);
      if (useChatPaneStore.getState().forgetThread(target)) return;
      // A navigation under way, such as archive opening the project's draft, is not replaced.
      if (!background && !navigating) {
        void navigate({ to: "/", replace: true });
      }
    }
  }, [background, bootstrapComplete, navigate, navigating, renderState, target]);

  if (hidden) return null;
  if (visibility === "pending" && environmentUnreachable) {
    return (
      <>
        <ChatPanePageHeader splitOnly />
        <UnreachableEnvironmentState threadRef={serverThreadRef} />
      </>
    );
  }
  if (parentWaitExpired) {
    return (
      <>
        <ChatPanePageHeader splitOnly />
        <ThreadLoadFailedState error={new ThreadSyncError()} />
      </>
    );
  }
  if (visibility === "pending" || (draftRedirect && hidingAnywhere && draftRedirectShell === null))
    return <ChatPanePageHeader splitOnly />;
  if (target.kind === "draft") {
    if (draftSession) {
      return (
        <ChatView
          key={target.draftId}
          draftId={target.draftId}
          environmentId={draftSession.environmentId}
          threadId={draftSession.threadId}
          routeKind="draft"
          forceExpandedMobileComposer
        />
      );
    }
    if (draftRedirect) {
      // Same slot and key as the server route renders, so the swap keeps this instance.
      return (
        <ChatView
          key={target.draftId}
          environmentId={draftRedirect.environmentId}
          threadId={draftRedirect.threadId}
          routeKind="server"
        />
      );
    }
    return null;
  }
  if (poppedOut) {
    return (
      <>
        <ChatPanePageHeader splitOnly={!isElectron} />
        <PoppedOutThreadState threadRef={target.threadRef} />
      </>
    );
  }
  if (showServerThread) {
    return (
      <ChatView
        key={nextHandoffKey?.key}
        environmentId={target.threadRef.environmentId}
        threadId={target.threadRef.threadId}
        routeKind="server"
      />
    );
  }
  return (
    <>
      <ChatPanePageHeader splitOnly />
      <ThreadLoadState
        threadRef={target.threadRef}
        renderState={renderState}
        loadFailure={loadFailure}
      />
    </>
  );
}

function ThreadLoadState({
  threadRef,
  renderState,
  loadFailure,
}: {
  threadRef: ScopedThreadRef;
  renderState: ThreadRouteRenderState;
  loadFailure: ThreadSyncError | null;
}) {
  if (renderState === "unreachable") return <UnreachableEnvironmentState threadRef={threadRef} />;
  if (loadFailure !== null) return <ThreadLoadFailedState error={loadFailure} />;
  return renderState === "loading" ? <ThreadTimelineLoading /> : null;
}

function ThreadLoadFailedState({ error }: { error: ThreadSyncError }) {
  const messages = useMessages();
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>
          <T>Could not load this thread</T>
        </EmptyTitle>
        <EmptyDescription>{threadErrorText(error, messages)}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** A link's web address only ever opens in the browser: anyone may have written it. */
function UnreachableEnvironmentState({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const search = useRawLocationSearch();
  const routeShowsThread = useLocation({
    select: (location) => threadRef !== null && isThreadRoutePathname(location.pathname, threadRef),
  });
  const webFallback =
    threadRef !== null && routeShowsThread
      ? threadLinkWebFallback({
          webOrigin: new URLSearchParams(search).get(THREAD_LINK_WEB_ORIGIN_PARAM),
          environmentId: threadRef.environmentId,
          threadId: threadRef.threadId,
          ownOrigin: window.location.origin,
        })
      : null;
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>
          <T>Thread unavailable</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>This thread is on an environment this app is not connected to.</T>
        </EmptyDescription>
        {webFallback ? (
          <EmptyDescription dir="ltr">
            {connectionAddressLabel(webFallback.origin)}
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          {webFallback ? (
            <Button size="sm" onClick={() => openExternalLink(webFallback.url)}>
              <T>Open in browser</T>
            </Button>
          ) : null}
          <Button
            render={<Link to="/settings/connections" />}
            size="sm"
            variant={webFallback ? "outline" : "default"}
          >
            <T>Open Environments</T>
          </Button>
        </div>
      </EmptyContent>
    </Empty>
  );
}
