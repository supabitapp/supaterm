import { derivePhase } from "../session-logic";
import {
  isProviderCheckPending,
  resolveProviderInstanceDisplayName,
} from "@supaterm/client-runtime/state/provider-instance-display";
import { deriveThreadTitleSeed } from "@supaterm/client-runtime/operations";
import { replaceComposerContextReferences } from "@supaterm/shared/composerContextReferences";
import type { AssetCreateUrlInput, AssetCreateUrlResult } from "@supaterm/contracts/assets";
import {
  type RunAttemptId,
  ProjectId,
  type CommandId,
  type EnvironmentId,
  type MessageId,
  type ProviderThreadId,
  type ThreadId,
  type RunId,
} from "@supaterm/contracts/baseSchemas";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type ChatFileAttachment,
} from "@supaterm/contracts/chatAttachment";
import type { ResponseContextRecord } from "@supaterm/contracts/composerContext";
import type { ScopedProjectRef, ScopedThreadRef } from "@supaterm/contracts/environment";
import type { PreviewAnnotationPayload } from "@supaterm/contracts/ipc";
import { ANTIGRAVITY_DEFAULT_MODEL } from "@supaterm/contracts/model";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import {
  findProviderHandoffAtRewindBoundary,
  type OrchestrationV2ProviderTurn,
} from "@supaterm/contracts/orchestrationV2";
import {
  isProviderDriverKind,
  ProviderDriverKind,
  type ProviderInstanceId,
} from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import type { ThreadLinkedPullRequest } from "@supaterm/contracts/threadPullRequest";
import type { WorktreeSetupSnapshot } from "@supaterm/contracts/worktreeSetup";
import { findRevertCheckpoint } from "@supaterm/client-runtime/state/thread-checkpoints";
import { turnChanges } from "@supaterm/client-runtime/state/thread-repositories";
import * as Option from "effect/Option";
import {
  outboxDispatchMode,
  type ComposerDispatchMode,
} from "@supaterm/client-runtime/state/composer-dispatch";
import {
  formatInlineContextReference,
  removeInlineContextReference,
} from "@supaterm/client-runtime/composer-editor/inline-context-references";
import { stripInlineContextReferences } from "@supaterm/client-runtime/composer-editor/inline-context-references";
import {
  previewAnnotationContextLabel,
  reviewCommentContextLabel,
  terminalContextReference,
  type ReferenceContextRecord,
} from "../lib/composerContextRecords";
import { terminalContextDisplayLabels } from "../lib/terminalContext";
import { filterTerminalContextsWithText, type TerminalContextDraft } from "../lib/terminalContext";
import type { ReviewCommentContext } from "../reviewCommentContext";
import type { SetStateAction } from "react";
import { applyClaudePromptEffortPrefix, resolvePromptInjectedEffort } from "@supaterm/shared/model";
import { trimMessageText } from "@supaterm/shared/messageText";
import { getProviderModelCapabilities } from "../providerModels";
import { sanitizeThreadErrorMessage, translatableError } from "@supaterm/client-runtime/errors";
import { worktreeSetupAgentStarted } from "@supaterm/client-runtime/worktree-setup";
import * as DateTime from "effect/DateTime";
import { resolveAssetUrl } from "@supaterm/client-runtime/state/assets";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import { readComposerImageBytes } from "./chat/composerAttachmentFiles";
import { videoMimeType } from "@supaterm/shared/video";
import type {
  EnvironmentThread,
  ThreadOutline,
  ThreadRunSummary,
  ThreadStructure,
  ThreadStructureRuntime,
} from "@supaterm/client-runtime/state/shell";
import { presentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  type ChatMessage,
  isFileAttachment,
  isImageAttachment,
  isVideoAttachment,
  type SessionPhase,
  type Thread,
  type TurnDiffSummary,
} from "../types";
import type {
  ComposerFileAttachment,
  ComposerImageAttachment,
  DraftId,
  DraftThreadState,
} from "../composerDraftStore";
import type { DraftThreadEnvMode } from "../composerDraftStore";
import * as Schema from "effect/Schema";
import { threadHasStarted } from "../lib/chatThreadActions";
import { isEditableFocused } from "../lib/editableFocus";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadDetails } from "../state/threads";
import { type ComposerSubmissionIntent } from "../composer-logic";
import { type TimelineEntry } from "../session-logic";
import type { PreviewMiniPlayerSource } from "../previewMiniPlayerStore";
import type { RightPanelSurface } from "../rightPanelStore";
import {
  NO_PROVIDER_MODEL_SELECTION,
  resolveSelectableProviderInstanceEntry,
  type ProviderInstanceEntry,
} from "../providerInstances";
import { msg, plural, mSource, getMessages } from "gt-react";
import { type MessageResolver } from "../i18n/messages";
export interface LocalDispatchSnapshot {
  startedAt: string;
  preparingWorktree: boolean;
  submissionIntent: ComposerSubmissionIntent;
  /** The send's provider; the thread still names the previous one until the server switches. */
  providerInstanceId: ProviderInstanceId | null;
  latestUserMessageId: ChatMessage["id"] | null;
  latestRunId: RunId | null;
  latestRunRequestedAt: string | null;
  latestRunStartedAt: string | null;
  latestRunCompletedAt: string | null;
  runtimeStatus: NonNullable<Thread["runtime"]>["status"] | null;
  runtimeUpdatedAt: string | null;
}

type ThreadProjection = EnvironmentThread["projection"];
type ThreadStructureRow = ThreadStructure["visibleTurnItems"][number];

export const LAST_INVOKED_SCRIPT_BY_PROJECT_KEY = "supaterm:last-invoked-script-by-project";
export const MAX_HIDDEN_MOUNTED_TERMINAL_THREADS = 10;

export const ENVIRONMENT_RECONNECT_WARNING_GRACE_MS = 2_000;

export function shouldRenderPreviewMiniPlayer(
  source: PreviewMiniPlayerSource | null,
  renderedRightPanelSurface: RightPanelSurface | null,
): boolean {
  if (source === null) return false;
  if (source.kind === "browser") {
    return !(
      renderedRightPanelSurface?.kind === "preview" &&
      renderedRightPanelSurface.resourceId === source.tabId
    );
  }
  return !(
    renderedRightPanelSurface?.kind === "device" &&
    renderedRightPanelSurface.target?.hostId === source.hostId &&
    renderedRightPanelSurface.target.deviceId === source.deviceId
  );
}

export function shouldOpenProactivePullRequest(
  previousTargetKey: string | null | undefined,
  targetKey: string | null,
): boolean {
  return targetKey !== null && targetKey !== previousTargetKey;
}

export function shouldOpenProactiveSubagents(
  previousSubagentsKey: string | null | undefined,
  subagentsKey: string | null,
): boolean {
  return subagentsKey !== null && subagentsKey !== previousSubagentsKey;
}

export function resolveProactiveSubagentsOfferRevision(input: {
  readonly previousSubagentsKey: string | null | undefined;
  readonly nextSubagentsKey: string;
  readonly activeSubagentsKey: string | null;
  readonly panelIsOpen: boolean;
  readonly observedUserActionRevision: number;
  readonly currentUserActionRevision: number;
}): number {
  if (
    input.previousSubagentsKey == null ||
    input.panelIsOpen ||
    input.activeSubagentsKey === null ||
    input.nextSubagentsKey === input.previousSubagentsKey
  ) {
    return input.observedUserActionRevision;
  }
  const previousIds = new Set(input.previousSubagentsKey.split(",").filter((id) => id.length > 0));
  const activeIds = new Set(input.activeSubagentsKey.split(",").filter((id) => id.length > 0));
  const hasNewActiveId = input.nextSubagentsKey
    .split(",")
    .some((id) => id.length > 0 && !previousIds.has(id) && activeIds.has(id));
  return hasNewActiveId ? input.currentUserActionRevision : input.observedUserActionRevision;
}

