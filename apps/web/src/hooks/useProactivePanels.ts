import type { RunId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ThreadLinkedPullRequest } from "@supaterm/contracts/threadPullRequest";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { useEffect, useRef } from "react";
import { useDiffPanelStore } from "../diffPanelStore";
import {
  selectActiveRightPanelSurface,
  pullRequestSurface,
  useRightPanelStore,
} from "../rightPanelStore";
import type { TurnDiffSummary } from "../types";
import {
  observeProactivePanelUserChoice,
  resolveProactiveSubagentsOfferRevision,
  resolveProactiveTurnDiffAction,
  resolveProactiveTurnDiffRevision,
  shouldOpenProactivePullRequest,
  shouldOpenProactiveSubagents,
  shouldOpenProactiveTurnDiff,
  shouldRetargetThreadPullRequestPanel,
} from "../components/ChatView.logic";

// Settings and drafts unmount ChatView; remember links until the page reloads.
const observedThreadPullRequests = new Map<string, ThreadLinkedPullRequest | null>();
// Diffs waiting for their checkpoint, by thread; see resolveProactiveTurnDiffRevision.
const deferredTurnDiffRevisions = new Map<string, { turnId: RunId; revision: number }>();

/**
 * Opens the right panel on its own when there is something new to look at:
 * subagents, a change request linked to the thread, or the diff of a turn that
 * just completed. A panel the user opened or closed since wins; see
 * observeProactivePanelUserChoice.
 */
