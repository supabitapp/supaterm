import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import { type ReactNode, type Ref, memo, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useComposerDraftStore, type DraftId } from "../composerDraftStore";
import { useProject } from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import { vcsEnvironment } from "../state/vcs";
import { environmentThreadShells } from "../state/threads";
import {
  type EnvMode,
  type EnvironmentOption,
  type PreviousWorktreeSeed,
  resolveContextStripLabelsCompact,
  resolveBranchToolbarValue,
  resolvePreviousWorktreeLabel,
  resolvePreviousWorktreeSeed,
} from "./BranchToolbar.logic";
import {
  BranchToolbarBranchSelector,
  type BranchToolbarBranchSelectorHandle,
} from "./BranchToolbarBranchSelector";
import { BranchToolbarEnvironmentSelector } from "./BranchToolbarEnvironmentSelector";
import { openAddProjectToMachine } from "./AddProjectToMachineDialog";
import { BranchToolbarEnvModeSelector } from "./BranchToolbarEnvModeSelector";
import { DraftCheckoutStatus } from "./DraftCheckoutStatus";
import { usePendingDraftCheckout } from "~/lib/newDraftWorkspace";
import { WorktreeRepositoriesControl } from "./WorktreeRepositoriesControl";
import { useWorktreeBaseBranch } from "../worktreeRepositoryChoiceStore";
import { ComposerSurface } from "./chat/ComposerSurface";
import { measureRestingComposerControls } from "./chat/restingComposerControlsMeasurement";
import { resolveRestingComposerControlsNaturalWidth } from "./composerFooterLayout";
import { EASE_DRAWER } from "~/lib/motion";
import { observeResize } from "~/lib/observeResize";
import { useMessages, msg } from "gt-react";

const EMPTY_PREVIOUS_WORKTREE_SEED_ATOM = Atom.make<PreviousWorktreeSeed | null>(null);

const previousWorktreeSeedAtomFamily = Atom.family((key: string) => {
  const [environmentId, projectId, currentWorktreePath] = JSON.parse(key) as [
    EnvironmentId,
    ProjectId,
    string | null,
  ];
  const projectRefs = [scopeProjectRef(environmentId, projectId)];
  return Atom.make((get) =>
    resolvePreviousWorktreeSeed({
      threads: get(environmentThreadShells.threadShellsForProjectRefsAtom(projectRefs)),
      currentWorktreePath,
    }),
  ).pipe(
    Atom.withEquality(
      (previous: PreviousWorktreeSeed | null, next: PreviousWorktreeSeed | null) =>
        previous === next ||
        (previous !== null &&
          next !== null &&
          previous.branch === next.branch &&
          previous.worktreePath === next.worktreePath),
    ),
    Atom.setIdleTTL(5 * 60_000),
  );
});

export interface BranchToolbarHandle {
  openBranchPicker: () => void;
  usePreviousWorktree: () => void;
}

interface BranchToolbarProps {
  layout?: "composer" | "panel";
  panelSection?: "all" | "workspace" | "branch";
  forceNewWorktree?: boolean;
  ref?: Ref<BranchToolbarHandle>;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projectId: ProjectId;
  worktreePath: string | null;
  isServerThread: boolean;
  /** Offers the workspace choice: the project folder is a repository or tracks one. */
  showGitControls: boolean;
  /** False when the project folder has no branch of its own to pick. Defaults to `showGitControls`. */
  showBranchControls?: boolean;
  draftId?: DraftId;
  composerDraftTarget?: ScopedThreadRef | DraftId;
  onEnvModeChange: (mode: EnvMode) => void;
  envMode: EnvMode;
  activeThreadBranchOverride?: string | null;
  startFromOrigin: boolean;
  onStartFromOriginChange: (startFromOrigin: boolean) => void;
  autoEnvironmentLabel?: string | undefined;
  onAutoEnvironment?: (() => void) | undefined;
  envLocked: boolean;
  machineLocked?: boolean;
  onCheckoutPullRequestRequest?: (
    reference: string,
    provider: SourceControlProviderKind | undefined,
  ) => void;
  onComposerFocusRequest?: () => void;
  availableEnvironments?: readonly EnvironmentOption[];
  onEnvironmentChange?: (environmentId: EnvironmentId) => void;
  composerControlsHostRef?: (element: HTMLDivElement | null) => void;
  showEnvironmentIndicator?: boolean;
  canAddToMachine?: boolean;
  /**
   * Leads the composer strip, ahead of the branch and host controls. A draft
   * without a project yet still gets a strip holding just this control.
   */
  projectPicker?: ReactNode;
}