interface ProactivePanelObservation {
  threadKey: string;
  runningTurnId: RunId | null | undefined;
  targetKey: string | null | undefined;
  subagentsKey: string | null | undefined;
  userActionTurnId: RunId | null;
  userActionRevision: number;
}

export function observeProactivePanelUserChoice(
  previous: ProactivePanelObservation | null,
  input: { threadKey: string; runningTurnId: RunId | null; userActionRevision: number },
): ProactivePanelObservation {
  const sameThread = previous?.threadKey === input.threadKey;
  const newTurn =
    sameThread && input.runningTurnId !== null && input.runningTurnId !== previous.userActionTurnId;
  return {
    threadKey: input.threadKey,
    runningTurnId: sameThread ? previous.runningTurnId : undefined,
    targetKey: sameThread ? previous.targetKey : undefined,
    subagentsKey: sameThread ? previous.subagentsKey : undefined,
    userActionTurnId: input.runningTurnId ?? (sameThread ? previous.userActionTurnId : null),
    userActionRevision:
      !sameThread || newTurn ? input.userActionRevision : previous.userActionRevision,
  };
}

export function shouldRetargetThreadPullRequestPanel(
  previous: ThreadLinkedPullRequest | null,
  current: ThreadLinkedPullRequest | null,
  surface: RightPanelSurface | null,
): boolean {
  if (previous === null || current === null || surface?.kind !== "pull-request") return false;
  const previousRepository = previous.repository.toLowerCase();
  return (
    (previous.projectId !== current.projectId ||
      previousRepository !== current.repository.toLowerCase() ||
      previous.number !== current.number) &&
    surface.projectId === previous.projectId &&
    surface.repository.toLowerCase() === previousRepository &&
    surface.number === previous.number
  );
}

export function shouldOpenProactiveTurnDiff(input: {
  previousRunningTurnId: RunId | null | undefined;
  runningTurnId: RunId | null;
  settledTurnId: RunId | null;
  turnCompleted: boolean;
}): boolean {
  return (
    input.runningTurnId === null &&
    input.turnCompleted &&
    input.settledTurnId !== null &&
    (input.previousRunningTurnId === undefined ||
      input.settledTurnId === input.previousRunningTurnId)
  );
}

export function resolveProactiveTurnDiffAction(input: {
  checkpoint: Pick<TurnDiffSummary, "status" | "files" | "filesTotal" | "repositories"> | undefined;
  isGitRepo: boolean | undefined;
}): "defer" | "ignore" | "open" {
  // A turn that changed tracked repositories has a diff whatever the thread's own folder is.
  if (input.checkpoint?.repositories === undefined) {
    if (input.checkpoint === undefined || input.checkpoint.status === "missing") return "defer";
    if (input.isGitRepo === undefined) return "defer";
    if (
      !input.isGitRepo ||
      input.checkpoint.status !== "ready" ||
      input.checkpoint.files.length === 0
    ) {
      return "ignore";
    }
  }
  const { totals } = turnChanges(input.checkpoint);
  return totals.count >= 3 || totals.additions + totals.deletions >= 50 ? "open" : "ignore";
}

interface ProactiveTurnDiffDeferral {
  readonly turnId: RunId;
  readonly revision: number;
}

/**
 * A diff waiting for its checkpoint keeps the revision it was first deferred with, so a panel
 * picked meanwhile still wins after the thread re-reads its revision. `deferral` is what to
 * remember for the thread, set only while the diff waits.
 */
export function resolveProactiveTurnDiffRevision(input: {
  readonly deferral: ProactiveTurnDiffDeferral | undefined;
  readonly completedTurnId: RunId;
  readonly diffAction: "defer" | "ignore" | "open";
  readonly userActionRevision: number;
}): { readonly revision: number; readonly deferral: ProactiveTurnDiffDeferral | undefined } {
  const revision =
    input.deferral?.turnId === input.completedTurnId
      ? input.deferral.revision
      : input.userActionRevision;
  return {
    revision,
    deferral:
      input.diffAction === "defer" ? { turnId: input.completedTurnId, revision } : undefined,
  };
}

export const LastInvokedScriptByProjectSchema = Schema.Record(ProjectId, Schema.String);

export function shouldDockDraftHeroForSubmission(input: {
  isDraftHeroState: boolean;
  activeThreadKey: string | null;
  submissionIntent: ComposerSubmissionIntent;
}): boolean {
  return (
    input.submissionIntent === "foreground" &&
    input.isDraftHeroState &&
    input.activeThreadKey !== null
  );
}

export function shouldReleaseTimelineAnchorForToolActivity(input: {
  anchorMessageId: MessageId | null;
  liveFollowEnabled: boolean;
  runningTurnId: RunId | null;
  timelineEntries: ReadonlyArray<TimelineEntry>;
}): boolean {
  if (input.anchorMessageId === null || !input.liveFollowEnabled || input.runningTurnId === null) {
    return false;
  }

  return input.timelineEntries.some((timelineEntry) => {
    if (timelineEntry.kind !== "work" || timelineEntry.entry.runId !== input.runningTurnId) {
      return false;
    }

    const entry = timelineEntry.entry;
    return (
      entry.tone === "tool" ||
      entry.itemType !== undefined ||
      entry.requestKind !== undefined ||
      (entry.command?.trim().length ?? 0) > 0
    );
  });
}

export {
  holdWorktreeSetupSnapshot,
  resolveVisibleWorktreeSetup,
  type HeldWorktreeSetup,
} from "@supaterm/client-runtime/worktree-setup";

export function resolveWorktreeSetupProgress(input: {
  threadId: ThreadId;
  runStatus: NonNullable<Thread["latestRun"]>["status"] | undefined;
  latest: WorktreeSetupSnapshot | null | undefined;
  held: WorktreeSetupSnapshot | null;
}) {
  const latest = input.latest?.threadId === input.threadId ? input.latest : null;
  const held = input.held?.threadId === input.threadId ? input.held : null;
  const snapshot = latest && (!held || latest.sequence >= held.sequence) ? latest : held;
  return {
    snapshot,
    isPreparingWorktree:
      input.runStatus === "preparing" ||
      (snapshot?.phase === "running" && !worktreeSetupAgentStarted(snapshot)),
  };
}

export function resolveDraftHeroState(input: {
  isLocalDraftThread: boolean;
  hasTimelineEntries: boolean;
  isWorking: boolean;
  draftHeroDockRequested: boolean;
  hasWorktreeSetupCard?: boolean;
}): boolean {
  if (input.hasWorktreeSetupCard) {
    return false;
  }
  return (
    input.isLocalDraftThread &&
    !input.hasTimelineEntries &&
    !input.isWorking &&
    !input.draftHeroDockRequested
  );
}

/**
 * Remounting LegendList (or handing it an empty first paint) punches a hole
 * through the chat pane — white in light mode — so cmd+1/2/3 spam flashes even
 * when the destination is already cached.
 */
export type HeldThreadTimeline<T extends readonly unknown[]> = {
  threadKey: string | null;
  entries: T;
};

const MAX_REMEMBERED_THREAD_TIMELINES = 16;

let rememberedThreadTimelines = new Map<string, HeldThreadTimeline<readonly unknown[]>>();
let rememberedThreadTimelineOrder: string[] = [];

