import {
  backgroundWorkHoldsCompletion,
  turnItemUpdateCanEndBackgroundWork,
} from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import { doneProjectScript } from "@supaterm/shared/projectScripts";
import { resolveProjectSettings } from "@supaterm/shared/projectSettings";
import { visibleThreadPullRequests } from "@supaterm/shared/threadPullRequests";
import { CommandId, type RunId, type ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  isDelegatedAppThread,
  isOrchestrationV2WorkActive,
  isOrchestrationV2RunSettled,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadShellSnapshot,
} from "@supaterm/contracts/orchestrationV2";
import type { ThreadPullRequestSnapshot } from "@supaterm/contracts/threadPullRequest";
import { makeDrainableWorker } from "@supaterm/shared/DrainableWorker";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";

import * as GitManager from "../git/GitManager.ts";
import * as ProjectActions from "../project/ProjectActions.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { forkParked } from "../serverActivation.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { makeForegroundWorkTracker } from "./foregroundWork.ts";
import * as ProjectStore from "./ProjectStore.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import {
  legacyThreadPullRequestKey,
  resolveThreadPullRequestChains,
  threadPullRequestKeysEqual,
  threadPullRequestKeyOf,
} from "../sourceControl/threadPullRequests.ts";
import { makeNoPullRequestRechecks } from "./noPullRequestRechecks.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as PendingDoneScripts from "./PendingDoneScripts.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { QUIET_AFTER_MS, QUIET_SYNC_INTERVAL_MS } from "./PullRequestSyncReactor.ts";