const COMPOSER_CONTEXT_MOTION_DURATION_MS = 180;
const CONTEXT_STRIP_CLASS = "gap-1 text-xs font-normal text-muted-foreground";
const COMPOSER_CONTEXT_LABEL_SELECTOR = "[data-composer-label]";
const COMPOSER_CONTEXT_COLLAPSES_FIRST_SELECTOR = "[data-composer-collapses-first]";
// Labels truncate, so they collapse to icons only when each cannot keep this much. The control
// that collapses first shows its label whole or not at all, and gives it up before the rest
// collapse. A kept label stays whole until the others have collapsed, and truncates last.
const COMPOSER_CONTEXT_LABEL_MIN_WIDTH_PX = 96;

/**
 * Reading one element's scrollWidth drops the tail when the label is hidden or
 * squeezed, and the strip then flips between labels and icons on every measure.
 */
function labelTextWidth(label: HTMLElement, range: Range): number {
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  let width = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    width += range.getBoundingClientRect().width;
  }
  const capped = label.querySelector<HTMLElement>("[data-composer-label-motion]") ?? label;
  const maxWidth = Number.parseFloat(getComputedStyle(capped).maxWidth);
  return Number.isFinite(maxWidth) ? Math.min(width, maxWidth) : width;
}

function animateLabelWidths(
  previousRects: ReadonlyMap<HTMLElement, DOMRect>,
  animations: Map<HTMLElement, Animation>,
) {
  for (const animation of animations.values()) animation.cancel();
  animations.clear();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  for (const [label, previousRect] of previousRects) {
    if (!label.isConnected) continue;
    const nextWidth = label.getBoundingClientRect().width;
    if (Math.abs(previousRect.width - nextWidth) < 0.5) continue;

    const animation = label.animate(
      [
        { width: `${previousRect.width}px`, maxWidth: `${previousRect.width}px` },
        { width: `${nextWidth}px`, maxWidth: `${nextWidth}px` },
      ],
      {
        duration: COMPOSER_CONTEXT_MOTION_DURATION_MS,
        easing: EASE_DRAWER,
        fill: "backwards",
      },
    );
    animations.set(label, animation);
    animation.addEventListener(
      "finish",
      () => {
        if (animations.get(label) === animation) animations.delete(label);
      },
      { once: true },
    );
  }
}

/**
 * Whether the strip's labels, other than a kept one, must collapse to icons, and whether the
 * control that collapses first must already. The strip is measured when it, a control group or
 * a hosted control resizes, when its text or children change, and when fonts load, which covers
 * everything the widths depend on.
 */