function rememberThreadTimelineEntries(held: HeldThreadTimeline<readonly unknown[]>): void {
  if (held.threadKey === null) {
    return;
  }
  rememberedThreadTimelines.set(held.threadKey, held);
  rememberedThreadTimelineOrder = [
    ...rememberedThreadTimelineOrder.filter((key) => key !== held.threadKey),
    held.threadKey,
  ];
  while (rememberedThreadTimelineOrder.length > MAX_REMEMBERED_THREAD_TIMELINES) {
    const evicted = rememberedThreadTimelineOrder.shift();
    if (evicted !== undefined) {
      rememberedThreadTimelines.delete(evicted);
    }
  }
}

export function rememberReadyThreadTimeline<T extends readonly unknown[]>(
  held: HeldThreadTimeline<T>,
): void {
  if (held.threadKey === null || held.entries.length === 0) {
    return;
  }
  rememberThreadTimelineEntries(held);
}

export function peekRememberedThreadTimeline<T extends readonly unknown[]>(
  threadKey: string | null,
): T | null {
  if (threadKey === null) {
    return null;
  }
  return (rememberedThreadTimelines.get(threadKey)?.entries as T | undefined) ?? null;
}

export function resetHeldThreadTimeline(): void {
  rememberedThreadTimelines = new Map();
  rememberedThreadTimelineOrder = [];
}

export function resolveThreadSwitchTimeline<T extends readonly unknown[]>(input: {
  loading: boolean;
  activeThreadKey: string | null;
  nextEntries: T;
  rememberedForActive?: T | null;
}): T {
  if (input.nextEntries.length > 0) {
    return input.nextEntries;
  }

  const rememberedForActive =
    input.rememberedForActive ?? peekRememberedThreadTimeline<T>(input.activeThreadKey);
  if (input.loading && rememberedForActive !== null && rememberedForActive.length > 0) {
    return rememberedForActive;
  }

  return input.nextEntries;
}

export function startNewThreadForProject(
  projectRef: ScopedProjectRef | null,
  handleNewThread: (projectRef: ScopedProjectRef) => Promise<unknown>,
): boolean {
  if (projectRef === null) return false;
  void handleNewThread(projectRef);

  return true;
}

export function resolveThreadMetadataUpdateForNextTurn(input: {
  currentModelSelection: ModelSelection;
  nextModelSelection?: ModelSelection;
  currentBranch: string | null;
  nextBranch?: string;
}): {
  modelSelection?: ModelSelection;
  branch?: string;
  worktreePath?: null;
} | null {
  const nextModelSelection = input.nextModelSelection;
  const modelSelectionChanged =
    nextModelSelection !== undefined &&
    (nextModelSelection.model !== input.currentModelSelection.model ||
      nextModelSelection.instanceId !== input.currentModelSelection.instanceId ||
      JSON.stringify(nextModelSelection.options ?? null) !==
        JSON.stringify(input.currentModelSelection.options ?? null));
  const branchChanged = input.nextBranch !== undefined && input.nextBranch !== input.currentBranch;
  if (!modelSelectionChanged && !branchChanged) {
    return null;
  }
  return {
    ...(modelSelectionChanged ? { modelSelection: nextModelSelection } : {}),
    ...(branchChanged ? { branch: input.nextBranch, worktreePath: null } : {}),
  };
}

export function buildLocalDraftThread(
  threadId: ThreadId,
  draftThread: DraftThreadState,
  fallbackModelSelection: ModelSelection,
  resolve: MessageResolver = mSource,
): Thread {
  const timestamp = DateTime.makeUnsafe(draftThread.createdAt);
  return presentThreadShell(draftThread.environmentId, {
    id: threadId,
    projectId: draftThread.projectId,
    title: resolve(msg("New thread")),
    providerInstanceId: fallbackModelSelection.instanceId,
    modelSelection: fallbackModelSelection,
    runtimeMode: draftThread.runtimeMode,
    branch: draftThread.branch,
    worktreePath: draftThread.worktreePath,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    archivedAt: null,
    doneOverride: null,
    doneAt: null,
    deletedAt: null,
  });
}

export function resolveComposerProviderSelection(input: {
  entries: ReadonlyArray<ProviderInstanceEntry>;
  candidateInstanceIds: ReadonlyArray<ProviderInstanceId | null | undefined>;
  lockedProvider: ProviderDriverKind | null;
  lockedInstanceId: ProviderInstanceId | null | undefined;
}) {
  const requestedInstanceId = input.candidateInstanceIds.find(
    (candidate) => candidate != null && candidate !== NO_PROVIDER_MODEL_SELECTION.instanceId,
  );
  const requestedDriverKind =
    input.lockedProvider ??
    input.entries.find((entry) => entry.instanceId === requestedInstanceId)?.driverKind ??
    input.entries[0]?.driverKind ??
    ProviderDriverKind.make("unconfigured");
  const lockedContinuationGroupKey = input.lockedProvider
    ? (input.entries.find((entry) => entry.instanceId === input.lockedInstanceId)
        ?.continuationGroupKey ?? null)
    : null;
  // Missing metadata must not move Antigravity history into another Google profile.
  const requiresExactInstance =
    input.lockedProvider === "antigravity" &&
    input.lockedInstanceId != null &&
    lockedContinuationGroupKey === null;
  const compatibleEntries = input.entries.filter(
    (entry) =>
      (!input.lockedProvider || entry.driverKind === input.lockedProvider) &&
      (!lockedContinuationGroupKey || entry.continuationGroupKey === lockedContinuationGroupKey) &&
      (!requiresExactInstance || entry.instanceId === input.lockedInstanceId),
  );
  const selectedInstanceId = input.candidateInstanceIds.find((candidate) => {
    if (candidate == null || candidate === NO_PROVIDER_MODEL_SELECTION.instanceId) return false;
    const entry = input.entries.find((entry) => entry.instanceId === candidate);
    return entry === undefined || compatibleEntries.includes(entry);
  });
  const selectedProviderEntry = selectedInstanceId
    ? compatibleEntries.find((entry) => entry.instanceId === selectedInstanceId && entry.enabled)
    : (resolveSelectableProviderInstanceEntry(
        compatibleEntries.filter((entry) => entry.driverKind === requestedDriverKind),
        undefined,
      ) ?? resolveSelectableProviderInstanceEntry(compatibleEntries, undefined));
  const unavailableProviderInstanceId = selectedProviderEntry
    ? undefined
    : (selectedInstanceId ?? (input.lockedProvider ? input.lockedInstanceId : requestedInstanceId));
  return {
    selectedProviderEntry,
    requestedDriverKind,
    lockedContinuationGroupKey,
    unavailableProviderInstanceId,
  };
}

export function getAntigravitySendBlockReason(
  provider:
    | Pick<ServerProvider, "driver" | "installed" | "auth" | "models" | "status">
    | null
    | undefined,
  model: string,
  resolve: MessageResolver = mSource,
): string | null {
  if (provider?.driver !== "antigravity") return null;
  if (isProviderCheckPending(provider)) {
    return resolve(msg`Checking ${{ name: "Antigravity" }}.`);
  }
  if (!provider.installed) {
    return resolve(msg("Install Antigravity in provider settings before sending."));
  }
  if (provider.auth.status === "unauthenticated") {
    return resolve(msg("Sign in to Antigravity in provider settings before sending."));
  }
  const slug = model.trim();
  if (slug.length === 0) return resolve(msg("Choose an Antigravity model before sending."));
  if (provider.auth.status === "unknown") return null;
  if (provider.models.length === 0) {
    return resolve(msg("Refresh Antigravity models in provider settings before sending."));
  }
  if (
    provider.status === "ready" &&
    slug !== ANTIGRAVITY_DEFAULT_MODEL &&
    !provider.models.some((entry) => entry.slug === slug || entry.aliases?.includes(slug))
  ) {
    return resolve(msg("That Antigravity model is no longer available. Choose another model."));
  }
  return null;
}