type DonePullRequest = Pick<ThreadPullRequestSnapshot, "state" | "closedAt" | "mergedAt"> & {
  readonly key?: string;
  readonly explicitlyLinked?: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1_000;
const DONE_SCRIPT_SLOT_TIMEOUT = "5 minutes";

function toMillis(value: DateTime.Utc | null | undefined): number | null {
  return value == null ? null : DateTime.toEpochMillis(value);
}

function latestMillis(values: ReadonlyArray<number | null>): number | null {
  let latest: number | null = null;
  for (const value of values) {
    if (value === null) continue;
    if (latest === null || value > latest) latest = value;
  }
  return latest;
}

function threadActivityAtMs(thread: ProjectionStore.ProjectionDoneCandidate): number {
  return (
    latestMillis([
      toMillis(thread.latestUserMessageAt),
      toMillis(thread.latestRunRequestedAt),
      toMillis(thread.latestRunStartedAt),
      toMillis(thread.latestRunCompletedAt),
    ]) ?? DateTime.toEpochMillis(thread.createdAt)
  );
}

function pullRequestMatchesProject(
  pullRequest: GitManager.GitBranchPullRequest,
  project: {
    readonly repositoryIdentity?: { readonly canonicalKey: string } | null | undefined;
  },
): boolean {
  return (
    pullRequest.repositoryKey !== null &&
    project.repositoryIdentity != null &&
    sourceControlDefinitions.canonicalRepositoryKey(pullRequest.repositoryKey) ===
      sourceControlDefinitions.canonicalRepositoryKey(project.repositoryIdentity.canonicalKey)
  );
}

function branchPullRequestKey(pullRequest: GitManager.GitBranchPullRequest): string | null {
  const parsed = sourceControlDefinitions.parseChangeRequestUrl(pullRequest.url)?.link;
  if (parsed !== undefined && parsed.number === pullRequest.number) {
    return threadPullRequestKeyOf(parsed);
  }
  const separator = pullRequest.repositoryKey?.indexOf("/") ?? -1;
  if (pullRequest.repositoryKey == null || separator <= 0) return null;
  return threadPullRequestKeyOf({
    host: pullRequest.repositoryKey.slice(0, separator),
    repository: pullRequest.repositoryKey.slice(separator + 1),
    number: pullRequest.number,
  });
}

const branchDoneResult = <E, R>(
  pullRequest: GitManager.GitBranchPullRequest | null,
  explicitlyLinked: Effect.Effect<ReadonlySet<string>, E, R>,
): Effect.Effect<DonePullRequest | null, E, R> => {
  if (pullRequest === null || pullRequest.state === "open") return Effect.succeed(pullRequest);
  const key = branchPullRequestKey(pullRequest);
  if (key === null) return Effect.succeed(pullRequest);
  return Effect.map(explicitlyLinked, (linked) => ({
    ...pullRequest,
    key,
    explicitlyLinked: linked.has(key),
  }));
};

type DonePullRequestLink = NonNullable<
  ProjectionStore.ProjectionDoneCandidate["pullRequests"]
>[number];

function terminalTimeMs(value: string | null | undefined): number {
  if (value == null) return Number.NEGATIVE_INFINITY;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? Number.NEGATIVE_INFINITY : timestamp;
}

function linkTerminalAtMs({ snapshot }: DonePullRequestLink): number {
  return terminalTimeMs(snapshot?.state === "merged" ? snapshot.mergedAt : snapshot?.closedAt);
}

function donePullRequestLinks(
  links: ReadonlyArray<DonePullRequestLink>,
): ReadonlyArray<DonePullRequestLink> {
  return visibleThreadPullRequests(links).filter((link) => {
    if (link.snapshot === null || link.snapshot.state === "open") return true;
    const linkedAtMs = Date.parse(link.linkedAt);
    return Number.isNaN(linkedAtMs) || linkTerminalAtMs(link) >= linkedAtMs;
  });
}

// Agents also link PRs they handle from another checkout. A branch name alone
// can match a different repository or a fork.
function threadOwnsPullRequest(
  thread: ProjectionStore.ProjectionDoneCandidate,
  branchLink?: DonePullRequestLink,
) {
  const branch = thread.branchPullRequest && legacyThreadPullRequestKey(thread.branchPullRequest);
  return (link: DonePullRequestLink) =>
    link === branchLink ||
    link.source === "created" ||
    link.source === "manual" ||
    link.reviewTarget === true ||
    (link.snapshot?.state === "merged" &&
      thread.markDoneOnMerge?.[threadPullRequestKeyOf(link)] === true) ||
    (branch != null && threadPullRequestKeysEqual(link, branch));
}

function latestOwnedPullRequest(
  thread: ProjectionStore.ProjectionDoneCandidate,
  links: ReadonlyArray<DonePullRequestLink>,
  branchLink: DonePullRequestLink | undefined,
) {
  const owns = threadOwnsPullRequest(thread, branchLink);
  if (!links.some(owns)) return null;
  const candidates = links.every(owns)
    ? links
    : resolveThreadPullRequestChains(links).flatMap(({ layers }) =>
        layers.some(owns) ? layers : [],
      );
  const latest = candidates.reduce((current, candidate) =>
    linkTerminalAtMs(candidate) > linkTerminalAtMs(current) ? candidate : current,
  );
  return latest.snapshot && { ...latest.snapshot, key: threadPullRequestKeyOf(latest) };
}

function needsPullRequestLookup(thread: ProjectionStore.ProjectionDoneCandidate): boolean {
  const links = visibleThreadPullRequests(thread.pullRequests ?? []);
  if (links.length === 0) return true;
  // Never look up a legacy link again after the link-time check excluded it.
  if (thread.linkedPullRequest != null) return false;
  const owns = threadOwnsPullRequest(thread);
  return links.every(
    (link) => link.snapshot !== null && link.snapshot.state !== "open" && !owns(link),
  );
}

/**
 * Absolute age bounds client clock skew in both directions and stops stale
 * pre-adoption data from blocking the thread forever.
 */
export function threadHasQueuedTurnStart(
  thread: Pick<
    OrchestrationV2ThreadShell,
    | "latestUserMessageAt"
    | "latestRunRequestedAt"
    | "latestRunStartedAt"
    | "latestRunCompletedAt"
    | "latestRunId"
    | "status"
  >,
  nowMs: number,
): boolean {
  const messageAtMs = toMillis(thread.latestUserMessageAt);
  if (messageAtMs === null || thread.status === "failed") return false;
  const age = nowMs - messageAtMs;
  if (Number.isNaN(age) || Math.abs(age) > Orchestrator.QUEUED_TURN_START_GRACE_MS) return false;
  if (thread.latestRunId === null) return true;
  return [
    toMillis(thread.latestRunRequestedAt),
    toMillis(thread.latestRunStartedAt),
    toMillis(thread.latestRunCompletedAt),
  ].every((value) => value === null || value < messageAtMs);
}

/**
 * A merged or closed pull request marks the thread done unless the user wrote to
 * it afterwards. Runs that background work, a PR watch, or another agent
 * started do not count, so they cannot hold a merged thread open.
 */
function pullRequestMarksDone(
  thread: Pick<
    ProjectionStore.ProjectionDoneCandidate,
    "createdAt" | "latestResumingMessageAt" | "doneOverride" | "snoozedAt" | "markDoneOnMerge"
  >,
  pullRequest: DonePullRequest,
  autoMarkDoneOnMerge: boolean,
): boolean {
  if (pullRequest.state === "open") return false;
  if (pullRequest.state === "merged") {
    if (!autoMarkDoneOnMerge) return false;
    if (pullRequest.key !== undefined && thread.markDoneOnMerge?.[pullRequest.key] === false)
      return false;
  }
  const terminalAt = pullRequest.state === "merged" ? pullRequest.mergedAt : pullRequest.closedAt;
  if (terminalAt == null) return false;
  const userAnchorMs = latestMillis([
    toMillis(thread.createdAt),
    toMillis(thread.latestResumingMessageAt),
    thread.doneOverride === "active" ? toMillis(thread.snoozedAt) : null,
  ]);
  if (userAnchorMs === null) return false;
  const pullRequestAtMs = Date.parse(terminalAt);
  if (Number.isNaN(pullRequestAtMs)) return false;
  return pullRequestAtMs >= userAnchorMs;
}

export function isAutoMarkDoneCandidate(
  thread: Omit<ProjectionStore.ProjectionDoneCandidate, "latestResumingMessageAt">,
  nowMs: number,
): boolean {
  if (thread.archivedAt !== null || thread.doneOverride === "done") return false;
  if (
    thread.doneOverride === "active" &&
    (thread.snoozedAt == null || !ProjectionStore.isSnoozed(thread, nowMs))
  ) {
    return false;
  }
  if (thread.pinnedAt != null || thread.autoMarkDoneDisabledAt != null) return false;
  // Blocked-on-you work must never park behind a done override.
  if (thread.pendingRuntimeRequest !== null) return false;
  // Blocked tool calls wait until the user has seen them. A delegated thread's outcome goes to
  // its parent instead.
  if (thread.hasUnseenPermissionDenial === true && !isDelegatedAppThread(thread)) return false;
  // A guest is waiting on the owner; marking it done would hide the Request.
  if (thread.activityRunStatus != null) return false;
  const pendingTasks = thread.pendingBackgroundTasks ?? [];
  if (backgroundWorkHoldsCompletion(pendingTasks)) return false;
  // Marking done ends watches and detaches the session, which kills monitors the agent relies on.
  if (pendingTasks.some((task) => task.kind === "monitor")) return false;
  // Read the links as well: pending tasks leave watches out while a run is queued.
  if (visibleThreadPullRequests(thread.pullRequests ?? []).some((link) => link.watch !== undefined))
    return false;
  return !threadHasQueuedTurnStart(thread, nowMs);
}

/**
 * Another open thread in the worktree may still need what a Done script tears down, so only the
 * last one to leave runs it. Children that leave cleanup to a parent there, archived or not, don't
 * hold it back.
 */
export function worktreeUsedByOtherThread(
  threadId: ThreadId,
  worktree: {
    readonly threads: ReadonlyArray<
      Pick<OrchestrationV2ThreadShell, "id" | "doneOverride" | "lineage">
    >;
    readonly archivedThreads: ReadonlyArray<Pick<OrchestrationV2ThreadShell, "id">>;
  },
): boolean {
  const ids = new Set([...worktree.threads, ...worktree.archivedThreads].map(({ id }) => id));
  return worktree.threads.some(
    (other) =>
      other.id !== threadId &&
      other.doneOverride !== "done" &&
      (other.lineage.parentThreadId === null || !ids.has(other.lineage.parentThreadId)),
  );
}

export function resolveAutoMarkDoneAt(input: {
  readonly thread: ProjectionStore.ProjectionDoneCandidate;
  readonly pullRequest: DonePullRequest | null;
  readonly nowMs: number;
  readonly autoMarkDoneAfterDays: number | null;
  readonly autoMarkDoneOnMerge: boolean;
  readonly autoMarkDoneKeepPullRequests?: boolean;
}): DateTime.Utc | null {
  const { thread } = input;
  let pullRequest = input.pullRequest;
  let savedLinks = thread.pullRequests ?? [];
  let branchLink: DonePullRequestLink | undefined;
  if (pullRequest?.explicitlyLinked) {
    // Threads share a branch lookup, not its ownership. Use the lookup's terminal
    // time before filtering late links: the saved snapshot may not have it yet.
    const key = pullRequest.key;
    const index = savedLinks.findIndex((link) => threadPullRequestKeyOf(link) === key);
    const link = savedLinks[index];
    if (!link?.snapshot || link.snapshot.state === "open") return null;
    // Either read can predate a reopen. A merge is final; otherwise use the latest close.
    const { snapshot } = link;
    branchLink = {
      ...link,
      snapshot: {
        ...snapshot,
        state: snapshot.state === "merged" ? "merged" : pullRequest.state,
        mergedAt: snapshot.mergedAt ?? pullRequest.mergedAt,
        closedAt:
          terminalTimeMs(snapshot.closedAt) > terminalTimeMs(pullRequest.closedAt)
            ? snapshot.closedAt
            : pullRequest.closedAt,
      },
    };
    savedLinks = savedLinks.with(index, branchLink);
  }
  const links = donePullRequestLinks(savedLinks);
  if (branchLink && !links.includes(branchLink)) return null;
  // An open or never-synced link means the pull request may not have finished,
  // so only inactivity can mark the thread done, never a merged or closed lookup.
  const hasUnfinishedLink = links.some(
    (link) => link.snapshot === null || link.snapshot.state === "open",
  );
  if (hasUnfinishedLink) {
    pullRequest = null;
  } else if (links.length > 0) {
    pullRequest = latestOwnedPullRequest(thread, links, branchLink) ?? input.pullRequest;
  }
  if (!isAutoMarkDoneCandidate(thread, input.nowMs)) return null;
  const activityAtMs = threadActivityAtMs(thread);
  if (
    pullRequest !== null &&
    pullRequestMarksDone(thread, pullRequest, input.autoMarkDoneOnMerge)
  ) {
    return DateTime.makeUnsafe(activityAtMs);
  }
  // Snooze defers inactivity marking only; a finished pull request still marks the thread done.
  if (ProjectionStore.isSnoozed(thread, input.nowMs)) return null;
  const hasOpenPullRequest =
    hasUnfinishedLink ||
    (pullRequest === null
      ? thread.linkedPullRequest != null || thread.branchPullRequest != null
      : pullRequest.state === "open");
  if (input.autoMarkDoneKeepPullRequests === true && hasOpenPullRequest) return null;
  if (input.autoMarkDoneAfterDays === null) return null;
  // A passed wake timer restarts inactivity. An earlier wake can only delay completion.
  const snoozedUntilMs = toMillis(thread.snoozedUntil);
  const timerWakeAtMs =
    snoozedUntilMs !== null && snoozedUntilMs <= input.nowMs ? snoozedUntilMs : null;
  const inactivityAtMs =
    latestMillis([activityAtMs, toMillis(thread.lastSnoozeWakeAt), timerWakeAtMs]) ?? activityAtMs;
  return inactivityAtMs < input.nowMs - input.autoMarkDoneAfterDays * DAY_MS
    ? DateTime.makeUnsafe(inactivityAtMs)
    : null;
}

class ThreadDoneServiceV2 extends Context.Service<
  ThreadDoneServiceV2,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("supaterm/orchestration-v2/ThreadDoneService/ThreadDoneServiceV2") {}

function autoMarkDoneConfigured(
  settings: import("@supaterm/contracts/settings").ServerSettings,
): boolean {
  if (settings.sidebarAutoMarkDoneOnMerge || settings.sidebarAutoMarkDoneAfterDays !== null) {
    return true;
  }
  return Object.values(settings.projectSettingsOverrides).some(
    (entry) =>
      entry.sidebarAutoMarkDoneOnMerge === true ||
      (entry.sidebarAutoMarkDoneAfterDays !== undefined &&
        entry.sidebarAutoMarkDoneAfterDays !== null),
  );
}

/** Identity of every completion input, so unrelated settings edits do not trigger a sweep. */
/** @internal Exported for tests. */
export function autoMarkDoneSettingsKey(
  settings: import("@supaterm/contracts/settings").ServerSettings,
): string {
  return JSON.stringify([
    settings.sidebarAutoMarkDoneOnMerge,
    settings.sidebarAutoMarkDoneAfterDays,
    settings.sidebarAutoMarkDoneKeepPullRequests,
    // Only entries that touch completion, in a stable order, so a project
    // override on an unrelated key does not queue a sweep. JSON drops
    // undefined, so inherit (absent) and never (null) need distinct marks.
    Object.entries(settings.projectSettingsOverrides)
      .filter(
        ([, entry]) =>
          entry.sidebarAutoMarkDoneOnMerge !== undefined ||
          entry.sidebarAutoMarkDoneAfterDays !== undefined ||
          entry.sidebarAutoMarkDoneKeepPullRequests !== undefined,
      )
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([projectId, entry]) => [
        projectId,
        entry.sidebarAutoMarkDoneOnMerge ?? "inherit",
        entry.sidebarAutoMarkDoneAfterDays === undefined
          ? "inherit"
          : entry.sidebarAutoMarkDoneAfterDays,
        entry.sidebarAutoMarkDoneKeepPullRequests ?? "inherit",
      ]),
  ]);
}

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const git = yield* GitManager.GitManager;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const repositoryIdentities = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const random = yield* SecureRandom.SecureRandom;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // A shell merge or close sends no event, and the branch lookup caches an open pull request for
  // a minute, so these threads' next lookup reads the host fresh.
  const shellClosedThreads = new Set<ThreadId>();
  // Each summary read can be a host CLI process (one `az` per read on Azure DevOps), so a quiet
  // open pull request is read on the sync reactor's quiet cadence rather than every sweep.
  const quietOpenReadAt = new Map<string, number>();
  const quietReadKey = (reference: {
    readonly projectId: string;
    readonly repository: string;
    readonly number: number;
  }) => `${reference.projectId}\0${reference.repository.toLowerCase()}\0${reference.number}`;
  // A host can finish a merge minutes after the app's merge action and its refresh, and Azure's
  // updatedAt never moves while open, so pull requests stay on the fast cadence for a while after.
  // Sweeps that started before the pause fail the same check, so their reads record nothing.
  let quietPausedAtMs = Number.NEGATIVE_INFINITY;
  const pauseQuietReads = Effect.fn("ThreadDoneServiceV2.pauseQuietReads")(function* () {
    quietPausedAtMs = DateTime.toEpochMillis(yield* DateTime.now);
    quietOpenReadAt.clear();
  });
  const terminals = yield* TerminalManager.TerminalManager;
  const projectActions = yield* ProjectActions.ProjectActions;
  const projectScripts = yield* ProjectSetupScriptRunner.ProjectSetupScriptRunner;
  // Marking a done thread done again re-emits thread.marked-done with the same doneAt,
  // so this keeps the done action to one run per completion.
  const doneActions = new Map<ThreadId, number>();
  const noPullRequestRechecks = makeNoPullRequestRechecks();
  // A run seen completing, kept only until the thread's next targeted sweep. A quiet check is
  // marked done then or never, so a guard lifted later or a restart does not mark it done.
  const completedRunIds = new Map<ThreadId, RunId>();

  const sweep = Effect.fn("ThreadDoneServiceV2.sweep")(function* (
    mergedPullRequest: PullRequestService.PullRequestMergeEvent | null,
    threadId?: ThreadId,
  ) {
    // Consume before any yield; a completion that arrives during this sweep queues a rerun.
    const completedRunId = threadId === undefined ? undefined : completedRunIds.get(threadId);
    if (threadId !== undefined) completedRunIds.delete(threadId);
    const doneWithoutTimer = (thread: ProjectionStore.ProjectionDoneCandidate) =>
      // One a captain took over is still the user's thread, and is marked Done like it.
      (isDelegatedAppThread(thread) && thread.takenOver == null) ||
      (thread.latestRunQuiet === true && thread.latestRunId === completedRunId);
    // A thread that is not a candidate now (still running) must not keep a merged PR's quiet entry.
    if (mergedPullRequest !== null) yield* pauseQuietReads();
    const settings = yield* settingsService.getSettings;
    const automaticMarkDoneEnabled = autoMarkDoneConfigured(settings);
    const threads = yield* projections.getAutoMarkDoneCandidates(threadId);
    if (threads.length === 0) return;
    let projectShells = threadId === undefined ? yield* projectStore.listShells() : [];
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    for (const [key, readAtMs] of quietOpenReadAt) {
      if (nowMs - readAtMs >= QUIET_SYNC_INTERVAL_MS) quietOpenReadAt.delete(key);
    }
    // A merge event re-sweeps every candidate, not just the threads linked to
    // the merged pull request: most threads carry no link and become done from
    // their branch lookup, which would otherwise wait for the next minute's
    // sweep on a possibly stale cached answer.
    const candidates = threads.filter(
      (thread) =>
        // A captain is where the user finds its threads, however long it has nothing to say.
        thread.captain == null &&
        (automaticMarkDoneEnabled || doneWithoutTimer(thread)) &&
        isAutoMarkDoneCandidate(thread, nowMs),
    );

    // Runs per candidate thread, thousands per sweep on busy servers; the sweep owns the span.
    const markThreadDone = Effect.fnUntraced(
      function* (thread: (typeof candidates)[number], pullRequest: DonePullRequest | null) {
        if (doneWithoutTimer(thread)) {
          if (ProjectionStore.isSnoozed(thread, nowMs)) return null;
          if (yield* terminals.hasActiveSubprocess({ threadId: thread.id })) return null;
          // The store returns a subagent once its parent is done, or once its own run ended and
          // the parent holds its result. A task delegated from a linked environment has no parent
          // here, so it is marked done once its own work is done. Neither runs its own lookup.
          const uuid = yield* random.uuidV4();
          yield* orchestrator.dispatch({
            type: "thread.auto-mark-done",
            commandId: CommandId.make(`server:auto-mark-done:${thread.id}:${uuid}`),
            threadId: thread.id,
            snapshotAt: thread.updatedAt,
          });
          return null;
        }
        // thread.auto-mark-done does not recheck settings, so read them per decision; reads are cached.
        const currentSettings = resolveProjectSettings(
          yield* settingsService.getSettings,
          thread.projectId,
        ).settings;
        const decisionNow = yield* DateTime.now;
        const doneAt = resolveAutoMarkDoneAt({
          thread,
          pullRequest,
          nowMs: DateTime.toEpochMillis(decisionNow),
          autoMarkDoneAfterDays: currentSettings.sidebarAutoMarkDoneAfterDays,
          autoMarkDoneOnMerge: currentSettings.sidebarAutoMarkDoneOnMerge,
          autoMarkDoneKeepPullRequests: currentSettings.sidebarAutoMarkDoneKeepPullRequests,
        });
        if (doneAt === null) return thread;
        // A terminal still running a program keeps its thread open; a later sweep settles it.
        if (yield* terminals.hasActiveSubprocess({ threadId: thread.id })) return null;
        const uuid = yield* random.uuidV4();
        yield* orchestrator.dispatch({
          type: "thread.auto-mark-done",
          commandId: CommandId.make(`server:auto-mark-done:${thread.id}:${uuid}`),
          threadId: thread.id,
          snapshotAt: thread.updatedAt,
          doneAt,
          pullRequestsAtDecision: Struct.pick(thread, [
            "pullRequests",
            "linkedPullRequest",
            "branchPullRequest",
          ]),
        });
        return null;
      },
      (effect, thread) =>
        effect.pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              Effect.logWarning("automatic thread completion skipped", {
                threadId: thread.id,
                cause: Cause.pretty(cause),
              }).pipe(Effect.as(null)),
          ),
        ),
    );

    const deferred = new Set<ThreadId>();
    const lookupCandidates = (yield* Effect.forEach(
      candidates,
      (thread) => {
        if (doneWithoutTimer(thread)) return markThreadDone(thread, null);
        const projectSettings = resolveProjectSettings(settings, thread.projectId).settings;
        // Skip no-op decisions; marking done still reads fresh settings before dispatch.
        const doneAt = resolveAutoMarkDoneAt({
          thread,
          pullRequest: null,
          nowMs,
          autoMarkDoneAfterDays: projectSettings.sidebarAutoMarkDoneAfterDays,
          autoMarkDoneOnMerge: projectSettings.sidebarAutoMarkDoneOnMerge,
          autoMarkDoneKeepPullRequests: projectSettings.sidebarAutoMarkDoneKeepPullRequests,
        });
        if (doneAt === null) return Effect.succeed(thread);
        if (
          projectSettings.sidebarAutoMarkDoneKeepPullRequests &&
          thread.branch !== null &&
          visibleThreadPullRequests(thread.pullRequests ?? []).length === 0
        ) {
          // Retention needs the branch lookup to see whether an open PR keeps this thread.
          deferred.add(thread.id);
          return Effect.succeed(thread);
        }
        return markThreadDone(thread, null);
      },
      { concurrency: 8 },
    ))
      .filter((thread) => thread !== null)
      .filter(needsPullRequestLookup)
      .filter(
        (thread) =>
          thread.branch !== null ||
          thread.linkedPullRequest != null ||
          thread.branchPullRequest != null,
      );
    const [lookup] = lookupCandidates;
    if (threadId !== undefined && lookup !== undefined) {
      const reference = lookup.linkedPullRequest ?? lookup.branchPullRequest;
      const projectIds = [lookup.projectId];
      if (reference != null && reference.projectId !== lookup.projectId) {
        projectIds.push(reference.projectId);
      }
      projectShells = yield* projectStore.listShells({ projectIds });
    }
    const projects = new Map(projectShells.map((project) => [project.id, project]));
    const lookupCwdByThreadId = new Map<string, string>();
    yield* Effect.forEach(
      lookupCandidates,
      (thread) =>
        Effect.gen(function* () {
          const project = projects.get(thread.projectId);
          if (project === undefined || thread.branch === null) return;
          // A worktree folder can outlive its .git, and git there fails with not_a_repository.
          // An unreadable .git keeps the worktree, so git fails there and the thread is skipped.
          lookupCwdByThreadId.set(
            thread.id,
            thread.worktreePath !== null &&
              (yield* fileSystem
                .exists(path.join(thread.worktreePath, ".git"))
                .pipe(Effect.orElseSucceed(() => true)))
              ? thread.worktreePath
              : project.workspaceRoot,
          );
        }),
      { concurrency: 8, discard: true },
    );
    if (mergedPullRequest !== null) {
      // Cached branch answers outlive a sweep and can still call the merged branch open, so
      // drop them to complete its threads now. Threads linked to the merged pull request are
      // done from the event itself and never enter this map.
      const cwds = [...new Set(lookupCwdByThreadId.values())];
      yield* Effect.forEach(cwds, (cwd) => git.invalidateStatus(cwd), {
        concurrency: 8,
        discard: true,
      });
    }
    const lookupKey = (thread: (typeof lookupCandidates)[number]) => {
      const reference = thread.linkedPullRequest ?? thread.branchPullRequest;
      if (reference != null) {
        return JSON.stringify([
          thread.linkedPullRequest != null ? "linked" : "branch-reference",
          reference.projectId,
          reference.repository,
          reference.number,
          lookupCwdByThreadId.get(thread.id),
          thread.branch,
        ]);
      }
      if (thread.branch === null) return JSON.stringify(["none", thread.id]);
      const cwd = lookupCwdByThreadId.get(thread.id);
      return JSON.stringify(
        cwd === undefined ? ["missing-project", thread.id] : ["branch", cwd, thread.branch],
      );
    };
    const groups = Map.groupBy(lookupCandidates, lookupKey);
    // A thread with no link of its own does not settle from a pull request another thread links,
    // archived threads included. This reads every thread's links, and most lookups find no
    // finished pull request to compare, so only the first one that does pays for it.
    const explicitlyLinked = yield* Effect.cached(
      projections
        .getThreadsWithPullRequests(undefined, { includeArchived: true })
        .pipe(
          Effect.map(
            (threads): ReadonlySet<string> =>
              new Set(
                threads.flatMap((thread) =>
                  visibleThreadPullRequests(thread.pullRequests ?? []).map(threadPullRequestKeyOf),
                ),
              ),
          ),
        ),
    );

    // wouldMarkDone and pullRequestFor run per lookup group; the git and pull request reads they make carry the spans.
    const wouldMarkDone = Effect.fnUntraced(function* (
      group: ReadonlyArray<(typeof lookupCandidates)[number]>,
      pullRequest: DonePullRequest,
    ) {
      const currentSettings = yield* settingsService.getSettings;
      const decisionNow = yield* DateTime.now;
      return group.some((thread) => {
        const { settings } = resolveProjectSettings(currentSettings, thread.projectId);
        return (
          resolveAutoMarkDoneAt({
            thread,
            pullRequest,
            nowMs: DateTime.toEpochMillis(decisionNow),
            autoMarkDoneAfterDays: settings.sidebarAutoMarkDoneAfterDays,
            autoMarkDoneOnMerge: settings.sidebarAutoMarkDoneOnMerge,
            autoMarkDoneKeepPullRequests: settings.sidebarAutoMarkDoneKeepPullRequests,
          }) !== null
        );
      });
    });

    const pullRequestFor = Effect.fnUntraced(function* (
      group: ReadonlyArray<(typeof lookupCandidates)[number]>,
    ) {
      const thread = group[0]!;
      const reference = thread.linkedPullRequest ?? thread.branchPullRequest;
      if (
        thread.linkedPullRequest == null &&
        reference != null &&
        (yield* explicitlyLinked).has(threadPullRequestKeyOf(legacyThreadPullRequestKey(reference)))
      ) {
        return undefined;
      }
      if (reference != null) {
        // Only threads linked to the merged pull request become done from the event. Every
        // other linked thread falls through to a fresh lookup, since an unrelated merge must
        // never complete them.
        const matchesMerge =
          mergedPullRequest !== null &&
          reference.projectId === mergedPullRequest.projectId &&
          reference.repository.toLowerCase() === mergedPullRequest.repository.toLowerCase() &&
          reference.number === mergedPullRequest.number;
        if (!matchesMerge && !projects.has(reference.projectId)) {
          return yield* Effect.die(new Error("linked pull request project not found"));
        }
        const readKey = quietReadKey(reference);
        const shellClosed =
          group.filter((member) => shellClosedThreads.delete(member.id)).length > 0;
        if (shellClosed) quietOpenReadAt.delete(readKey);
        else if (!matchesMerge && quietOpenReadAt.has(readKey)) {
          return { state: "open", closedAt: null, mergedAt: null } satisfies DonePullRequest;
        }
        const summary = matchesMerge
          ? ({
              state: "merged",
              closedAt: null,
              mergedAt: mergedPullRequest.mergedAt,
            } satisfies DonePullRequest)
          : yield* pullRequests.summary(
              {
                projectId: reference.projectId,
                repository: reference.repository,
                number: reference.number,
              },
              { recoverTransientFailure: false, bypassCache: shellClosed },
            );
        if (
          "updatedAt" in summary &&
          summary.state === "open" &&
          nowMs - quietPausedAtMs >= QUIET_SYNC_INTERVAL_MS &&
          nowMs - Date.parse(summary.updatedAt) >= QUIET_AFTER_MS
        ) {
          quietOpenReadAt.set(readKey, nowMs);
        }
        const terminal = {
          key: threadPullRequestKeyOf(legacyThreadPullRequestKey(reference)),
          state: summary.state,
          closedAt: summary.closedAt ?? null,
          mergedAt: summary.mergedAt ?? null,
        } satisfies DonePullRequest;
        const cwd = lookupCwdByThreadId.get(thread.id);
        if (summary.state !== "open" && thread.branch !== null && cwd !== undefined) {
          // Recheck reused branches only when this sweep would mark a thread done.
          // Eligibility that changes after this check waits for the next sweep.
          if (!(yield* wouldMarkDone(group, terminal))) return undefined;
          const current = yield* git.branchPullRequest(
            { cwd, branch: thread.branch },
            { refresh: true },
          );
          const project = projects.get(thread.projectId);
          if (current?.state === "open" && project !== undefined) {
            const repositoryIdentity = yield* repositoryIdentities
              .resolve(project.workspaceRoot, { refresh: true })
              .pipe(Effect.orElseSucceed(() => null));
            if (repositoryIdentity === null) return undefined;
            if (pullRequestMatchesProject(current, { repositoryIdentity })) {
              return current;
            }
          }
        }
        return terminal;
      }
      if (thread.branch === null) return null;
      const cwd = lookupCwdByThreadId.get(thread.id);
      if (cwd === undefined) {
        return yield* Effect.die(new Error("thread project not found"));
      }
      const refresh = group.filter((member) => shellClosedThreads.delete(member.id)).length > 0;
      const key = lookupKey(thread);
      const hasDeferred = group.some((member) => deferred.has(member.id));
      if (scheduledLookups !== null && !refresh && !hasDeferred && !scheduledLookups.has(key)) {
        return undefined;
      }
      // Remembered git state is enough to rule a thread out; only an answer
      // that would mark it done is confirmed against fresh git state.
      const remembered = yield* git.branchPullRequest(
        { cwd, branch: thread.branch },
        { refresh, confirmTerminal: false },
      );
      noPullRequestRechecks.record(key, nowMs, remembered !== null);
      const result = yield* branchDoneResult(remembered, explicitlyLinked);
      if (refresh || result === null || result.state === "open") return result;
      // A deferred thread confirms first: a reused branch can have a new open PR.
      if (!hasDeferred && !(yield* wouldMarkDone(group, result))) {
        return undefined;
      }
      const fresh = yield* git.branchPullRequest(
        { cwd, branch: thread.branch },
        { freshGitState: true },
      );
      return yield* branchDoneResult(fresh, explicitlyLinked);
    });

    // A merge, a shell close and a thread's own events read at once; only scheduled sweeps wait.
    const scheduledLookups =
      mergedPullRequest !== null || threadId !== undefined
        ? null
        : noPullRequestRechecks.select(
            nowMs,
            groups
              .entries()
              .filter(
                ([key, group]) =>
                  key.startsWith('["branch",') && !group.some((member) => deferred.has(member.id)),
              )
              .map(([key, group]) => ({
                key,
                activityAtMs: Math.max(...group.map(threadActivityAtMs)),
              }))
              .toArray(),
          );

    const settleDeferred = (group: ReadonlyArray<(typeof lookupCandidates)[number]>) =>
      Effect.forEach(
        group.filter((thread) => deferred.has(thread.id)),
        (thread) => markThreadDone(thread, null),
        { discard: true },
      );

    yield* Effect.forEach(
      groups.values(),
      (group) =>
        Effect.gen(function* () {
          // A thread of a project whose folder is not a repository has no branch pull request.
          const pullRequest = yield* pullRequestFor(group).pipe(
            Effect.catchIf(
              (error) => error._tag === "GitCommandError" && error.reason === "not_a_repository",
              () => Effect.void,
            ),
          );
          if (pullRequest === undefined) return yield* settleDeferred(group);
          yield* Effect.forEach(
            group,
            (thread) =>
              markThreadDone(
                thread,
                deferred.has(thread.id) && pullRequest?.state !== "open" ? null : pullRequest,
              ),
            { discard: true },
          );
        }).pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              Effect.logWarning("automatic thread completion skipped", {
                threadIds: group.map((thread) => thread.id),
                cause: Cause.pretty(cause),
              }).pipe(Effect.andThen(settleDeferred(group))),
          ),
        ),
      { concurrency: 8, discard: true },
    );
    if (threadId === undefined) noPullRequestRechecks.retain(groups);
  });

  const runSweep = (
    mergedPullRequest: PullRequestService.PullRequestMergeEvent | null,
    threadId?: ThreadId,
  ) =>
    sweep(mergedPullRequest, threadId).pipe(
      Effect.provideService(GitVcsDriver.BackgroundGitWork, true),
      Effect.provideService(VcsProcess.Background, true),
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) =>
          Effect.logWarning("automatic thread completion sweep failed", {
            cause: Cause.pretty(cause),
          }),
      ),
    );
  let fullSweepPending = false;
  // A thread that just stopped must not wait behind a full sweep or another thread's host
  // reads: clients hold it in Working only briefly, so a late settle makes it appear and then vanish.
  const fullSweeps = yield* makeDrainableWorker(() => {
    // Clear at the start so events during this sweep can request one follow-up.
    fullSweepPending = false;
    return runSweep(null);
  });
  const enqueueFullSweep = () =>
    Effect.suspend(() => {
      if (fullSweepPending) return Effect.void;
      fullSweepPending = true;
      return fullSweeps.enqueue(undefined);
    });
  const threadSweeps = yield* FiberSet.make<void>();
  const threadSweepSlots = yield* Semaphore.make(8);
  // One sweep per thread at a time; events during a running sweep coalesce into one more pass.
  const threadSweepStates = new Map<ThreadId, "queued" | "running" | "rerun">();
  const sweepThread = (
    threadId: ThreadId,
  ): Effect.Effect<void, Effect.Error<ReturnType<typeof runSweep>>> =>
    Effect.sync(() => threadSweepStates.set(threadId, "running")).pipe(
      Effect.andThen(runSweep(null, threadId)),
      threadSweepSlots.withPermits(1),
      Effect.andThen(
        Effect.suspend(() => {
          if (threadSweepStates.get(threadId) === "rerun") return sweepThread(threadId);
          threadSweepStates.delete(threadId);
          return Effect.void;
        }),
      ),
    );
  const enqueueThread = (threadId: ThreadId) =>
    Effect.suspend(() => {
      const state = threadSweepStates.get(threadId);
      if (state === "running") threadSweepStates.set(threadId, "rerun");
      if (state !== undefined) return Effect.void;
      threadSweepStates.set(threadId, "queued");
      return sweepThread(threadId).pipe(FiberSet.run(threadSweeps), Effect.asVoid);
    });

  // Done scripts run one at a time: a script may clean up across the repository, and a burst of
  // Done marks (a restart sweep, a bulk Done) would otherwise start one shell per thread at once.
  const doneScriptRuns = yield* FiberSet.make<void>();
  const doneScriptSlot = yield* Semaphore.make(1);
  const pendingDoneScripts = yield* PendingDoneScripts.PendingDoneScripts;
  // Scripts waiting for the last open thread in their worktree, bound to that worktree.
  const heldDoneScripts = new Map<
    ThreadId,
    {
      readonly worktreePath: string;
      readonly doneAt: DateTime.Utc;
      readonly damageLogged: boolean;
    }
  >();

  // The done script skips the shared checkout, where other threads may still be working.
  const runDoneScript = Effect.fn("ThreadDoneServiceV2.runDoneScript")(
    function* (threadId: ThreadId, queuedAt: DateTime.Utc) {
      if (doneActions.get(threadId) === DateTime.toEpochMillis(queuedAt)) {
        if (pendingDoneScripts.isQueued(threadId, queuedAt)) {
          yield* pendingDoneScripts.clear(threadId, queuedAt);
        }
        return;
      }
      // Leaving the script queued instead runs it again after a restart.
      const dequeue = pendingDoneScripts.clear(threadId, queuedAt);
      const held = heldDoneScripts.get(threadId);
      const heldIn =
        held !== undefined && DateTime.Equivalence(held.doneAt, queuedAt)
          ? held.worktreePath
          : undefined;
      // Cleared before the queue check: a newer Done mark leaves this one unqueued but still held.
      if (heldIn !== undefined) heldDoneScripts.delete(threadId);
      // Another thread's script in the same worktree already covered this one.
      if (!pendingDoneScripts.isQueued(threadId, queuedAt)) return;
      // Read the thread once the slot is held: it may have re-engaged, moved or gone while queued.
      const queued = yield* projections.getThread(threadId);
      if (queued.deletedAt !== null || queued.doneOverride !== "done") return yield* dequeue;
      const worktreePath = queued.worktreePath;
      if (worktreePath === null) return yield* dequeue;
      // A held script tears down the worktree that held it, never the one its thread moved to.
      if (heldIn !== undefined && heldIn !== worktreePath) return yield* dequeue;
      // A move drops the queued row in its own write; a waiting run still finds it in memory.
      if (!(yield* pendingDoneScripts.isPersisted(threadId))) return yield* dequeue;
      if (!(yield* fileSystem.exists(worktreePath))) {
        yield* dequeue;
        // A done script that tears something down would otherwise be skipped with no trace.
        const project = Option.getOrUndefined(yield* projectStore.getShell(queued.projectId));
        if (
          project !== undefined &&
          doneProjectScript((yield* projectActions.resolve(project)).scripts)
        ) {
          yield* Effect.logWarning("done script skipped: the thread's worktree no longer exists", {
            threadId,
            worktreePath,
          });
        }
        return;
      }
      // Recheck after worktree I/O; only live, done threads may run scripts.
      const thread = yield* projections.getThread(threadId);
      if (thread.deletedAt !== null || thread.doneOverride !== "done") return yield* dequeue;
      if (thread.worktreePath !== worktreePath) return yield* dequeue;
      const doneAt = thread.doneAt;
      const doneAtMs = toMillis(doneAt);
      if (doneAt === null || doneAtMs === null) return yield* dequeue;
      if (doneActions.get(threadId) === doneAtMs) return;
      // The parent's worktree belongs to the parent; shared-worktree children
      // (subagents, forks, side chats) skip duplicate cleanup there.
      if (thread.lineage.parentThreadId !== null) {
        const parent = yield* projections.getThread(thread.lineage.parentThreadId).pipe(
          Effect.catchTags({
            ProjectionStoreThreadNotFoundError: () => Effect.succeed(null),
          }),
        );
        if (parent?.worktreePath === worktreePath) return yield* dequeue;
      }
      const isUsed = (worktree: OrchestrationV2ThreadShellSnapshot) =>
        worktreeUsedByOtherThread(threadId, worktree);
      const { worktree, unknownThreadIds } = yield* projections.getWorktreeUse(
        thread.projectId,
        worktreePath,
        isUsed,
      );
      // A thread whose damaged row hides its worktree may work in this one.
      const damageLogged = heldIn !== undefined && held?.damageLogged === true;
      if (unknownThreadIds.length > 0 && !damageLogged) {
        yield* Effect.logWarning("done script waits: a damaged thread may still use the worktree", {
          threadId,
          worktreePath,
          damagedThreadIds: unknownThreadIds,
        });
      }
      // Stays queued: the last thread to leave the worktree retries it.
      if (unknownThreadIds.length > 0 || isUsed(worktree)) {
        heldDoneScripts.set(threadId, {
          worktreePath,
          doneAt: queuedAt,
          damageLogged: damageLogged || unknownThreadIds.length > 0,
        });
        return;
      }
      const run = yield* projectScripts.runForThread({
        threadId,
        projectId: thread.projectId,
        worktreePath,
        trigger: "done",
        observeCompletion: {},
        // The script can wait for the worktree: the thread may be reopened, moved or deleted by then,
        // or another thread may work here again. A move drops the queued row, also when the thread
        // moves back. Read it first, so a newer Done mark's row meets a newer snapshot.
        canStart: Effect.suspend(() =>
          Effect.all([
            pendingDoneScripts.isPersisted(threadId),
            projections.getThread(threadId),
            projections.getWorktreeUse(thread.projectId, worktreePath, isUsed),
          ]),
        ).pipe(
          Effect.mapError(
            (cause) =>
              new ProjectSetupScriptRunner.ProjectSetupScriptOperationError({
                threadId,
                projectId: thread.projectId,
                worktreePath,
                operation: "checkThread",
                cause,
              }),
          ),
          Effect.map(
            ([persisted, current, use]) =>
              persisted &&
              current.deletedAt === null &&
              current.doneOverride === "done" &&
              toMillis(current.doneAt) === doneAtMs &&
              current.projectId === thread.projectId &&
              current.worktreePath === worktreePath &&
              use.unknownThreadIds.length === 0 &&
              !isUsed(use.worktree) &&
              pendingDoneScripts.isQueued(threadId, doneAt),
          ),
        ),
      });
      if (run.status === "refused") {
        // The next check drops a script whose thread moved on, and holds one whose worktree is in use.
        const checkAgain = (): Effect.Effect<void> =>
          runDoneScript(threadId, queuedAt).pipe(FiberSet.run(doneScriptRuns), Effect.asVoid);
        return yield* checkAgain();
      }
      doneActions.set(threadId, doneAtMs);
      // A link can be barred from running a script that another thread may run.
      if (run.status !== "started") return yield* pendingDoneScripts.clear(threadId, doneAt);
      const covered = [{ id: threadId, doneAt }];
      // The snapshot can include a committed Done mark before its event reaches the queue.
      for (const other of [...worktree.threads, ...worktree.archivedThreads]) {
        if (other.id === threadId || other.doneAt === null) continue;
        const at = DateTime.toEpochMillis(other.doneAt);
        // Only retry a completed action's dequeue if its row survived the earlier attempts.
        if (
          doneActions.get(other.id) === at &&
          !pendingDoneScripts.isQueued(other.id, other.doneAt)
        ) {
          continue;
        }
        doneActions.set(other.id, at);
        if (toMillis(heldDoneScripts.get(other.id)?.doneAt) === at)
          heldDoneScripts.delete(other.id);
        covered.push({ id: other.id, doneAt: other.doneAt });
      }
      yield* Effect.forEach(covered, (mark) => pendingDoneScripts.clear(mark.id, mark.doneAt), {
        discard: true,
      }).pipe(FiberSet.run(doneScriptRuns));
      if (run.completion) {
        // Interrupting the completion closes the script's terminal, so only the wait is bounded:
        // a script that never finishes keeps running but stops holding back later Done marks.
        const completion = yield* run.completion.pipe(Effect.forkDetach);
        const finished = yield* Fiber.await(completion).pipe(
          Effect.timeoutOption(DONE_SCRIPT_SLOT_TIMEOUT),
        );
        if (Option.isNone(finished)) {
          yield* Effect.logWarning("done script still running; starting the next one", {
            threadId,
            worktreePath,
            terminalId: run.terminalId,
          });
        }
      }
    },
    (effect, threadId, queuedAt) =>
      effect.pipe(
        // A failure would fail again on every start; only a shutdown leaves the script queued.
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("running a done script failed", {
              threadId,
              cause: Cause.pretty(cause),
            }).pipe(Effect.andThen(pendingDoneScripts.clear(threadId, queuedAt))),
        ),
        doneScriptSlot.withPermits(1),
        pendingDoneScripts.track(threadId),
      ),
  );

  // Idle shells close so they stop holding the worktree; a terminal running a command stays
  // for the user to close.
  const cleanUpDoneThread = Effect.fn("ThreadDoneServiceV2.cleanUpDoneThread")(
    function* (threadId: ThreadId) {
      const done = yield* projections.getThread(threadId);
      if (done.deletedAt !== null || done.doneOverride !== "done") return;
      const doneAt =
        done.worktreePath !== null &&
        done.doneAt !== null &&
        // Marking it here keeps storage cleanup off the worktree while its terminals close.
        (yield* pendingDoneScripts.enqueue(threadId, done.doneAt))
          ? done.doneAt
          : null;
      yield* terminals.closeOnDone({ threadId });
      if (doneAt === null) return;
      yield* runDoneScript(threadId, doneAt).pipe(FiberSet.run(doneScriptRuns));
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("cleaning up a done thread failed", {
              threadId,
              cause: Cause.pretty(cause),
            }),
        ),
      ),
  );

  // A thread that is marked Done, archives, is deleted or moves may be the last one a held script
  // waited for. The event names only that thread's new state, so every held script re-checks its own worktree.
  const retryHeldDoneScripts = Effect.suspend(() =>
    Effect.forEach(
      [...heldDoneScripts],
      ([threadId, { doneAt }]) =>
        runDoneScript(threadId, doneAt).pipe(FiberSet.run(doneScriptRuns)),
      { discard: true },
    ),
  );

  const isForegroundItem = makeForegroundWorkTracker();
  const processEvent = (event: OrchestrationV2DomainEvent) => {
    const foreground = isForegroundItem(event);
    switch (event.type) {
      case "thread.marked-done":
        return cleanUpDoneThread(event.threadId).pipe(
          Effect.andThen(retryHeldDoneScripts),
          Effect.andThen(enqueueFullSweep()),
        );
      case "thread.archived":
      case "thread.deleted":
        return retryHeldDoneScripts.pipe(Effect.andThen(enqueueFullSweep()));
      case "thread.metadata-updated":
        return retryHeldDoneScripts;
      case "thread.pull-request-link-updated":
      case "thread.pull-request-synced":
      case "thread.issue-synced":
      case "thread.workflow-run-watch-synced":
      case "provider-session.detached":
      case "run.background-work-cancelled":
        return enqueueThread(event.threadId);
      // Sweep only when the work can have ended: progress updates cannot settle anything.
      case "subagent.updated":
        return isOrchestrationV2WorkActive(event.payload.status)
          ? Effect.void
          : enqueueThread(event.threadId);
      case "provider-thread.updated":
        return backgroundWorkHoldsCompletion(event.payload.pendingBackgroundTasks ?? [])
          ? Effect.void
          : enqueueThread(event.threadId);
      case "turn-item.updated": {
        const item = event.payload;
        if (
          item.type === "command_execution" &&
          !isOrchestrationV2WorkActive(item.status) &&
          sourceControlDefinitions.definitions.some(
            (definition) => definition.changeRequestCloseCommand?.test(item.input) === true,
          )
        ) {
          shellClosedThreads.add(event.threadId);
        }
        return !foreground && turnItemUpdateCanEndBackgroundWork(item)
          ? enqueueThread(event.threadId)
          : Effect.void;
      }
      case "provider-session.updated":
        return event.payload.status !== "starting" && event.payload.status !== "running"
          ? enqueueThread(event.threadId)
          : Effect.void;
      case "run.updated":
        if (event.payload.status === "completed") {
          completedRunIds.set(event.threadId, event.payload.id);
        }
        return isOrchestrationV2RunSettled(event.payload.status)
          ? enqueueThread(event.threadId)
          : Effect.void;
      default:
        return Effect.void;
    }
  };

  const start: ThreadDoneServiceV2["Service"]["start"] = Effect.fn("ThreadDoneServiceV2.start")(
    function* () {
      const settingsChanges = yield* settingsService.subscribeChanges;
      const mergedPullRequests = yield* pullRequests.subscribeMerges;
      const events = orchestrator.streamReactorEvents("withTurnItems");
      const initialSettings = yield* settingsService.getSettings.pipe(Effect.orDie);
      let lastDoneSettings = autoMarkDoneSettingsKey(initialSettings);
      // Done marks whose script had not started before the last stop.
      yield* forkParked(
        Effect.forEach(pendingDoneScripts.unstarted, (script) =>
          runDoneScript(script.threadId, script.doneAt).pipe(FiberSet.run(doneScriptRuns)),
        ),
      );
      yield* forkParked(
        Effect.gen(function* () {
          yield* enqueueFullSweep();
          yield* fullSweeps.drain;
        }).pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.asVoid),
      );
      yield* forkParked(
        Stream.runForEach(settingsChanges, (settings) => {
          const key = autoMarkDoneSettingsKey(settings);
          if (key === lastDoneSettings) {
            return Effect.void;
          }
          lastDoneSettings = key;
          return enqueueFullSweep();
        }),
      );
      yield* forkParked(Stream.runForEach(mergedPullRequests, (event) => runSweep(event)));
      yield* forkParked(Stream.runForEach(pullRequests.subscribeRefreshes, pauseQuietReads));
      yield* forkParked(
        Stream.runForEach(events, processEvent).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Thread completion event stream failed", { cause }),
          ),
        ),
      );
    },
  );

  return {
    start,
    drain: Effect.andThen(fullSweeps.drain, FiberSet.awaitEmpty(threadSweeps)),
  } satisfies ThreadDoneServiceV2["Service"];
});