function useLabelsOverflow(): readonly [
  attach: (element: HTMLDivElement | null) => (() => void) | undefined,
  overflows: boolean,
  firstOverflows: boolean,
] {
  const [overflow, setOverflow] = useState({ all: false, first: false });

  const attach = (current: HTMLDivElement | null) => {
    if (!current) return;
    const labelAnimations = new Map<HTMLElement, Animation>();

    const measure = () => {
      // The committed attribute, not render state, so a stale closure cannot misread it.
      const compact = current.hasAttribute("data-compact");
      const stripWidth = current.clientWidth;
      if (stripWidth === 0) return;
      const stripStyle = getComputedStyle(current);
      const available =
        stripWidth -
        (Number.parseFloat(stripStyle.paddingInlineStart) || 0) -
        (Number.parseFloat(stripStyle.paddingInlineEnd) || 0);
      const contentWidth = (parent: Element): number => {
        const parentStyle = getComputedStyle(parent);
        const gap = Number.parseFloat(parentStyle.columnGap) || 0;
        let width = 0;
        let counted = 0;
        for (const child of parent.children) {
          // A control that sits in the strip itself holds its icons as SVG children.
          const childWidth =
            child instanceof HTMLElement ? child.offsetWidth : child.getBoundingClientRect().width;
          if (childWidth === 0) continue;
          const style = getComputedStyle(child);
          const position = style.position;
          if (position === "absolute" || position === "fixed") continue;
          width +=
            childWidth +
            (Number.parseFloat(style.marginInlineStart) || 0) +
            (Number.parseFloat(style.marginInlineEnd) || 0);
          counted += 1;
        }
        if (counted === 0) return 0;
        return (
          width +
          gap * (counted - 1) +
          (Number.parseFloat(parentStyle.paddingInlineStart) || 0) +
          (Number.parseFloat(parentStyle.paddingInlineEnd) || 0) +
          (Number.parseFloat(parentStyle.borderInlineStartWidth) || 0) +
          (Number.parseFloat(parentStyle.borderInlineEndWidth) || 0)
        );
      };
      const stripGap = Number.parseFloat(stripStyle.columnGap) || 0;
      let needed = 0;
      let groups = 0;
      for (const child of current.children) {
        if (!(child instanceof HTMLElement)) continue;
        // Reserve the natural width of the hosted controls, overflowed ones included, so Git labels
        // compact first. Reserving only visible controls lets the labels re-expand and hide them.
        const hostedControls = child.matches('[data-chat-resting-composer-controls-host="true"]')
          ? child.querySelector<HTMLElement>('[data-chat-composer-resting-controls="true"]')
          : null;
        const hostedMeasurement = hostedControls
          ? measureRestingComposerControls(hostedControls)
          : null;
        const width = hostedMeasurement
          ? resolveRestingComposerControlsNaturalWidth(hostedMeasurement)
          : contentWidth(hostedControls ?? child);
        if (width <= 1) continue;
        groups += 1;
        needed += width;
      }
      needed += stripGap * Math.max(0, groups - 1);
      const range = document.createRange();
      let neededByFirst = 0;
      for (const label of current.querySelectorAll<HTMLElement>("[data-composer-label]")) {
        const textWidth = labelTextWidth(label, range);
        const collapsesFirst = label.closest(COMPOSER_CONTEXT_COLLAPSES_FIRST_SELECTOR) !== null;
        const labelWidth =
          collapsesFirst || label.dataset.composerLabel === "kept"
            ? textWidth
            : Math.min(textWidth, COMPOSER_CONTEXT_LABEL_MIN_WIDTH_PX);
        needed += labelWidth - label.getBoundingClientRect().width;
        if (collapsesFirst) neededByFirst += labelWidth;
      }
      const nextOverflows = resolveContextStripLabelsCompact({
        compact,
        neededWidth: needed - neededByFirst,
        availableWidth: available,
      });
      const first = current.querySelector(COMPOSER_CONTEXT_COLLAPSES_FIRST_SELECTOR);
      const firstCompact = first ? first.hasAttribute("data-compact") : compact;
      const nextFirstOverflows =
        nextOverflows ||
        (first !== null &&
          resolveContextStripLabelsCompact({
            compact: firstCompact,
            neededWidth: needed,
            availableWidth: available,
          }));
      if (nextOverflows === compact && nextFirstOverflows === firstCompact) return;
      const previousRects = new Map(
        Array.from(current.querySelectorAll<HTMLElement>(COMPOSER_CONTEXT_LABEL_SELECTOR)).map(
          (label) => [label, label.getBoundingClientRect()] as const,
        ),
      );
      flushSync(() => setOverflow({ all: nextOverflows, first: nextFirstOverflows }));
      animateLabelWidths(previousRects, labelAnimations);
    };

    let stopResize = () => {};
    const observeSizes = () => {
      stopResize();
      stopResize = observeResize(
        [
          current,
          ...Array.from(current.children),
          ...Array.from(current.querySelectorAll("[data-chat-composer-resting-controls='true']")),
          ...Array.from(current.querySelectorAll(COMPOSER_CONTEXT_LABEL_SELECTOR)),
        ],
        measure,
      );
    };
    observeSizes();
    // Text and control changes alter natural widths without resizing a hidden
    // or squeezed label, so they re-measure too. Only added or removed elements
    // can change the observed set; re-subscribing delivers a measure itself.
    const mutations = new MutationObserver((records) => {
      const elementsChanged = records.some((record) =>
        [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element),
      );
      if (elementsChanged) observeSizes();
      else measure();
    });
    mutations.observe(current, { childList: true, characterData: true, subtree: true });
    document.fonts.addEventListener("loadingdone", measure);
    return () => {
      stopResize();
      mutations.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
      for (const animation of labelAnimations.values()) animation.cancel();
    };
  };

  return [attach, overflow.all, overflow.first] as const;
}