export function reconcileMountedTerminalThreadIds(input: {
  currentThreadIds: ReadonlyArray<string>;
  openThreadIds: ReadonlyArray<string>;
  activeThreadId: string | null;
  activeThreadTerminalOpen: boolean;
  maxHiddenThreadCount?: number;
}): string[] {
  const openThreadIdSet = new Set(input.openThreadIds);
  const hiddenThreadIds = input.currentThreadIds.filter(
    (threadId) => threadId !== input.activeThreadId && openThreadIdSet.has(threadId),
  );
  const maxHiddenThreadCount = Math.max(
    0,
    input.maxHiddenThreadCount ?? MAX_HIDDEN_MOUNTED_TERMINAL_THREADS,
  );
  const nextThreadIds =
    hiddenThreadIds.length > maxHiddenThreadCount
      ? hiddenThreadIds.slice(-maxHiddenThreadCount)
      : hiddenThreadIds;

  if (
    input.activeThreadId &&
    input.activeThreadTerminalOpen &&
    !nextThreadIds.includes(input.activeThreadId)
  ) {
    nextThreadIds.push(input.activeThreadId);
  }

  return nextThreadIds;
}

// Null identifies the project checkout when a launch or session is known.
export function resolveTerminalWorktreePath(input: {
  launchContext: { readonly worktreePath: string | null } | null;
  summary: { readonly worktreePath: string | null } | null;
  threadWorktreePath: string | null;
}): string | null {
  if (input.launchContext !== null) return input.launchContext.worktreePath;
  if (input.summary !== null) return input.summary.worktreePath;
  return input.threadWorktreePath;
}

export async function resolveFileAttachmentUrl(input: {
  attachment: ChatFileAttachment;
  environmentId: EnvironmentId;
  httpBaseUrl: string;
  createAssetUrl: (input: {
    environmentId: EnvironmentId;
    input: AssetCreateUrlInput;
  }) => Promise<AtomCommandResult<AssetCreateUrlResult, unknown>>;
}): Promise<string> {
  const { attachment } = input;
  const result = await input.createAssetUrl({
    environmentId: input.environmentId,
    input: {
      resource: {
        _tag: "attachment",
        attachmentId: attachment.id,
        fileName: attachment.name,
        mimeType: videoMimeType(attachment) ?? attachment.mimeType,
      },
    },
  });
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  const url = resolveAssetUrl(input.httpBaseUrl, result.value.relativeUrl);
  if (url === null)
    throw new Error(
      (await getMessages())(msg("The environment returned an invalid attachment URL.")),
    );
  return url;
}

export async function prepareRevertedMessageAttachments(input: {
  message: ChatMessage;
  environmentId: EnvironmentId;
  httpBaseUrl: string;
  createAssetUrl: Parameters<typeof resolveFileAttachmentUrl>[0]["createAssetUrl"];
}): Promise<File[]> {
  return Promise.all(
    (input.message.attachments ?? []).map(async (attachment) => {
      const m = await getMessages();
      if (attachment.type !== "image" && attachment.type !== "file") {
        throw new Error(m(msg("This message has an attachment that cannot be restored.")));
      }
      const result = await input.createAssetUrl({
        environmentId: input.environmentId,
        input: {
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: attachment.mimeType,
          },
        },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      const url = resolveAssetUrl(input.httpBaseUrl, result.value.relativeUrl);
      if (url === null)
        throw new Error(m(msg("The environment returned an invalid attachment URL.")));
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok)
        throw new Error(m(msg`Could not restore attachment: ${{ name: attachment.name }}`));
      const file = new File([await response.blob()], attachment.name, {
        type: attachment.mimeType,
      });
      if (attachment.type === "image") await readComposerImageBytes(file);
      return file;
    }),
  );
}

export function timelineHasEphemeralPreviewUrls(
  entries: ReadonlyArray<Pick<TimelineEntry, "kind"> & { message?: ChatMessage }>,
): boolean {
  return entries.some(
    (entry) =>
      entry.kind === "message" &&
      entry.message !== undefined &&
      collectUserMessageBlobPreviewUrls(entry.message).length > 0,
  );
}

function collectUserMessageBlobPreviewUrls(message: ChatMessage): string[] {
  if (message.role !== "user" || !message.attachments) {
    return [];
  }
  const previewUrls: string[] = [];
  for (const attachment of message.attachments) {
    if (
      !isImageAttachment(attachment) &&
      !(isFileAttachment(attachment) && isVideoAttachment(attachment))
    ) {
      continue;
    }
    if (!attachment.previewUrl || !attachment.previewUrl.startsWith("blob:")) continue;
    previewUrls.push(attachment.previewUrl);
  }
  return previewUrls;
}

export { resolveSendEnvMode } from "@supaterm/shared/projectSettings";

export function shouldRequireWorktreeBaseBranch(input: {
  shouldCreateWorktree: boolean;
  activeThreadBranch: string | null;
  refsSettled: boolean;
  environmentUnavailable: boolean;
}): boolean {
  return (
    input.shouldCreateWorktree &&
    !input.activeThreadBranch &&
    input.refsSettled &&
    !input.environmentUnavailable
  );
}

export function deriveComposerSendState(options: {
  prompt: string;
  imageCount: number;
  terminalContexts: ReadonlyArray<TerminalContextDraft>;
  elementContextCount?: number;
}): {
  trimmedPrompt: string;
  sendableTerminalContexts: TerminalContextDraft[];
  expiredTerminalContextCount: number;
  hasSendableContent: boolean;
} {
  const trimmedPrompt = stripInlineContextReferences(options.prompt).trim();
  const sendableTerminalContexts = filterTerminalContextsWithText(options.terminalContexts);
  const expiredTerminalContextCount =
    options.terminalContexts.length - sendableTerminalContexts.length;
  const elementContextCount = options.elementContextCount ?? 0;
  return {
    trimmedPrompt,
    sendableTerminalContexts,
    expiredTerminalContextCount,
    hasSendableContent:
      trimmedPrompt.length > 0 ||
      options.imageCount > 0 ||
      sendableTerminalContexts.length > 0 ||
      elementContextCount > 0,
  };
}

export function buildExpiredTerminalContextToastCopy(
  expiredTerminalContextCount: number,
  variant: "omitted" | "empty",
  resolve: MessageResolver = mSource,
): { title: string; description: string } {
  const count = Math.max(1, Math.floor(expiredTerminalContextCount));
  if (variant === "empty") {
    return {
      title: resolve(
        msg`${plural(
          { count },
          {
            "=1": "Expired terminal context won't be sent",
            other: "Expired terminal contexts won't be sent",
          },
        )}`,
      ),
      description: resolve(
        msg`${plural(
          { count },
          {
            "=1": "Remove it or re-add it to include terminal output.",
            other: "Remove them or re-add them to include terminal output.",
          },
        )}`,
      ),
    };
  }
  return {
    title: resolve(
      msg`${plural(
        { count },
        {
          "=1": "Expired terminal context omitted from message",
          other: "Expired terminal contexts omitted from message",
        },
      )}`,
    ),
    description: resolve(
      msg`${plural(
        { count },
        {
          "=1": "Re-add it if you want that terminal output included.",
          other: "Re-add them if you want that terminal output included.",
        },
      )}`,
    ),
  };
}

export function branchMismatchKey(
  threadId: string | null,
  mismatch: { threadBranch: string; currentBranch: string } | null,
): string | null {
  if (!threadId || !mismatch) {
    return null;
  }
  return `${threadId}:${mismatch.threadBranch}:${mismatch.currentBranch}`;
}