export function useProactivePanels(input: {
  // Null for drafts and while the thread is unavailable.
  readonly threadRef: ScopedThreadRef | null;
  readonly enabled: boolean;
  readonly settingsHydrated: boolean;
  readonly threadDetailLoading: boolean;
  readonly runningTurnId: RunId | null;
  readonly latestRun: { readonly runId: RunId; readonly status: string } | null;
  readonly latestRunSettled: boolean;
  readonly turnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
  readonly isGitRepo: boolean | undefined;
  readonly linkedPullRequest: ThreadLinkedPullRequest | null;
  readonly hasLinkedPullRequestDetail: boolean;
  readonly pullRequestsKey: string | null;
  readonly pullRequestsCapabilityKnown: boolean;
  readonly supportsPullRequests: boolean;
  readonly pullRequestsSurfaceAvailable: boolean;
  readonly visiblePullRequestCount: number;
  readonly subagentsKey: string | null;
  readonly activeSubagentsKey: string | null;
  readonly hasActiveSubagents: boolean;
  readonly onDiffPanelOpen: (() => void) | undefined;
}) {
  const {
    threadRef,
    enabled: proactivePanelsEnabledSetting,
    settingsHydrated: clientSettingsHydrated,
    threadDetailLoading,
    runningTurnId: activeRunningTurnId,
    latestRun: activeLatestRun,
    latestRunSettled,
    turnDiffSummaries,
    isGitRepo,
    linkedPullRequest: linkedThreadPullRequest,
    hasLinkedPullRequestDetail,
    pullRequestsKey: proactivePullRequestsKey,
    pullRequestsCapabilityKnown,
    supportsPullRequests,
    pullRequestsSurfaceAvailable,
    visiblePullRequestCount,
    subagentsKey: proactiveSubagentsKey,
    activeSubagentsKey: proactiveActiveSubagentsKey,
    hasActiveSubagents,
    onDiffPanelOpen,
  } = input;
  const proactivePanelObservationRef = useRef<ReturnType<
    typeof observeProactivePanelUserChoice
  > | null>(null);
  const threadKey = threadRef ? scopedThreadKey(threadRef) : null;

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- opens proactive surfaces in the right panel store as runs, subagents, and linked PRs change
  useEffect(() => {
    if (threadKey === null || threadRef === null) {
      proactivePanelObservationRef.current = null;
      return;
    }
    const panels = useRightPanelStore.getState();
    const observation = observeProactivePanelUserChoice(proactivePanelObservationRef.current, {
      threadKey: threadKey,
      runningTurnId: activeRunningTurnId,
      userActionRevision: panels.getUserActionRevision(threadRef),
    });
    proactivePanelObservationRef.current = observation;
    const {
      runningTurnId: previousRunningTurnId,
      targetKey: previousTargetKey,
      subagentsKey: previousSubagentsKey,
      userActionRevision,
    } = observation;
    const openSurface = selectActiveRightPanelSurface(panels.byThreadKey, threadRef);
    const previousPullRequest = observedThreadPullRequests.get(threadKey) ?? null;
    // A missing link during loading must not erase the last observed one.
    if (linkedThreadPullRequest !== null || !threadDetailLoading) {
      observedThreadPullRequests.set(threadKey, linkedThreadPullRequest);
    }
    const followSelectedPullRequest = shouldRetargetThreadPullRequestPanel(
      previousPullRequest,
      linkedThreadPullRequest,
      openSurface,
    );
    if (followSelectedPullRequest && linkedThreadPullRequest !== null) {
      panels.openProactive(
        threadRef,
        pullRequestSurface(linkedThreadPullRequest),
        userActionRevision,
        true,
      );
    }
    if (!clientSettingsHydrated) return;

    const proactivePanelsEnabled = proactivePanelsEnabledSetting;
    const hasSupportedPullRequest =
      proactivePullRequestsKey !== null &&
      (!pullRequestsCapabilityKnown || supportsPullRequests || pullRequestsSurfaceAvailable);
    const eligibleLink =
      proactivePanelsEnabled &&
      shouldOpenProactivePullRequest(previousTargetKey, proactivePullRequestsKey);
    const shouldDeferLink = eligibleLink && (!pullRequestsCapabilityKnown || hasActiveSubagents);
    const eligibleSubagents =
      proactivePanelsEnabled &&
      shouldOpenProactiveSubagents(previousSubagentsKey, proactiveSubagentsKey);
    // Defer subagents while thread detail loads (so transient shell keys cannot preempt projection ids),
    // and while PR capability loads when a linked PR would take precedence over settled subagents.
    const shouldDeferSubagents =
      proactivePanelsEnabled &&
      (threadDetailLoading ||
        (eligibleSubagents &&
          proactiveSubagentsKey !== null &&
          !hasActiveSubagents &&
          proactivePullRequestsKey !== null &&
          !pullRequestsCapabilityKnown));
    proactivePanelObservationRef.current = {
      ...observation,
      targetKey: shouldDeferLink ? (previousTargetKey ?? null) : proactivePullRequestsKey,
      subagentsKey: shouldDeferSubagents ? previousSubagentsKey : proactiveSubagentsKey,
    };
    let openedProactive = false;
    const openSubagentsFirst =
      eligibleSubagents &&
      proactiveSubagentsKey !== null &&
      !shouldDeferSubagents &&
      (hasActiveSubagents || !hasSupportedPullRequest);
    if (openSubagentsFirst) {
      // A newly spawned active subagent reopens a closed panel mid-turn without stealing focus from an open tab.
      const subagentsOfferRevision = resolveProactiveSubagentsOfferRevision({
        previousSubagentsKey,
        nextSubagentsKey: proactiveSubagentsKey,
        activeSubagentsKey: proactiveActiveSubagentsKey,
        panelIsOpen: openSurface !== null,
        observedUserActionRevision: userActionRevision,
        currentUserActionRevision: panels.getUserActionRevision(threadRef),
      });
      openedProactive = panels.openProactive(
        threadRef,
        { kind: "subagents", key: proactiveSubagentsKey },
        subagentsOfferRevision,
      );
    }
    if (!openedProactive && eligibleLink && !shouldDeferLink && pullRequestsCapabilityKnown) {
      if (
        !followSelectedPullRequest &&
        pullRequestsSurfaceAvailable &&
        (visiblePullRequestCount > 1 || !hasLinkedPullRequestDetail || !supportsPullRequests)
      ) {
        openedProactive = panels.openProactive(
          threadRef,
          {
            id: "pull-requests",
            kind: "pull-requests",
            ...(proactivePullRequestsKey === null ? {} : { key: proactivePullRequestsKey }),
          },
          userActionRevision,
        );
      } else if (
        !followSelectedPullRequest &&
        supportsPullRequests &&
        linkedThreadPullRequest !== null
      ) {
        openedProactive = panels.openProactive(
          threadRef,
          pullRequestSurface(linkedThreadPullRequest),
          userActionRevision,
        );
      }
    }
    if (threadDetailLoading) return;

    const settledTurnId = latestRunSettled ? (activeLatestRun?.runId ?? null) : null;
    const newlyCompletedTurnId = shouldOpenProactiveTurnDiff({
      previousRunningTurnId,
      runningTurnId: activeRunningTurnId,
      settledTurnId,
      turnCompleted: activeLatestRun?.status === "completed",
    })
      ? settledTurnId
      : null;
    const shouldDeferCompletionForSubagents =
      proactivePanelsEnabled &&
      newlyCompletedTurnId !== null &&
      hasActiveSubagents &&
      !hasSupportedPullRequest;
    const eligibleCompletion =
      proactivePanelsEnabled &&
      newlyCompletedTurnId !== null &&
      !hasActiveSubagents &&
      !hasSupportedPullRequest;
    const completedCheckpoint = eligibleCompletion
      ? turnDiffSummaries.find((checkpoint) => checkpoint.runId === newlyCompletedTurnId)
      : undefined;
    const diffAction = eligibleCompletion
      ? resolveProactiveTurnDiffAction({
          checkpoint: completedCheckpoint,
          isGitRepo,
        })
      : "ignore";
    proactivePanelObservationRef.current = {
      ...proactivePanelObservationRef.current,
      runningTurnId:
        diffAction === "defer" || shouldDeferLink || shouldDeferCompletionForSubagents
          ? previousRunningTurnId
          : activeRunningTurnId,
    };
    if (newlyCompletedTurnId === null) return;
    const diff = resolveProactiveTurnDiffRevision({
      deferral: deferredTurnDiffRevisions.get(threadKey),
      completedTurnId: newlyCompletedTurnId,
      diffAction,
      userActionRevision,
    });
    if (diff.deferral === undefined) deferredTurnDiffRevisions.delete(threadKey);
    else deferredTurnDiffRevisions.set(threadKey, diff.deferral);
    if (diffAction !== "open") return;
    if (
      !panels.openProactive(
        threadRef,
        { kind: "diff", turnId: newlyCompletedTurnId },
        diff.revision,
      )
    ) {
      return;
    }
    useDiffPanelStore.getState().selectDefaultScope(threadRef);
    onDiffPanelOpen?.();
  }, [
    activeLatestRun?.runId,
    activeLatestRun?.status,
    activeRunningTurnId,
    clientSettingsHydrated,
    hasActiveSubagents,
    hasLinkedPullRequestDetail,
    isGitRepo,
    latestRunSettled,
    linkedThreadPullRequest,
    onDiffPanelOpen,
    proactivePanelsEnabledSetting,
    proactivePullRequestsKey,
    proactiveActiveSubagentsKey,
    proactiveSubagentsKey,
    pullRequestsCapabilityKnown,
    pullRequestsSurfaceAvailable,
    supportsPullRequests,
    threadDetailLoading,
    threadKey,
    threadRef,
    turnDiffSummaries,
    visiblePullRequestCount,
  ]);
}