export const BranchToolbar = memo(function BranchToolbar({
  layout = "composer",
  panelSection = "all",
  forceNewWorktree = false,
  ref,
  environmentId,
  threadId,
  projectId,
  worktreePath,
  isServerThread,
  showGitControls: gitControlsOffered,
  showBranchControls = gitControlsOffered,
  draftId,
  composerDraftTarget,
  onEnvModeChange,
  envMode,
  activeThreadBranchOverride,
  startFromOrigin,
  onStartFromOriginChange,
  autoEnvironmentLabel,
  onAutoEnvironment,
  envLocked,
  machineLocked = envLocked,
  onCheckoutPullRequestRequest,
  onComposerFocusRequest,
  availableEnvironments,
  onEnvironmentChange,
  composerControlsHostRef,
  showEnvironmentIndicator = false,
  canAddToMachine = false,
  projectPicker,
}: BranchToolbarProps) {
  const m = useMessages();
  const pendingCheckout = usePendingDraftCheckout(draftId);
  const showGitControls = gitControlsOffered && pendingCheckout === null;
  const branchSelectorRef = useRef<BranchToolbarBranchSelectorHandle>(null);
  const threadRef = scopeThreadRef(environmentId, threadId);
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  // The composer retains resolved thread details while bootstrap cleanup can remove its shell.
  const activeProjectRef = scopeProjectRef(environmentId, projectId);
  const activeProject = useProject(activeProjectRef);
  const activeWorktreePath = forceNewWorktree ? null : worktreePath;
  const effectiveEnvMode = forceNewWorktree ? "worktree" : envMode;
  const envModeLocked = envLocked || isServerThread;
  const workspaceCwd = activeWorktreePath ?? activeProject?.workspaceRoot ?? null;
  const workspaceStatus = useEnvironmentQuery(
    layout === "panel" &&
      panelSection !== "branch" &&
      showGitControls &&
      envModeLocked &&
      (effectiveEnvMode === "local" || activeWorktreePath !== null) &&
      !forceNewWorktree &&
      workspaceCwd
      ? vcsEnvironment.status({ environmentId, input: { cwd: workspaceCwd } })
      : null,
  );
  const activeBranch = resolveBranchToolbarValue({
    envMode: effectiveEnvMode,
    activeWorktreePath,
    activeThreadBranch:
      activeThreadBranchOverride !== undefined ? activeThreadBranchOverride : null,
    currentGitBranch: workspaceStatus.data?.refName ?? null,
  });

  const canUsePreviousWorktree = !isServerThread && !envModeLocked && !forceNewWorktree;
  const previousWorktreeSeed = useAtomValue(
    canUsePreviousWorktree
      ? previousWorktreeSeedAtomFamily(
          JSON.stringify([environmentId, projectId, activeWorktreePath]),
        )
      : EMPTY_PREVIOUS_WORKTREE_SEED_ATOM,
  );
  const previousWorktreeLabel = previousWorktreeSeed
    ? resolvePreviousWorktreeLabel(previousWorktreeSeed, m)
    : null;
  const onUsePreviousWorktree = () => {
    if (!previousWorktreeSeed) return;
    setDraftThreadContext(draftId ?? threadRef, {
      branch: previousWorktreeSeed.branch,
      worktreePath: previousWorktreeSeed.worktreePath,
      envMode: "worktree",
      projectRef: activeProjectRef,
    });
  };

  useImperativeHandle(
    ref,
    () => ({
      openBranchPicker: () => branchSelectorRef.current?.open(),
      usePreviousWorktree: () => {
        if (!showGitControls || !canUsePreviousWorktree || !previousWorktreeSeed) return;
        onUsePreviousWorktree();
        onComposerFocusRequest?.();
      },
    }),
    [
      canUsePreviousWorktree,
      onComposerFocusRequest,
      onUsePreviousWorktree,
      previousWorktreeSeed,
      showGitControls,
    ],
  );

  const onAddToMachine = () =>
    openAddProjectToMachine({ projectRef: activeProjectRef, targetEnvironmentId: null });
  const [attachStrip, labelsOverflow, workspaceLabelOverflow] = useLabelsOverflow();
  const plainProjectBaseBranch = useWorktreeBaseBranch(activeProject ?? null);

  if (!activeProject) {
    return layout === "composer" && projectPicker ? (
      <ComposerSurface.ContextStrip placement="top" className={CONTEXT_STRIP_CLASS}>
        {projectPicker}
      </ComposerSurface.ContextStrip>
    ) : null;
  }

  const startsNewWorktree =
    showGitControls && effectiveEnvMode === "worktree" && activeWorktreePath === null;
  const offersRepositoryChoice =
    startsNewWorktree &&
    !isServerThread &&
    !envModeLocked &&
    (activeProject.trackedFolders?.length ?? 0) > 0;

  if (layout === "panel") {
    return (
      <div className="flex w-full flex-col" data-thread-panel-run-context>
        {panelSection !== "branch" ? (
          <BranchToolbarEnvModeSelector
            displayMode="panel"
            envLocked={envModeLocked}
            effectiveEnvMode={effectiveEnvMode}
            activeWorktreePath={activeWorktreePath}
            activeBranch={showGitControls ? activeBranch : null}
            workspaceRoot={activeProject.workspaceRoot}
            onEnvModeChange={onEnvModeChange}
            previousWorktreeLabel={previousWorktreeLabel}
            previousWorktreeBranch={previousWorktreeSeed?.branch ?? null}
            onUsePreviousWorktree={onUsePreviousWorktree}
          />
        ) : null}
        {panelSection !== "workspace" ? (
          <BranchToolbarBranchSelector
            displayMode="panel"
            forceNewWorktree={forceNewWorktree}
            className="w-full"
            environmentId={environmentId}
            threadId={threadId}
            {...(draftId ? { draftId } : {})}
            {...(composerDraftTarget ? { composerDraftTarget } : {})}
            envLocked={envLocked}
            effectiveEnvModeOverride={effectiveEnvMode}
            {...(activeThreadBranchOverride !== undefined ? { activeThreadBranchOverride } : {})}
            startFromOrigin={startFromOrigin}
            onStartFromOriginChange={onStartFromOriginChange}
            {...(onCheckoutPullRequestRequest ? { onCheckoutPullRequestRequest } : {})}
            {...(onComposerFocusRequest ? { onComposerFocusRequest } : {})}
          />
        ) : null}
      </div>
    );
  }

  return (
    <ComposerSurface.ContextStrip
      ref={attachStrip}
      placement="top"
      data-compact={labelsOverflow ? "" : undefined}
      className={CONTEXT_STRIP_CLASS}
    >
      {projectPicker}
      {showEnvironmentIndicator && availableEnvironments ? (
        <BranchToolbarEnvironmentSelector
          autoEnvironmentLabel={autoEnvironmentLabel}
          onAutoEnvironment={onAutoEnvironment}
          envLocked={machineLocked}
          environmentId={environmentId}
          availableEnvironments={availableEnvironments}
          {...(onEnvironmentChange ? { onEnvironmentChange } : {})}
          {...(canAddToMachine ? { onAddToMachine } : {})}
        />
      ) : null}
      {offersRepositoryChoice ? (
        <WorktreeRepositoriesControl
          project={activeProject}
          draftTarget={draftId ?? threadRef}
          offersBaseBranch={!showBranchControls}
        />
      ) : null}
      {pendingCheckout ? (
        <DraftCheckoutStatus checkout={pendingCheckout} onCancelled={onComposerFocusRequest} />
      ) : !showGitControls ? null : !showBranchControls ? (
        startsNewWorktree ? (
          <span
            className="min-w-0 flex-initial truncate px-1.75 @xl/composer-surface:ml-auto"
            data-composer-context-control
          >
            {plainProjectBaseBranch === ""
              ? m(msg("Each repository starts from its own default branch"))
              : m(
                  msg`Repositories start from ${{ branch: plainProjectBaseBranch }} where they have it`,
                )}
          </span>
        ) : null
      ) : (
        <BranchToolbarBranchSelector
          forceNewWorktree={forceNewWorktree}
          ref={branchSelectorRef}
          className="min-w-0 flex-initial"
          environmentId={environmentId}
          threadId={threadId}
          {...(draftId ? { draftId } : {})}
          envLocked={envLocked}
          effectiveEnvModeOverride={effectiveEnvMode}
          {...(activeThreadBranchOverride !== undefined ? { activeThreadBranchOverride } : {})}
          startFromOrigin={startFromOrigin}
          onStartFromOriginChange={onStartFromOriginChange}
          {...(onCheckoutPullRequestRequest ? { onCheckoutPullRequestRequest } : {})}
          {...(onComposerFocusRequest ? { onComposerFocusRequest } : {})}
        />
      )}
      {showGitControls ? (
        <div
          data-composer-collapses-first
          data-compact={workspaceLabelOverflow ? "" : undefined}
          className="group/composer-context flex shrink-0"
        >
          <BranchToolbarEnvModeSelector
            forceNewWorktree={forceNewWorktree}
            envLocked={envModeLocked}
            effectiveEnvMode={effectiveEnvMode}
            activeWorktreePath={activeWorktreePath}
            onEnvModeChange={onEnvModeChange}
            previousWorktreeLabel={previousWorktreeLabel}
            previousWorktreeBranch={previousWorktreeSeed?.branch ?? null}
            onUsePreviousWorktree={onUsePreviousWorktree}
          />
        </div>
      ) : null}

      {composerControlsHostRef ? (
        <div
          ref={composerControlsHostRef}
          data-composer-context-control
          data-chat-resting-composer-controls-host="true"
          className="flex min-w-0 flex-1 items-center justify-start overflow-x-clip overflow-y-visible"
        />
      ) : null}
    </ComposerSurface.ContextStrip>
  );
});