// Draft content is the intent signal — composer focus is useless here because
// ChatView autofocuses the composer on every thread open.
export function shouldShowBranchMismatchBanner(input: {
  hasMismatch: boolean;
  isDismissed: boolean;
  composerHasContent: boolean;
  wasShownForCurrentMismatch: boolean;
}): boolean {
  if (!input.hasMismatch || input.isDismissed) {
    return false;
  }
  return input.composerHasContent || input.wasShownForCurrentMismatch;
}

const sessionDismissedBranchMismatchKeys = new Set<string>();

export function dismissBranchMismatchForSession(key: string): void {
  sessionDismissedBranchMismatchKeys.add(key);
}

export function isBranchMismatchDismissedForSession(key: string | null): boolean {
  return key !== null && sessionDismissedBranchMismatchKeys.has(key);
}

// Git status for a checkout arrives after the composer paints, and the branch
// strip mounts on the assumption that a project is a Git repo. Without a
// memory, a non-Git project would mount the strip and drop it on every visit.
const sessionCheckoutIsRepo = new Map<string, boolean>();

function checkoutIsRepoKey(environmentId: EnvironmentId, cwd: string): string {
  return JSON.stringify([environmentId, cwd]);
}

export function rememberCheckoutIsRepo(
  environmentId: EnvironmentId,
  cwd: string,
  isRepo: boolean,
): void {
  sessionCheckoutIsRepo.set(checkoutIsRepoKey(environmentId, cwd), isRepo);
}

export function recallCheckoutIsRepo(
  environmentId: EnvironmentId,
  cwd: string | null,
): boolean | undefined {
  return cwd === null
    ? undefined
    : sessionCheckoutIsRepo.get(checkoutIsRepoKey(environmentId, cwd));
}

// Imported history has no session until its first prompt. Resolve its instance
// through the environment's provider catalog before locking to a driver.
export function deriveLockedProvider(input: {
  thread: Thread | null | undefined;
  selectedProvider: string | null;
  threadProvider: string | null;
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">>;
  supportsProviderSwitchingViaHandoff?: boolean;
}): ProviderDriverKind | null {
  if (input.supportsProviderSwitchingViaHandoff || !threadHasStarted(input.thread)) {
    return null;
  }
  const sessionProvider = input.thread?.runtime?.providerName ?? null;
  if (sessionProvider && isProviderDriverKind(sessionProvider)) {
    return sessionProvider;
  }
  // Preserve the existing lock while an instance is missing from the catalog;
  // a started thread must not silently fall back to a different driver.
  const threadProvider =
    input.providers.find((provider) => provider.instanceId === input.threadProvider)?.driver ??
    input.threadProvider;
  const selectedProvider =
    input.providers.find((provider) => provider.instanceId === input.selectedProvider)?.driver ??
    input.selectedProvider;
  const narrowedThreadProvider =
    threadProvider && isProviderDriverKind(threadProvider) ? threadProvider : null;
  const narrowedSelectedProvider =
    selectedProvider && isProviderDriverKind(selectedProvider) ? selectedProvider : null;
  return narrowedThreadProvider ?? narrowedSelectedProvider ?? null;
}

export function getStartedThreadModelChangeBlockReason(
  input: {
    hasStartedSession: boolean;
    supportsProviderSwitchingViaHandoff?: boolean;
    currentModelSelection: ModelSelection;
    currentProviderInstanceId?: ModelSelection["instanceId"] | null | undefined;
    nextModelSelection: ModelSelection;
  },
  resolve: MessageResolver = mSource,
): { title: string; description: string } | null {
  if (!input.hasStartedSession) {
    return null;
  }
  const currentModelSelection = {
    ...input.currentModelSelection,
    instanceId: input.currentProviderInstanceId ?? input.currentModelSelection.instanceId,
  };
  if (
    currentModelSelection.instanceId === input.nextModelSelection.instanceId ||
    input.supportsProviderSwitchingViaHandoff === true
  ) {
    return null;
  }
  return {
    title: resolve(msg("Start a new chat to switch providers")),
    description: resolve(
      msg("This thread does not support switching providers after it has started."),
    ),
  };
}

export async function waitForRevertedMessage(
  threadRef: ScopedThreadRef,
  turnCount: number,
  requestId: CommandId,
  revert: () => Promise<void>,
  timeoutMs = 120_000,
): Promise<ReadonlyArray<string>> {
  const threadAtom = environmentThreadDetails.stateAtom(threadRef);
  const readProjection = () => Option.getOrNull(appAtomRegistry.get(threadAtom).data);
  const initial = readProjection();
  const providerThreadId = initial?.thread.activeProviderThreadId;
  const initialProviderThread = initial?.providerThreads.find(
    (providerThread) => providerThread.id === providerThreadId,
  );
  const initialProviderThreadIds = new Set(initial?.providerThreads.map((thread) => thread.id));
  // Paging can omit the source run. Rollback commits the entire settled suffix atomically.
  const witness = initial?.runs.reduce<(typeof initial.runs)[number] | undefined>((latest, run) => {
    if (
      run.ordinal <= turnCount ||
      (run.status !== "completed" &&
        run.status !== "interrupted" &&
        run.status !== "failed" &&
        run.status !== "cancelled")
    )
      return latest;
    return latest === undefined || run.ordinal > latest.ordinal ? run : latest;
  }, undefined);
  if (witness === undefined) {
    throw new Error(
      (await getMessages())(msg("The thread has changed. Select a message to rewind again.")),
    );
  }
  return new Promise<ReadonlyArray<string>>((resolve, reject) => {
    let settled = false;
    let accepted = false;
    let unsubscribe = () => {};
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      if (timeout !== undefined) globalThis.clearTimeout(timeout);
      unsubscribe();
      if (error !== undefined) return reject(error);
      const unrestored = readProjection()?.thread.rollbackUnrestored;
      resolve(unrestored?.requestId === requestId ? unrestored.repositories : []);
    };
    const inspect = () => {
      const thread = readProjection();
      if (!thread) return;
      const failure = thread.thread.rollbackFailure;
      if (failure?.requestId === requestId) {
        finish(new Error(failure.message));
        return;
      }
      if (
        accepted &&
        thread.providerThreads.some(
          (providerThread) =>
            (providerThread.id === providerThreadId ||
              // Claude resets to a fresh root session when rewinding to thread start.
              ((turnCount === 0 || initialProviderThread?.firstRunOrdinal === turnCount + 1) &&
                providerThread.ownerNodeId === null &&
                providerThread.appThreadId === initial?.thread.id &&
                providerThread.providerInstanceId === initialProviderThread?.providerInstanceId &&
                !initialProviderThreadIds.has(providerThread.id))) &&
            providerThread.lastRunOrdinal === (turnCount === 0 ? null : turnCount),
        ) &&
        thread.runs.some((run) => run.id === witness.id && run.status === "rolled_back")
      )
        finish();
    };
    unsubscribe = appAtomRegistry.subscribe(threadAtom, inspect);
    timeout = globalThis.setTimeout(() => {
      finish(translatableError(msg("Timed out waiting for the thread to rewind.")));
    }, timeoutMs);
    Promise.resolve()
      .then(revert)
      .then(() => {
        accepted = true;
        inspect();
      }, finish);
  });
}

/** Projection messages can precede visible turn items by one event; evict optimistic rows only when
 * visible. */
export function deriveCommittedServerUserMessageIds(
  visibleTurnItems: ReadonlyArray<ThreadStructureRow>,
): ReadonlySet<ChatMessage["id"]> {
  return new Set(
    visibleTurnItems.flatMap((row) =>
      row.item.type === "user_message" ? [row.item.messageId] : [],
    ),
  );
}

/**
 * The server checks the full history, but the first page of an
 * agent-started thread or a long turn can hold no user message.
 */
export function hasCompactableConversation(input: {
  readonly visibleTurnItems: ReadonlyArray<ThreadStructureRow>;
  readonly hasMoreHistory: boolean;
  readonly latestUserMessageAt: string | null;
}): boolean {
  return (
    input.visibleTurnItems.some(
      ({ item }) =>
        item.type === "user_message" &&
        (item.text.trim().toLowerCase() !== "/compact" || item.attachments.length > 0),
    ) ||
    (input.hasMoreHistory && input.latestUserMessageAt !== null)
  );
}

export function hasServerAcknowledgedLocalDispatch(input: {
  localDispatch: LocalDispatchSnapshot | null;
  phase: SessionPhase;
  latestRun: Thread["latestRun"] | null;
  latestUserMessageId?: ChatMessage["id"] | null;
  runtime: Thread["runtime"] | null;
  hasPendingApproval: boolean;
  hasPendingUserInput: boolean;
  threadError: string | null | undefined;
}): boolean {
  if (!input.localDispatch) {
    return false;
  }
  if (input.hasPendingApproval || input.hasPendingUserInput || Boolean(input.threadError)) {
    return true;
  }
  const latestUserMessageChanged =
    input.localDispatch.latestUserMessageId !== (input.latestUserMessageId ?? null);
  if (input.phase === "connecting" || derivePhase(input.runtime ?? null) === "connecting") {
    // A message queued behind other work, such as an idle compaction the shell hides, has landed.
    return input.runtime?.status === "queued" && latestUserMessageChanged;
  }

  const latestRun = input.latestRun ?? null;
  const runtime = input.runtime ?? null;
  const latestRunChanged =
    input.localDispatch.latestRunId !== (latestRun?.runId ?? null) ||
    input.localDispatch.latestRunRequestedAt !== (latestRun?.requestedAt ?? null) ||
    input.localDispatch.latestRunStartedAt !== (latestRun?.startedAt ?? null) ||
    input.localDispatch.latestRunCompletedAt !== (latestRun?.completedAt ?? null);

  if (input.phase === "running") {
    if (latestUserMessageChanged) {
      return true;
    }
    if (!latestRunChanged) {
      return false;
    }
    if (latestRun?.startedAt === null || latestRun === null) {
      return false;
    }
    if (
      runtime?.activeRunId !== null &&
      runtime?.activeRunId !== undefined &&
      latestRun?.runId !== runtime.activeRunId
    ) {
      return false;
    }
    return true;
  }

  return (
    latestRunChanged ||
    input.localDispatch.runtimeStatus !== (runtime?.status ?? null) ||
    input.localDispatch.runtimeUpdatedAt !== (runtime?.updatedAt ?? null)
  );
}

// Window return puts the caret in the composer unless focus or a selection is deliberate. A focused button or a
// clicked row yields, as do the composer banners' scrolling boxes and a click in those of the conversation or thread
// details, or in approval text, which keep focus only when reached by keyboard. The selection menu counts as
// deliberate: Cite's shortcut moves focus there from an HTML preview's frame until key-up.
export function shouldRefocusComposerOnWindowFocus(
  activeElement: (Element & { isContentEditable?: boolean }) | null,
  selection: Pick<Selection, "isCollapsed"> | null,
): boolean {
  if (selection !== null && !selection.isCollapsed) return false;
  if (activeElement === null || activeElement.tagName === "BODY") return true;
  if (
    activeElement.tagName === "INPUT" ||
    activeElement.tagName === "TEXTAREA" ||
    activeElement.tagName === "SELECT" ||
    activeElement.tagName === "IFRAME" ||
    activeElement.tagName === "WEBVIEW" ||
    activeElement.isContentEditable === true ||
    activeElement.getAttribute("role") === "textbox" ||
    // The file editor's caret is in a shadow root, so only its host is the active element.
    (activeElement.shadowRoot !== null && isEditableFocused(activeElement))
  ) {
    return false;
  }
  return (
    activeElement.closest(
      '[data-workspace-keyboard-focus], [data-sidebar-row]:focus-visible, [data-selection-action], [role="dialog"], [role="alertdialog"], [role="application"], [role="menu"], [role="listbox"], [data-slot$="-popup"], [data-terminal-owner], [aria-keyshortcuts]:not([data-thread-details-card] *, [data-slot="composer-banner"] *), [aria-keyshortcuts]:focus-visible, [data-assistant-selection-menu]',
    ) === null
  );
}

export { isThreadWokeUnseen } from "@supaterm/client-runtime/state/thread-snooze";

/**
 * Adds a directly sent preview annotation to the composer's images and
 * annotations. Its screenshot rides along only while the turn has room for
 * another attachment; over the cap the server rejects the whole turn.
 */
export function mergeDirectPreviewAnnotation(input: {
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly fileCount: number;
  readonly previewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
  readonly direct:
    | {
        readonly annotation: PreviewAnnotationPayload;
        readonly image: ComposerImageAttachment | null;
      }
    | undefined;
}): {
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly previewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
} {
  const { direct } = input;
  if (!direct) return { images: input.images, previewAnnotations: input.previewAnnotations };
  const imageAlreadyAttached =
    direct.image !== null && input.images.some((image) => image.id === direct.image?.id);
  const imageAppended =
    direct.image !== null &&
    !imageAlreadyAttached &&
    input.images.length + input.fileCount < PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
  const images = direct.image && imageAppended ? [...input.images, direct.image] : input.images;
  const previewAnnotations = input.previewAnnotations.some(
    (annotation) => annotation.id === direct.annotation.id,
  )
    ? input.previewAnnotations
    : [
        ...input.previewAnnotations,
        {
          ...direct.annotation,
          // Claim an attached crop only when the screenshot really rides
          // along; a cap-dropped image must not produce a lying prompt.
          screenshot:
            direct.annotation.screenshot && (imageAppended || imageAlreadyAttached)
              ? { ...direct.annotation.screenshot, dataUrl: "" }
              : null,
        },
      ];
  return { images, previewAnnotations };
}

export function formatOutgoingPrompt(params: {
  provider: ProviderDriverKind;
  model: string | null;
  models: ReadonlyArray<ServerProvider["models"][number]>;
  effort: string | null;
  text: string;
}): string {
  const caps = getProviderModelCapabilities(params.models, params.model, params.provider);
  const promptEffort = resolvePromptInjectedEffort(caps, params.effort);
  return applyClaudePromptEffortPrefix(params.text, promptEffort);
}

// Errors surface through two maps (draft-keyed and thread-keyed) whose entries
// can race around promotion, so each write carries its time to let the latest
// one win when they collide.
export type LocalThreadErrorEntry = {
  readonly message: string | null;
  readonly at: number;
};

export function chatActionErrorMessage(error: unknown, resolve: MessageResolver = mSource): string {
  return error instanceof Error ? error.message : resolve(msg("An error occurred."));
}

/** A local copy of the runtime's error shares the runtime's key, so one dismissal covers both. */
function threadErrorIsServerRuntime(input: {
  readonly isServerThread: boolean;
  readonly localServerError: string | null;
  readonly runtimeError: string | null;
}): boolean {
  return (
    input.isServerThread &&
    (input.localServerError === null || input.localServerError === input.runtimeError)
  );
}

// Only server runtime errors get a session dismissal: they persist in projections across
// remounts. Local and draft errors are cleared on dismiss, so a repeat shows again.
export function resolveThreadErrorBanner(input: {
  readonly isServerThread: boolean;
  readonly localServerError: string | null;
  readonly localDraftError: string | null;
  readonly runtimeError: string | null;
  readonly runtimeErrorSource: string | null;
}): {
  readonly threadError: string | null;
  readonly sessionDismissal: {
    readonly error: string;
    readonly source: string | null;
  } | null;
} {
  const threadError = input.isServerThread
    ? (input.localServerError ?? input.runtimeError ?? null)
    : input.localDraftError;
  if (
    threadError === null ||
    !threadErrorIsServerRuntime({
      isServerThread: input.isServerThread,
      localServerError: input.localServerError,
      runtimeError: input.runtimeError,
    })
  ) {
    return { threadError, sessionDismissal: null };
  }
  return {
    threadError,
    sessionDismissal: {
      error: threadError,
      source: input.runtimeErrorSource,
    },
  };
}

export function releaseChatTimelineAnchor<T extends { readonly messageId: MessageId | null }>(
  current: T,
): T {
  return current.messageId === null ? current : { ...current, messageId: null };
}

// The factories below build functions ChatView calls during render, or hands
// to ChatComposer, which can call them after an await. They live outside the
// component so each closure keeps only its inputs, not a whole render scope
// (see useStableCallback), while still acting on the render that made them.

/** Records a thread error in local state, keyed by the route the making render saw. */
export function makeThreadErrorSetter(input: {
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadKey: string;
  readonly draftId: DraftId | null;
  readonly serverThreadRef: ScopedThreadRef | null;
  readonly setLocalServerErrorsByThreadKey: (
    update: SetStateAction<Record<string, LocalThreadErrorEntry>>,
  ) => void;
  readonly setLocalDraftErrorsByDraftId: (
    update: SetStateAction<Record<string, LocalThreadErrorEntry>>,
  ) => void;
}) {
  return (targetThreadId: ThreadId | null, error: string | null) => {
    if (!targetThreadId) return;
    const nextError = sanitizeThreadErrorMessage(error);
    const nextEntry: LocalThreadErrorEntry = { message: nextError, at: Date.now() };
    const { routeThreadRef, serverThreadRef } = input;
    if (
      serverThreadRef &&
      targetThreadId === routeThreadRef.threadId &&
      serverThreadRef.environmentId === routeThreadRef.environmentId &&
      serverThreadRef.threadId === targetThreadId
    ) {
      input.setLocalServerErrorsByThreadKey((existing) => {
        if ((existing[input.routeThreadKey]?.message ?? null) === nextError) {
          return existing;
        }
        return { ...existing, [input.routeThreadKey]: nextEntry };
      });
      return;
    }
    const localDraftErrorKey = input.draftId ?? targetThreadId;
    input.setLocalDraftErrorsByDraftId((existing) => {
      if ((existing[localDraftErrorKey]?.message ?? null) === nextError) {
        return existing;
      }
      return { ...existing, [localDraftErrorKey]: nextEntry };
    });
  };
}

/**
 * Why the model picker should disable a model, or null when it can be chosen. An empty model asks
 * about the whole provider, which has a reason here only while it waits for the worktree.
 */
export function makeModelDisabledReason(
  context: Omit<
    Parameters<typeof getStartedThreadModelChangeBlockReason>[0],
    "nextModelSelection"
  > | null,
  resolve: MessageResolver = mSource,
  awaitingWorktree: ReadonlyArray<ServerProvider> = [],
) {
  return (instanceId: ProviderInstanceId, model: string): string | null => {
    if (!context) return null;
    const reason = getStartedThreadModelChangeBlockReason(
      { ...context, nextModelSelection: { instanceId, model } },
      resolve,
    );
    const waiting = awaitingWorktree.find((provider) => provider.instanceId === instanceId);
    if (reason && waiting) {
      const provider = resolveProviderInstanceDisplayName(waiting);
      return resolve(msg`${{ provider }} is available once the thread's worktree is set up.`);
    }
    return reason && model
      ? resolve(msg`${{ reason: reason.description }} Start a new thread to use this model.`)
      : null;
  };
}

/** Derived from the persisted run phase, so a starting run still reads as work after a reload. */
export function deriveTimelineWorking(input: {
  readonly phase: SessionPhase;
  readonly isCompacting: boolean;
  readonly runlessWorkStartedAt: string | null;
}): boolean {
  return (
    input.phase === "connecting" ||
    input.phase === "running" ||
    input.isCompacting ||
    input.runlessWorkStartedAt !== null
  );
}

/**
 * A thread shell built from its loaded detail, for direct links that hydrate the detail first.
 * `updatedAt` and `lastVisitedAt` are passed live: the thread structure leaves them out.
 */
export function presentThreadShellFromProjection(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  projection: ThreadOutline,
  live: {
    readonly updatedAt: ThreadProjection["updatedAt"];
    readonly lastVisitedAt: ThreadProjection["thread"]["lastVisitedAt"];
    readonly latestRun: ThreadRunSummary | null;
    readonly runtime: ThreadStructureRuntime | null;
    readonly itemCount: number;
    readonly visibleItemCount: number;
  },
) {
  const { updatedAt, lastVisitedAt, latestRun } = live;
  const runtime =
    live.runtime === null ? null : { ...live.runtime, updatedAt: DateTime.formatIso(updatedAt) };
  const pendingRuntimeRequest =
    projection.runtimeRequests.findLast((request) => request.status === "pending") ?? null;
  // Direct links can hydrate detail before the thread enters the shell index.
  return {
    ...presentThreadShell(environmentId, {
      ...projection.thread,
      lastVisitedAt,
      latestRunId: latestRun?.runId ?? null,
      activeRunId: runtime?.activeRunId ?? null,
      status: runtime?.status ?? "idle",
      pendingRuntimeRequest,
      latestVisibleMessage: null,
      latestUserMessageAt:
        projection.messages.findLast((message) => message.role === "user")?.updatedAt ?? null,
      providerInstanceHistory: [
        ...new Set(
          projection.providerThreads
            .filter((thread) => thread.appThreadId === threadId && thread.ownerNodeId === null)
            .map((thread) => thread.providerInstanceId),
        ),
      ],
      goal:
        projection.providerThreads.find(
          (thread) => thread.id === projection.thread.activeProviderThreadId,
        )?.goal ?? null,
      itemCount: live.itemCount,
      visibleItemCount: live.visibleItemCount,
      updatedAt,
    }),
    latestRun,
    runtime,
  };
}

export function hasThreadStartCheckpoint(
  projection: ThreadStructure | null,
  hasMoreHistory: boolean,
) {
  if (!projection || !findRevertCheckpoint(projection, 0)) return false;
  // The current fork's marker separates the paged parent prefix from all local runs.
  return (
    !hasMoreHistory ||
    projection.visibleTurnItems.some(
      (row) =>
        row.visibility === "synthetic" &&
        row.item.type === "fork" &&
        row.item.targetThreadId === projection.thread.id,
    )
  );
}

/** A visible predecessor pins a rewind through its provider turn or the first destination handoff. */
export function deriveAvailableRevertTurnCounts(projection: ThreadOutline | null) {
  const available = new Map<RunId | null, number>();
  const providerThread = projection?.providerThreads.find(
    (candidate) => candidate.id === projection.thread.activeProviderThreadId,
  );
  if (
    !providerThread?.providerSessionId ||
    providerThread.providerInstanceId !== projection?.thread.modelSelection.instanceId
  )
    return available;
  available.set(null, 0);
  const captured = new Set(
    projection.checkpoints.flatMap((checkpoint) =>
      checkpoint.runId !== null &&
      checkpoint.appRunOrdinal !== null &&
      checkpoint.status !== "stale"
        ? [checkpoint.runId]
        : [],
    ),
  );
  const attemptsById = new Map(projection.attempts.map((attempt) => [attempt.id, attempt]));
  const providerTurnsById = new Map<
    OrchestrationV2ProviderTurn["id"],
    OrchestrationV2ProviderTurn
  >();
  const latestTurnByAttempt = new Map<RunAttemptId, OrchestrationV2ProviderTurn>();
  for (const turn of projection.providerTurns) {
    providerTurnsById.set(turn.id, turn);
    if (turn.runAttemptId === null) continue;
    const latest = latestTurnByAttempt.get(turn.runAttemptId);
    if (latest === undefined || turn.ordinal > latest.ordinal) {
      latestTurnByAttempt.set(turn.runAttemptId, turn);
    }
  }
  for (const run of projection.runs) {
    if (
      providerThread.firstRunOrdinal === run.ordinal + 1 &&
      findProviderHandoffAtRewindBoundary(providerThread, run, projection.contextHandoffs)?.delivery
        ?.status === "inline" &&
      findRevertCheckpoint(projection, run.ordinal)?.conversationOnly
    ) {
      available.set(run.id, run.ordinal);
    }
    // A provider that rewinds its own thread leaves checkpoints without a snapshot as they are.
    if (run.status === "rolled_back") continue;
    if (run.activeAttemptId === null || !captured.has(run.id)) continue;
    const attempt = attemptsById.get(run.activeAttemptId);
    const providerTurn =
      latestTurnByAttempt.get(run.activeAttemptId) ??
      (attempt?.providerTurnId == null ? undefined : providerTurnsById.get(attempt.providerTurnId));
    // A ready file checkpoint alone cannot restore the provider conversation.
    if (providerTurn?.providerThreadId === providerThread.id) available.set(run.id, run.ordinal);
  }
  return available;
}

/** What the composer held when the user pressed send, after a direct annotation merged in. */
export interface ComposerSendContents {
  readonly prompt: string;
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly files: ReadonlyArray<ComposerFileAttachment>;
  readonly terminalContexts: ReadonlyArray<TerminalContextDraft>;
  readonly sendableTerminalContexts: ReadonlyArray<TerminalContextDraft>;
  readonly previewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
  readonly reviewComments: ReadonlyArray<ReviewCommentContext>;
  readonly referenceContexts: ReadonlyArray<ReferenceContextRecord>;
  /** The response the message replies to. `prompt` already leads with its reference. */
  readonly replyTo: ResponseContextRecord | null;
}

/**
 * Copies the composer contents a send dispatches. Terminal contexts that lost
 * their text are dropped from both the contexts and the prompt's inline references.
 */
export function snapshotComposerSend(contents: ComposerSendContents) {
  const images = [...contents.images];
  const files = [...contents.files];
  const terminalContexts = [...contents.sendableTerminalContexts];
  return {
    images,
    files,
    attachments: [...images, ...files],
    terminalContexts,
    previewAnnotations: [...contents.previewAnnotations],
    reviewComments: [...contents.reviewComments],
    referenceContexts: [...contents.referenceContexts],
    replyTo: contents.replyTo,
    messageText: trimMessageText(
      contents.terminalContexts
        .filter((context) => !terminalContexts.includes(context))
        .reduce(
          (text, context) =>
            removeInlineContextReference(text, terminalContextReference(context).contextId).prompt,
          contents.prompt,
        ),
    ),
  };
}

export type ComposerSendSnapshot = ReturnType<typeof snapshotComposerSend>;

/** A turn that starts a new provider session cannot steer into or restart the running one. */
export function freshTurnDispatchMode(dispatchMode: ComposerDispatchMode, freshContext: boolean) {
  return freshContext && (dispatchMode === "steer" || dispatchMode === "restart")
    ? "queue"
    : dispatchMode;
}

/**
 * How a composer send dispatches: whether a new draft gets a worktree, and whether the
 * message waits behind other work. Only a local draft can create a worktree, and a missing
 * base branch blocks it only once the branch list has loaded.
 */
export function planComposerTurn(input: {
  readonly sendQueuesBehindSetup: boolean;
  readonly isLocalDraftThread: boolean;
  readonly sendEnvMode: DraftThreadEnvMode;
  readonly worktreePath: string | null;
  readonly activeThreadBranch: string | null;
  /** False for a plain folder that tracks repositories: each starts from its own default branch. */
  readonly projectIsGitRepo: boolean | undefined;
  /** For such a plain folder: the branch its repositories start from where they have it. */
  readonly plainProjectBaseBranch?: string | undefined;
  /** The server launches a No project worktree request at its root, so it needs no base. */
  readonly isScratchProject: boolean;
  readonly worktreeBaseRefsSettled: boolean;
  readonly environmentUnavailable: boolean;
  readonly phase: SessionPhase;
  readonly dispatchMode: ComposerDispatchMode;
  /** The turn starts a new provider session, so it cannot steer into the running one. */
  readonly freshContext: boolean;
  /** The server holds a steer sent during setup until the turn runs; older servers reject it. */
  readonly deferredSteering: boolean;
}) {
  const shouldCreateWorktree =
    input.isLocalDraftThread && input.sendEnvMode === "worktree" && !input.worktreePath;
  const dispatchMode = freshTurnDispatchMode(input.dispatchMode, input.freshContext);
  return {
    shouldCreateWorktree,
    missingWorktreeBaseBranch: shouldRequireWorktreeBaseBranch({
      shouldCreateWorktree:
        shouldCreateWorktree && !input.isScratchProject && input.projectIsGitRepo === true,
      activeThreadBranch: input.activeThreadBranch,
      refsSettled: input.worktreeBaseRefsSettled,
      environmentUnavailable: input.environmentUnavailable,
    }),
    // Omit the base while repository detection is pending. `HEAD` uses each repository’s default branch.
    baseBranchForWorktree: !shouldCreateWorktree
      ? null
      : input.projectIsGitRepo === false
        ? input.plainProjectBaseBranch || "HEAD"
        : (input.activeThreadBranch ??
          (input.projectIsGitRepo === undefined && !input.isScratchProject ? undefined : null)),
    turnDispatchMode: outboxDispatchMode({
      dispatchMode,
      setupRunning: input.sendQueuesBehindSetup,
      deferredSteering: input.deferredSteering,
    }),
    shouldQueueBehindActiveRun:
      input.sendQueuesBehindSetup ||
      ((input.phase === "running" || input.phase === "connecting") && dispatchMode === "queue"),
  };
}

export function deriveComposerSendTitle(
  snapshot: ComposerSendSnapshot,
  resolve: MessageResolver = mSource,
) {
  const terminalLabels = terminalContextDisplayLabels(snapshot.terminalContexts, resolve);
  const text = replaceComposerContextReferences(snapshot.messageText, (reference) => {
    const label = terminalLabels.get(reference.contextId);
    return reference.kind === "terminal" && label !== undefined
      ? formatInlineContextReference({ ...reference, label })
      : reference.source;
  });
  const reviewComment = snapshot.reviewComments[0];
  const previewAnnotation = snapshot.previewAnnotations[0];
  const fallbackLabels = [
    terminalLabels.values().next().value,
    reviewComment
      ? resolve(
          msg({
            context: "title seed for a new thread started from a review comment",
          })`Review: ${{ label: reviewCommentContextLabel(reviewComment, resolve) }}`,
        )
      : undefined,
    previewAnnotation ? previewAnnotationContextLabel(previewAnnotation, resolve) : undefined,
  ];
  return deriveThreadTitleSeed(
    { text, attachments: snapshot.attachments, fallbackLabels },
    resolve,
  );
}

/** An imported native session is bound before it has messages or runs, and its cwd is fixed. */
export function isThreadEnvironmentLocked(input: {
  readonly messageCount: number;
  readonly hasRuntime: boolean;
  readonly activeProviderThreadId: ProviderThreadId | null;
}): boolean {
  return input.messageCount > 0 || input.hasRuntime || input.activeProviderThreadId !== null;
}
