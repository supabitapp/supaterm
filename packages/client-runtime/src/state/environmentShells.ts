import { sameData } from "./sameData.ts";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ExecutionEnvironmentDescriptor } from "@supaterm/contracts/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import type { ServerConfig } from "@supaterm/contracts/server";
import type { ThreadPullRequestLink } from "@supaterm/contracts/threadPullRequest";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SynchronizedRef from "effect/SynchronizedRef";

import { observeServerTime } from "../clock.ts";
import { connectionProjectionPhase, type PreparedConnection } from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ConnectionWakeups from "../connection/wakeups.ts";
import { safeErrorLogAttributes } from "../errors/safeLog.ts";
import * as Persistence from "../platform/persistence.ts";
import { runCachePersistence, SAVE_AFTER_LAUNCH } from "./cachePersistence.ts";
import * as EnvironmentThreads from "./environmentThreads.ts";
import { subscribeDynamicWithSession, subscriptionRetryDelay } from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";
import * as ShellSnapshotLoader from "./shellSnapshotHttp.ts";
import type { DeferredShellSnapshot } from "./shellPullRequests.ts";
import {
  PENDING_SHELL_RESUME,
  advanceShellResume,
  applyShellStreamEventsWithStatus,
  isAuthoritativeShellSnapshot,
  type ShellStreamEvent,
  mergeShellSnapshotProjects,
  reuseUnchangedThreadShells,
  sameThreadPullRequests,
  type ShellResumeProgress,
} from "./shellReducer.ts";
import { environmentRegistration } from "./environmentStreams.ts";
import { followStreamInEnvironment } from "./runtime.ts";
import { msg, mSource } from "gt-i18n";
import type { M } from "gt-i18n";

export type EnvironmentShellStatus = "empty" | "cached" | "synchronizing" | "live";

// Resuming from a cursor misses rows that read another thread's state, such as a
// fork's item count or a shared provider session's error. That state rarely
// changes, so a new session resumes only while the last authoritative snapshot is
// younger than this, and otherwise reloads it.
const SHELL_RESUME_MAX_SNAPSHOT_AGE_MS = 6 * 60 * 60 * 1000;

export interface EnvironmentShellState {
  readonly pullRequestLinksPending?: boolean;
  readonly snapshot: Option.Option<OrchestrationV2ShellSnapshot>;
  readonly status: EnvironmentShellStatus;
  readonly error: Option.Option<ShellSyncError>;
  /**
   * Changes with each authoritative snapshot (not enrichment refreshes); 0 until the first one.
   * Thread families read for an older generation may miss changes from before the latest snapshot,
   * so they are read again.
   */
  readonly generation: number;
  readonly resumedFromCache?: boolean;
  readonly commandHistory?: {
    readonly rewind?: {
      readonly generation: number;
      readonly session: RpcSession | undefined;
      readonly bootstrap: boolean;
    };
    readonly synchronizedSession?: RpcSession;
  };
  readonly artifactChanges?: ReadonlyMap<ThreadId, number>;
  /** Sequences of the thread removals applied since the latest authoritative snapshot. */
  readonly removedAt: ReadonlyMap<ThreadId, number>;
}

/** The event sequence an environment's shell has applied through; undefined before its snapshot. */
export const shellSnapshotSequence = (state: EnvironmentShellState): number | undefined =>
  Option.getOrUndefined(state.snapshot)?.snapshotSequence;

export interface ShellCommandDispatch {
  readonly session: RpcSession;
  readonly history: EnvironmentShellState["commandHistory"];
}

export interface ShellCommandReceipt {
  readonly value: { readonly sequence: number };
  readonly dispatched: ShellCommandDispatch | undefined;
}

export function shellCommandHistoryInvalidated(
  dispatched: ShellCommandDispatch | undefined,
  current: EnvironmentShellState["commandHistory"],
): boolean {
  if (dispatched === undefined || current === undefined) return false;
  const { session, history } = dispatched;
  const rewind = current.rewind;
  return (
    (rewind !== undefined &&
      rewind !== history?.rewind &&
      (!rewind.bootstrap || (rewind.session !== undefined && rewind.session !== session))) ||
    (current.synchronizedSession !== undefined &&
      current.synchronizedSession !== history?.synchronizedSession &&
      current.synchronizedSession !== session)
  );
}

const EMPTY_REMOVALS: ReadonlyMap<ThreadId, number> = new Map();
// Shared by every shell state, so a rebuilt one never reuses a generation another already used.
let lastShellGeneration = 0;

export const EMPTY_SHELL_STATE: EnvironmentShellState = {
  snapshot: Option.none(),
  status: "empty",
  error: Option.none(),
  generation: 0,
  removedAt: EMPTY_REMOVALS,
};

// The atom starts at EMPTY_SHELL_STATE itself; any state after the cache read is a new object.
export function isEnvironmentShellPending(state: EnvironmentShellState): boolean {
  return state === EMPTY_SHELL_STATE || state.status === "synchronizing";
}

function shellStatusForSnapshot(
  snapshot: Option.Option<OrchestrationV2ShellSnapshot>,
): EnvironmentShellStatus {
  return Option.isSome(snapshot) ? "cached" : "empty";
}

function withoutDeferredPullRequests(value: DeferredShellSnapshot): OrchestrationV2ShellSnapshot {
  if (value.loadPullRequests === undefined) return value;
  const { loadPullRequests: _deferred, ...snapshot } = value;
  return snapshot;
}

const SHELL_SYNCHRONIZATION_ERROR_MESSAGE = msg("Could not synchronize environment data.");

/** The shell stream failed; the rows it already holds stay on screen. */
export class ShellSyncError extends Schema.TaggedError<ShellSyncError>()("ShellSyncError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return SHELL_SYNCHRONIZATION_ERROR_MESSAGE;
  }
}

/** @public The shell's sync error in the active language. */
export function shellErrorText(_error: ShellSyncError, resolve: M = mSource): string {
  return resolve(SHELL_SYNCHRONIZATION_ERROR_MESSAGE);
}

interface ShellOmissions {
  readonly omitIdleSubagents: boolean;
  readonly omitOlderDone: boolean;
}

interface ShellConfig extends ShellOmissions {
  readonly generation: string | null;
}

type OpeningVerification =
  | { readonly kind: "matched"; readonly config: ShellConfig }
  | { readonly kind: "mismatched"; readonly config: ShellConfig }
  | { readonly kind: "rejected" };

const pollOpeningVerification = (verification: Deferred.Deferred<OpeningVerification>) =>
  Deferred.poll(verification).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: Effect.asSome,
      }),
    ),
  );

interface ShellSubscription extends ShellConfig {
  readonly session: RpcSession;
  /** Set on pipelined opening sessions until initialConfig validates environmentId and flags. */
  readonly verification?: Deferred.Deferred<OpeningVerification>;
  /** The cursor this subscription asked the server to replay from. */
  readonly afterSequence?: number;
  /** Once an authoritative WS snapshot lands on this subscription, throughSequence must not advance past it. */
  readonly receivedAuthoritativeSnapshot?: boolean;
}

function shellOmissions(flags: {
  readonly shellThreadFamilies?: boolean;
  readonly shellOlderDone?: boolean;
}): ShellOmissions {
  const omitIdleSubagents = flags.shellThreadFamilies === true;
  return { omitIdleSubagents, omitOlderDone: flags.shellOlderDone === true && omitIdleSubagents };
}

function shellConfig(
  config: Partial<
    Pick<ServerConfig, "shellThreadFamilies" | "shellOlderDone" | "shellSyncGeneration">
  >,
): ShellConfig {
  return { ...shellOmissions(config), generation: config.shellSyncGeneration ?? null };
}

/** Null for a server whose descriptor does not name its shell flags; only its config does. */
function descriptorShellOmissions(
  descriptor: ExecutionEnvironmentDescriptor | undefined,
): ShellOmissions | null {
  if (descriptor?.capabilities.shellThreadFamilies === undefined) return null;
  return shellOmissions(descriptor.capabilities);
}

function sameOmissions(left: ShellOmissions, right: ShellOmissions): boolean {
  return (
    left.omitIdleSubagents === right.omitIdleSubagents && left.omitOlderDone === right.omitOlderDone
  );
}

/** Whether rows that synchronized from `origin` may resume; the server run is checked apart. */
function originMayResume(
  origin: Persistence.ShellCacheOrigin | undefined,
  omissions: ShellOmissions,
  now: number,
): origin is Persistence.ShellCacheOrigin {
  if (origin === undefined || !sameOmissions(origin, omissions)) return false;
  const age = now - origin.snapshotAt;
  return age >= 0 && age < SHELL_RESUME_MAX_SNAPSHOT_AGE_MS;
}

function sameConnection(left: PreparedConnection, right: PreparedConnection): boolean {
  const keys = Object.keys({ ...left, ...right }) as Array<keyof PreparedConnection>;
  return keys.every(
    (key) =>
      key === "httpAuthorization" ||
      left[key] === right[key] ||
      (key === "descriptor" && sameData(left.descriptor, right.descriptor)),
  );
}

type HttpShellOutcome =
  | { readonly kind: "snapshot"; readonly projectIdentities: string | undefined }
  /** The server can replay from the rows the client holds. */
  | { readonly kind: "resumable" }
  | { readonly kind: "failed" };

interface ActiveEarlyShellLoad {
  readonly prepared: PreparedConnection;
  readonly omissions: ShellOmissions;
  readonly fiber: Fiber.Fiber<HttpShellOutcome>;
  readonly responseStarted: Deferred.Deferred<void>;
  // One subscription uses a load; a later one on the same connection decides again.
  readonly session: Ref.Ref<RpcSession | undefined>;
}

// `fiber: null` records that this connection skipped the preload, so a later subscription on it
// loads without the preload's short deadline.
type EarlyShellLoad =
  | ActiveEarlyShellLoad
  | { readonly prepared: PreparedConnection; readonly fiber: null };

interface LiveShell {
  readonly snapshot: OrchestrationV2ShellSnapshot;
  // Read together with the rows, so a save never pairs them with another sync's origin.
  readonly origin: Persistence.ShellCacheOrigin | undefined;
}

export const makeEnvironmentShellState = Effect.fn("EnvironmentShellState.make")(function* (
  removedAt = EMPTY_REMOVALS,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const cache = yield* Persistence.EnvironmentCacheStore;
  const snapshotLoader = yield* ShellSnapshotLoader.ShellSnapshotLoader;
  const threads = yield* EnvironmentThreads.EnvironmentThreads;
  const wakeups = yield* Effect.serviceOption(ConnectionWakeups.ConnectionWakeups);
  const environmentId = supervisor.target.environmentId;
  const isEnvironmentRegistered = yield* environmentRegistration(environmentId);
  const cached = yield* cache.loadShell(environmentId).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Could not load cached environment shell.").pipe(
        Effect.annotateLogs({
          environmentId,
          ...safeErrorLogAttributes(error),
        }),
        Effect.as(Option.none<Persistence.CachedShellSnapshot>()),
      ),
    ),
  );
  const cachedOrigin = Option.isSome(cached) ? cached.value.origin : undefined;
  const cachedSnapshot = Option.map(cached, ({ origin: _origin, loadFull: _loadFull, ...rows }) =>
    withoutDeferredPullRequests(rows),
  );
  const state = yield* SubscriptionRef.make<EnvironmentShellState>({
    ...EMPTY_SHELL_STATE,
    removedAt,
    snapshot: cachedSnapshot,
    pullRequestLinksPending:
      Option.isSome(cached) &&
      (cached.value.loadPullRequests !== undefined || cached.value.loadFull !== undefined),
    status: shellStatusForSnapshot(cachedSnapshot),
  });
  const awaitingCompletion = yield* Ref.make(false);
  const lastAuthoritativeSession = yield* Ref.make<RpcSession | null>(null);
  // Cached rows that finished a sync resume like in-memory ones until their server run ends.
  const resumeProgress = yield* Ref.make<ShellResumeProgress>(
    cachedOrigin === undefined
      ? PENDING_SHELL_RESUME
      : { _tag: "completed", generation: cachedOrigin.generation },
  );
  const lastAuthoritativeAt = yield* Ref.make(cachedOrigin?.snapshotAt ?? 0);
  const activeSubscription = yield* Ref.make<ShellSubscription | null>(null);
  const replaceActiveSubscription = (next: ShellSubscription | null) =>
    Ref.getAndSet(activeSubscription, next).pipe(
      Effect.flatMap((previous) =>
        previous?.verification === undefined || previous.verification === next?.verification
          ? Effect.void
          : Deferred.succeed(previous.verification, { kind: "rejected" }).pipe(Effect.asVoid),
      ),
    );
  // Set while the rows may resume a new session; follows `resumeProgress`.
  const origin = yield* Ref.make(cachedOrigin);
  const reloadRequests = yield* Queue.unbounded<void>();
  let defectRetries = 0;
  const latestLive = yield* Ref.make<Option.Option<LiveShell>>(Option.none());
  const persistence = yield* Queue.sliding<OrchestrationV2ShellSnapshot>(1);

  const persistenceLock = yield* Semaphore.make(1);
  let lastPersisted: LiveShell | undefined =
    Option.isSome(cachedSnapshot) &&
    Option.isSome(cached) &&
    cached.value.loadPullRequests === undefined &&
    cached.value.loadFull === undefined
      ? { snapshot: cachedSnapshot.value, origin: cachedOrigin }
      : undefined;
  // While the rows are only the ones a list draws, every event applied to them: applied again to
  // the full shell, they bring it to the same point. Saving waits for that, or the stored shell
  // would lose what these rows leave out.
  let partialRowEvents: Array<ShellStreamEvent> | undefined =
    Option.isSome(cached) && cached.value.loadFull !== undefined ? [] : undefined;
  // Rows still waiting for their deferred pull request links, which must not be saved:
  // the cache would keep them without links until the next server refresh.
  let pendingLinkRows: ReadonlySet<OrchestrationV2ThreadShell> = new Set();
  const rowsComplete = Latch.makeUnsafe(partialRowEvents === undefined);
  /** After each change of what the rows wait for, once `latestLive` has the rows it is about. */
  const updateRowsComplete = () => {
    if (partialRowEvents === undefined && pendingLinkRows.size === 0) rowsComplete.openUnsafe();
    else rowsComplete.closeUnsafe();
  };
  const persistLatest = Effect.fn("EnvironmentShellState.persistLatest")(function* (
    flush: boolean,
  ) {
    while (true) {
      if (partialRowEvents !== undefined || !(yield* isEnvironmentRegistered)) return;
      const latest = yield* Ref.get(latestLive);
      if (Option.isNone(latest) || latest.value === lastPersisted) return;
      const { snapshot, origin } = latest.value;
      if (snapshot.threads.some((thread) => pendingLinkRows.has(thread))) return;
      if (
        lastPersisted !== undefined &&
        origin === lastPersisted.origin &&
        snapshot.snapshotSequence >= lastPersisted.snapshot.snapshotSequence &&
        snapshot.schemaVersion === lastPersisted.snapshot.schemaVersion &&
        snapshot.projects === lastPersisted.snapshot.projects &&
        snapshot.threads === lastPersisted.snapshot.threads &&
        snapshot.archivedThreads === lastPersisted.snapshot.archivedThreads
      ) {
        // Keep the live cursor without rewriting the rows. Remember it here too so a
        // later authoritative reset to a lower sequence still reaches the cache.
        lastPersisted = latest.value;
        return;
      }
      const saved = yield* cache.saveShell(environmentId, snapshot, origin).pipe(
        Effect.as(true),
        Effect.catch((error) =>
          Effect.logWarning("Could not persist environment shell cache.").pipe(
            Effect.annotateLogs({ environmentId, ...safeErrorLogAttributes(error) }),
            Effect.as(false),
          ),
        ),
      );
      if (!saved) return;
      lastPersisted = latest.value;
      if (!flush) return;
    }
  }, persistenceLock.withPermit);
  // Waits for complete rows in place of giving up: the next turn comes 10 seconds later, and an app
  // that was just left may not run that long.
  const persist = () => rowsComplete.await.pipe(Effect.andThen(persistLatest(false)));
  const flushLiveShellSnapshot = persistLatest(true);

  // Register before scoped worker fibers so reverse finalizer order interrupts
  // those fibers first and this flush sees a stable latestLive.
  yield* Effect.addFinalizer(() => flushLiveShellSnapshot);

  yield* runCachePersistence(persistence, persist, "10 seconds", SAVE_AFTER_LAUNCH).pipe(
    Effect.forkScoped,
  );

  // Every supervisor stage lands in one of these, and each publish wakes every reader of the
  // shell, so a stage that changes nothing here publishes nothing.
  const setDisconnected = Ref.set(awaitingCompletion, false).pipe(
    Effect.andThen(
      SubscriptionRef.updateSome(state, (current) => {
        const status = shellStatusForSnapshot(current.snapshot);
        return current.status === status ? Option.none() : Option.some({ ...current, status });
      }),
    ),
    Effect.andThen(flushLiveShellSnapshot.pipe(Effect.forkScoped)),
    Effect.asVoid,
  );
  const synchronizing = (current: EnvironmentShellState): Option.Option<EnvironmentShellState> =>
    current.status === "synchronizing" && Option.isNone(current.error)
      ? Option.none()
      : Option.some({ ...current, status: "synchronizing", error: Option.none() });
  const setSynchronizing = SubscriptionRef.updateSome(state, synchronizing);
  const setReady = SubscriptionRef.updateSome(state, (current) =>
    current.status === "live" ? Option.none() : synchronizing(current),
  );
  const setStreamError = (error: unknown) =>
    Ref.set(awaitingCompletion, false).pipe(
      Effect.andThen(Effect.logWarning("Could not synchronize the environment shell.")),
      Effect.annotateLogs({
        environmentId,
        ...safeErrorLogAttributes(error),
      }),
      Effect.andThen(
        SubscriptionRef.update(state, (current) => ({
          ...current,
          status: shellStatusForSnapshot(current.snapshot),
          error: Option.some(new ShellSyncError({ cause: error })),
        })),
      ),
    );

  const snapshotWriteLock = yield* Semaphore.make(1);

  const applyLocked = Effect.fnUntraced(function* (
    /** A null source is an HTTP snapshot no session asked for yet. */
    entries: ReadonlyArray<readonly [RpcSession | null, OrchestrationV2ShellStreamItem]>,
    subscription: ShellSubscription | null,
    /** Set for an HTTP snapshot: the rows that still wait for their pull request links. */
    pendingLinkIds?: ReadonlySet<ThreadId>,
    /** The session an HTTP snapshot was loaded for, once one claimed it. */
    httpSession?: RpcSession,
  ) {
    const initial = yield* SubscriptionRef.get(state);
    // No socket has confirmed an HTTP snapshot, so it never makes the shell live.
    const fromHttp = pendingLinkIds !== undefined;
    const disconnected = initial.status === "empty" || initial.status === "cached";
    let waiting = yield* Ref.get(awaitingCompletion);
    let progress = yield* Ref.get(resumeProgress);
    let next = initial;
    let snapshotSession: RpcSession | null = null;
    let receivedAuthoritativeSnapshot = false;
    let snapshotRequired = false;
    let deltas: Array<ShellStreamEvent> = [];
    const deletedThreads = new Map<ThreadId, number>();
    const receivedAtMs = yield* Clock.currentTimeMillis;
    const flushDeltas = () => {
      if (deltas.length > 0 && Option.isSome(next.snapshot)) {
        const applied = applyShellStreamEventsWithStatus(next.snapshot.value, deltas);
        if (applied.missingPatchTarget) {
          snapshotRequired = true;
          progress = PENDING_SHELL_RESUME;
          deltas = [];
          return;
        }
        const appliedSequence = applied.snapshot.snapshotSequence;
        let sequence = next.snapshot.value.snapshotSequence;
        let removedAt: Map<ThreadId, number> | undefined;
        let artifactChanges: Map<ThreadId, number> | undefined;
        for (const delta of deltas) {
          if (delta.sequence < sequence || delta.sequence > appliedSequence) continue;
          const changed =
            delta.kind === "cursor"
              ? delta.artifactThreadIds
              : delta.kind === "thread.removed" && delta.deleted
                ? [delta.threadId]
                : undefined;
          if (changed) {
            artifactChanges ??= new Map(next.artifactChanges);
            for (const threadId of changed) {
              let id: ThreadId | null = threadId;
              while (id && artifactChanges.get(id) !== delta.sequence) {
                artifactChanges.delete(id);
                artifactChanges.set(id, delta.sequence);
                const row =
                  applied.snapshot.threads.find((t) => t.id === id) ??
                  next.snapshot.value.threads.find((t) => t.id === id);
                id =
                  row?.lineage.relationshipToParent === "subagent"
                    ? row.lineage.parentThreadId
                    : null;
              }
            }
            while (artifactChanges.size > 128)
              artifactChanges.delete(artifactChanges.keys().next().value!);
          }
          if (delta.sequence === sequence) continue;
          switch (delta.kind) {
            case "thread.removed":
              removedAt ??= new Map(next.removedAt);
              removedAt.set(delta.threadId, delta.sequence);
              break;
            case "thread.updated":
              // Replayed catch-up deltas may predate a backward host clock correction.
              if (!waiting) {
                observeServerTime(
                  environmentId,
                  DateTime.toEpochMillis(delta.thread.updatedAt),
                  receivedAtMs,
                );
              }
              break;
            case "thread.patched":
              if (!waiting && delta.patch.updatedAt !== undefined) {
                observeServerTime(
                  environmentId,
                  DateTime.toEpochMillis(delta.patch.updatedAt),
                  receivedAtMs,
                );
              }
              break;
            case "cursor":
            case "project.updated":
            case "project.removed":
              break;
            default:
              continue;
          }
          sequence = delta.sequence;
          // Not one from before the cursor: nothing says so any more when these apply again.
          partialRowEvents?.push(delta);
        }
        next = {
          ...next,
          ...(artifactChanges ? { artifactChanges } : {}),
          removedAt: removedAt ?? next.removedAt,
          snapshot: Option.some(applied.snapshot),
          status: waiting ? "synchronizing" : "live",
          error: Option.none(),
        };
      }
      deltas = [];
    };
    for (const [source, item] of entries) {
      // Items a replaced session still had in flight must not land on rows loaded since.
      if (source !== null && source !== subscription?.session) continue;
      if (item.kind === "unknown-item") {
        progress = advanceShellResume(progress, item, null);
        continue;
      }
      if (item.kind === "snapshot-required") {
        if (source !== subscription?.session) continue;
        // The rows stay on screen but reload over HTTP before the next resume.
        snapshotRequired = true;
        progress = PENDING_SHELL_RESUME;
        continue;
      }
      if (item.kind !== "snapshot" && item.kind !== "synchronized") {
        // Noted before the deltas apply: the full list that replaces dropped ones names no deletes.
        if (
          item.kind === "thread.removed" &&
          item.deleted &&
          item.sequence > (Option.getOrUndefined(next.snapshot)?.snapshotSequence ?? 0)
        ) {
          deletedThreads.set(item.threadId, item.sequence);
        }
        deltas.push(item);
        continue;
      }
      // Snapshots can reset the cursor; completion markers change the sync status.
      flushDeltas();
      if (snapshotRequired) {
        break;
      }
      if (item.kind === "synchronized") {
        // A marker still buffered from a replaced session says nothing about the current one.
        if (source !== subscription?.session) continue;
        const wasWaiting = waiting;
        waiting = false;
        if (Option.isSome(next.snapshot)) {
          const currentSnapshot = next.snapshot.value;
          const caughtUp =
            wasWaiting &&
            subscription.afterSequence !== undefined &&
            subscription.receivedAuthoritativeSnapshot !== true &&
            snapshotSession === null &&
            item.throughSequence !== undefined &&
            item.throughSequence > currentSnapshot.snapshotSequence
              ? { ...currentSnapshot, snapshotSequence: item.throughSequence }
              : currentSnapshot;
          // The server accepted the cursor, so later events extend it under the server's own id.
          const snapshot =
            item.eventLogId === undefined || item.eventLogId === caughtUp.eventLogId
              ? caughtUp
              : { ...caughtUp, eventLogId: item.eventLogId };
          next = {
            ...next,
            snapshot: snapshot === currentSnapshot ? next.snapshot : Option.some(snapshot),
            status: "live",
            error: Option.none(),
            // A cache resume that caught up is as current as a snapshot for generation readers.
            generation: next.generation === 0 ? ++lastShellGeneration : next.generation,
            ...(next.generation === 0 ? { resumedFromCache: true } : {}),
            ...(subscription.session !== next.commandHistory?.synchronizedSession
              ? {
                  commandHistory: {
                    ...next.commandHistory,
                    synchronizedSession: subscription.session,
                  },
                }
              : {}),
          };
          progress = advanceShellResume(progress, item, subscription.generation);
        }
        continue;
      }
      progress = advanceShellResume(progress, item, null);
      const authoritative = isAuthoritativeShellSnapshot(item);
      if (authoritative) {
        receivedAuthoritativeSnapshot = true;
        snapshotSession = source;
        yield* Ref.set(lastAuthoritativeAt, yield* Clock.currentTimeMillis);
      }
      const previousSnapshot = Option.getOrNull(next.snapshot);
      // The HTTP path already reused rows. A socket snapshot reuses only settled rows, so the
      // rows it sends replace any still waiting on an HTTP link fill.
      const nextSnapshot = mergeShellSnapshotProjects(
        previousSnapshot,
        authoritative && !fromHttp
          ? reuseUnchangedThreadShells(
              previousSnapshot === null || pendingLinkRows.size === 0
                ? previousSnapshot
                : {
                    ...previousSnapshot,
                    threads: previousSnapshot.threads.filter(
                      (thread) => !pendingLinkRows.has(thread),
                    ),
                  },
              item.snapshot,
              { keepPendingLinks: false },
            )
          : item.snapshot,
        item.resolvedRepositoryIdentityRoots === undefined
          ? undefined
          : { resolvedRepositoryIdentityRoots: item.resolvedRepositoryIdentityRoots },
      );
      const session = fromHttp ? httpSession : (source ?? undefined);
      const generation = authoritative ? ++lastShellGeneration : next.generation;
      // An early HTTP load may publish before a socket claims it. In that case the
      // synchronization marker identifies the replacement session once it catches up.
      const bootstrap =
        (fromHttp && session === undefined) ||
        ((waiting || fromHttp) && session !== next.commandHistory?.synchronizedSession);
      const previousSequence = Option.getOrUndefined(next.snapshot)?.snapshotSequence;
      // A refresh at the held cursor on the synchronized socket may predate its pending receipts.
      const rewound =
        authoritative &&
        previousSequence !== undefined &&
        (nextSnapshot.snapshotSequence < previousSequence ||
          (bootstrap && nextSnapshot.snapshotSequence === previousSequence));
      const commandHistory = rewound
        ? { ...next.commandHistory, rewind: { generation, session, bootstrap } }
        : next.commandHistory;
      next = {
        snapshot: Option.some(nextSnapshot),
        pullRequestLinksPending: authoritative
          ? (pendingLinkIds?.size ?? 0) > 0
          : next.pullRequestLinksPending === true,
        status:
          fromHttp && disconnected ? "cached" : waiting || fromHttp ? "synchronizing" : "live",
        error: Option.none(),
        generation,
        resumedFromCache: !authoritative && next.resumedFromCache === true,
        removedAt: authoritative ? EMPTY_REMOVALS : next.removedAt,
        ...(commandHistory === undefined ? {} : { commandHistory }),
      };
    }
    flushDeltas();
    yield* Ref.set(awaitingCompletion, waiting);
    if (receivedAuthoritativeSnapshot && partialRowEvents !== undefined) yield* cancelActiveFill;
    yield* Ref.set(resumeProgress, progress);
    const previousOrigin = yield* Ref.get(origin);
    const snapshotAt = yield* Ref.get(lastAuthoritativeAt);
    const nextOrigin =
      progress._tag !== "completed"
        ? undefined
        : previousOrigin?.generation === progress.generation &&
            previousOrigin.snapshotAt === snapshotAt &&
            (subscription === null || sameOmissions(previousOrigin, subscription))
          ? previousOrigin
          : subscription === null
            ? undefined
            : {
                generation: progress.generation,
                omitIdleSubagents: subscription.omitIdleSubagents,
                omitOlderDone: subscription.omitOlderDone,
                snapshotAt,
              };
    yield* Ref.set(origin, nextOrigin);
    if (snapshotRequired) {
      yield* Ref.set(lastAuthoritativeSession, null);
      yield* Queue.offer(reloadRequests, undefined);
    }
    if (deletedThreads.size > 0) {
      yield* Effect.forEach(
        deletedThreads,
        ([threadId, sequence]) => threads.forget({ environmentId, threadId }, sequence),
        { discard: true },
      ).pipe(Effect.forkIn(stateScope));
    }
    if (snapshotSession !== null && snapshotSession === subscription?.session) {
      yield* Ref.update(activeSubscription, (active) =>
        active?.session === snapshotSession
          ? { ...active, receivedAuthoritativeSnapshot: true }
          : active,
      );
    }
    if (next === initial && nextOrigin === previousOrigin) return;
    if (pendingLinkIds !== undefined && Option.isSome(next.snapshot)) {
      pendingLinkRows =
        pendingLinkIds.size === 0
          ? new Set()
          : new Set(next.snapshot.value.threads.filter((thread) => pendingLinkIds.has(thread.id)));
    } else if (pendingLinkRows.size > 0 && Option.isSome(next.snapshot)) {
      // A row that was replaced no longer waits for links, so saving does not wait for them either.
      pendingLinkRows = new Set(
        next.snapshot.value.threads.filter((thread) => pendingLinkRows.has(thread)),
      );
    }
    if (Option.isSome(next.snapshot)) {
      yield* Ref.set(
        latestLive,
        Option.some({ snapshot: next.snapshot.value, origin: nextOrigin }),
      );
      // Only now: a scope that closed earlier would have saved the partial rows still held there.
      if (receivedAuthoritativeSnapshot) partialRowEvents = undefined;
      updateRowsComplete();
    }
    if (next !== initial) yield* SubscriptionRef.set(state, next);
    if (snapshotSession !== null) {
      yield* Ref.set(lastAuthoritativeSession, snapshotSession);
    }
    if (
      (next.snapshot !== initial.snapshot || nextOrigin !== previousOrigin) &&
      Option.isSome(next.snapshot)
    ) {
      yield* Queue.offer(persistence, next.snapshot.value);
    }
  });

  const applyItems = Effect.fn("EnvironmentShellState.applyItems")(function* (
    entries: ReadonlyArray<readonly [RpcSession, OrchestrationV2ShellStreamItem]>,
  ) {
    // Buffer opening-session items until initialConfig validates environmentId and shell flags
    // so an unverified or wrong-environment socket cannot publish or cache rows under environmentId.
    const pending = yield* Ref.get(activeSubscription);
    if (
      pending?.verification !== undefined &&
      entries.some(([session]) => session === pending.session)
    ) {
      yield* Deferred.await(pending.verification);
    }
    yield* snapshotWriteLock.withPermit(
      Effect.gen(function* () {
        // Read under the lock: items buffered across a session change must not land on the
        // rows the next session loaded.
        const subscription = yield* Ref.get(activeSubscription);
        if (subscription?.verification === undefined) {
          return yield* applyLocked(entries, subscription);
        }
        const settled = yield* pollOpeningVerification(subscription.verification);
        if (Option.isNone(settled) || settled.value.kind !== "matched") return;
        yield* applyLocked(entries, { ...subscription, ...settled.value.config });
      }),
    );
  });

  const stateScope = yield* Effect.scope;

  let activeFill: Fiber.Fiber<void> | undefined;
  const cancelActiveFill = Effect.suspend(() => {
    const fill = activeFill;
    activeFill = undefined;
    return fill === undefined ? Effect.void : Fiber.interrupt(fill);
  });
  const fillDeferredPullRequests = Effect.fnUntraced(function* (
    source: DeferredShellSnapshot,
    applied: OrchestrationV2ShellSnapshot,
  ) {
    yield* cancelActiveFill;
    if (source.loadPullRequests === undefined) return;
    const arrivedRows = new Set(applied.threads);
    const arrivedIds = new Set(source.threads.map((thread) => thread.id));
    pendingLinkRows = new Set(applied.threads.filter((thread) => arrivedIds.has(thread.id)));
    updateRowsComplete();
    activeFill = yield* source.loadPullRequests.pipe(
      Effect.flatMap((linksByThreadId) =>
        writeFilledLinks(linksByThreadId, arrivedRows, arrivedIds),
      ),
      Effect.forkIn(stateScope),
    );
  });
  const writeFilledLinks = Effect.fnUntraced(
    function* (
      linksByThreadId: ReadonlyMap<ThreadId, ReadonlyArray<ThreadPullRequestLink>>,
      arrivedRows: ReadonlySet<OrchestrationV2ThreadShell>,
      arrivedIds: ReadonlySet<ThreadId>,
    ) {
      const filled = yield* SubscriptionRef.modify(
        state,
        (current): [Option.Option<OrchestrationV2ShellSnapshot>, EnvironmentShellState] => {
          if (Option.isNone(current.snapshot)) return [Option.none(), current];
          const snapshot = current.snapshot.value;
          let changed = false;
          const threads = snapshot.threads.map((thread) => {
            if (!arrivedRows.has(thread) || !arrivedIds.has(thread.id)) return thread;
            const links = linksByThreadId.get(thread.id);

            if (sameThreadPullRequests(thread.pullRequests, links)) return thread;
            changed = true;
            if (links === undefined) {
              const { pullRequests: _previous, ...row } = thread;
              return row;
            }
            return { ...thread, pullRequests: links };
          });
          const settled = current.pullRequestLinksPending
            ? { ...current, pullRequestLinksPending: false }
            : current;
          if (!changed) return [Option.none(), settled];
          const next = { ...snapshot, threads };
          return [Option.some(next), { ...settled, snapshot: Option.some(next) }];
        },
      );
      const live = yield* Ref.get(latestLive);
      if (Option.isSome(live)) {
        const snapshot = Option.getOrElse(filled, () => live.value.snapshot);
        yield* Ref.set(latestLive, Option.some({ snapshot, origin: live.value.origin }));
        yield* Queue.offer(persistence, snapshot);
      }
      pendingLinkRows = new Set();
      updateRowsComplete();
    },
    (effect) => snapshotWriteLock.withPermit(effect),
  );
  const fillPartialRows = Effect.fnUntraced(
    function* (stored: Option.Option<OrchestrationV2ShellSnapshot>) {
      const current = yield* SubscriptionRef.get(state);
      if (partialRowEvents === undefined || Option.isNone(current.snapshot)) return;
      if (Option.isNone(stored)) {
        // A resume never brings what these rows lack, so the server sends all of it again.
        yield* Ref.set(resumeProgress, { _tag: "tainted" });
        yield* Ref.set(origin, undefined);
        yield* Queue.offer(reloadRequests, undefined);
        return;
      }
      const shown = current.snapshot.value;
      const full = applyShellStreamEventsWithStatus(stored.value, partialRowEvents).snapshot;
      const { threads } = reuseUnchangedThreadShells(shown, full, { keepPendingLinks: false });
      const snapshot = { ...shown, threads, archivedThreads: full.archivedThreads };
      const live = yield* Ref.get(latestLive);
      if (Option.isSome(live)) {
        yield* Ref.set(latestLive, Option.some({ snapshot, origin: live.value.origin }));
      }
      if (
        full.threads === stored.value.threads &&
        full.archivedThreads === stored.value.archivedThreads &&
        shown.projects === Option.getOrUndefined(cachedSnapshot)?.projects
      ) {
        lastPersisted = { snapshot, origin: cachedOrigin };
      }
      // Only now: a scope that closed earlier would have saved the partial rows still held there.
      partialRowEvents = undefined;
      updateRowsComplete();
      yield* SubscriptionRef.update(state, (latest) => ({
        ...latest,
        snapshot: Option.some(snapshot),
        pullRequestLinksPending: false,
      }));
      if (Option.isSome(live)) yield* Queue.offer(persistence, snapshot);
    },
    (effect) => snapshotWriteLock.withPermit(effect),
  );
  if (Option.isSome(cached) && Option.isSome(cachedSnapshot)) {
    if (cached.value.loadFull === undefined) {
      yield* fillDeferredPullRequests(cached.value, cachedSnapshot.value);
    } else {
      activeFill = yield* cached.value.loadFull.pipe(
        Effect.flatMap(fillPartialRows),
        Effect.forkIn(stateScope),
      );
    }
  }

  const applyHttpSnapshot = Effect.fnUntraced(function* (
    loaded: ShellSnapshotLoader.ShellHttpSnapshot,
    source: RpcSession | null,
    session: RpcSession | undefined,
  ) {
    const { projectIdentities: _identities, ...deferred } = loaded;
    yield* cancelActiveFill;
    const previous = yield* SubscriptionRef.get(state);
    const snapshot = reuseUnchangedThreadShells(
      Option.getOrNull(previous.snapshot),
      withoutDeferredPullRequests(deferred),
    );
    const pendingLinkIds = new Set(
      deferred.loadPullRequests === undefined ? [] : deferred.threads.map((thread) => thread.id),
    );
    const committed = yield* snapshotWriteLock.withPermit(
      Effect.flatMap(Ref.get(activeSubscription), (subscription) =>
        applyLocked(
          [[source, { kind: "snapshot", snapshot }]],
          subscription,
          pendingLinkIds,
          session,
        ),
      ).pipe(Effect.andThen(SubscriptionRef.get(state))),
    );
    if (Option.isSome(committed.snapshot)) {
      yield* fillDeferredPullRequests(deferred, committed.snapshot.value);
    }
  }, Effect.uninterruptible);

  /**
   * One request to the HTTP shell route. Held rows that may resume name their cursor, so the
   * server answers that they still can, in a few bytes, or sends the snapshot that replaces them.
   */
  const loadOverHttp = Effect.fn("EnvironmentShellState.loadOverHttp")(function* (
    prepared: PreparedConnection,
    omissions: ShellOmissions,
    resumable: OrchestrationV2ShellSnapshot | undefined,
    source: RpcSession | null,
    session: Effect.Effect<RpcSession | undefined>,
    onResponse?: Effect.Effect<void>,
  ) {
    // HTTP and the socket must agree, or omitted children would return through the socket.
    const answer = yield* snapshotLoader.load(prepared, {
      omitIdleSubagents: omissions.omitIdleSubagents,
      omitOlderDone: omissions.omitOlderDone,
      ...(resumable === undefined ? {} : { resumeFrom: resumable.snapshotSequence }),
      ...(resumable?.eventLogId === undefined ? {} : { eventLogId: resumable.eventLogId }),
      ...(onResponse === undefined ? {} : { onResponse }),
    });
    if (Option.isNone(answer)) return { kind: "failed" } satisfies HttpShellOutcome;
    if ("resumable" in answer.value) return { kind: "resumable" } satisfies HttpShellOutcome;
    yield* applyHttpSnapshot(answer.value, source, yield* session);
    return {
      kind: "snapshot",
      projectIdentities: answer.value.projectIdentities,
    } satisfies HttpShellOutcome;
  });

  // A descriptor that names its shell flags gets the shell asked for once the connection is
  // prepared. On a direct route with an opening socket, the shell subscription is pipelined with
  // the initial config instead of racing a second HTTP snapshot to the same host. The server run
  // is only in the config, so a `resumable` answer is checked against it there.
  const canPipelineDirectSocket = (prepared: PreparedConnection | null) =>
    supervisor.openingSession !== undefined &&
    prepared !== null &&
    prepared.connectionMethod !== "relay" &&
    descriptorShellOmissions(prepared.descriptor) !== null;
  const earlyLoad = yield* SynchronizedRef.make<EarlyShellLoad | null>(null);
  const useEarlyLoad = (prepared: PreparedConnection | null, claim?: RpcSession) =>
    SynchronizedRef.modifyEffect(
      earlyLoad,
      Effect.fnUntraced(function* (current) {
        // A rotated credential replaces the prepared connection of a session that stays up.
        if (current !== null && prepared !== null && sameConnection(current.prepared, prepared)) {
          if (current.fiber === null) return [null, { prepared, fiber: null }] as const;
          const claimed = yield* Ref.get(current.session);
          if (claim !== undefined) yield* Ref.set(current.session, claim);
          const next: ActiveEarlyShellLoad = { ...current, prepared };
          // A claimed load that still runs is handed out again. A second request could
          // answer first, and this one would then replace its rows under a passed cursor.
          const done = next.fiber.pollUnsafe() !== undefined;
          return [claimed !== undefined && done ? null : next, next] as const;
        }
        if (current !== null && current.fiber !== null) yield* Fiber.interrupt(current.fiber);
        const omissions = descriptorShellOmissions(prepared?.descriptor);
        if (prepared === null || omissions === null || canPipelineDirectSocket(prepared)) {
          return [null, null] as const;
        }
        // The opening socket validates a resumable cursor itself, so a request would be wasted.
        if (
          supervisor.openingSession !== undefined &&
          Option.isSome((yield* SubscriptionRef.get(state)).snapshot) &&
          originMayResume(yield* Ref.get(origin), omissions, yield* Clock.currentTimeMillis)
        ) {
          return [null, { prepared, fiber: null }] as const;
        }
        // Items a closed session still has in flight must not land on the rows this loads.
        yield* replaceActiveSubscription(null);
        const held = yield* SubscriptionRef.get(state);
        const resumable =
          Option.isSome(held.snapshot) &&
          originMayResume(yield* Ref.get(origin), omissions, yield* Clock.currentTimeMillis)
            ? held.snapshot.value
            : undefined;
        const session = yield* Ref.make(claim);
        const responseStarted = yield* Deferred.make<void>();
        const fiber = yield* loadOverHttp(
          prepared,
          omissions,
          resumable,
          null,
          Ref.get(session),
          Deferred.succeed(responseStarted, undefined).pipe(Effect.asVoid),
        ).pipe(Effect.forkIn(stateScope));
        const next: ActiveEarlyShellLoad = {
          prepared,
          omissions,
          fiber,
          responseStarted,
          session,
        };
        return [next, next] as const;
      }),
    ).pipe(
      // Covers the store too. A cancel that lands during the wait above would otherwise take
      // effect before the store, and the load just started would run on with no record.
      Effect.uninterruptible,
    );
  /**
   * The socket can validate a held cursor itself. When it needs a full snapshot, the HTTP load has
   * until shortly after the socket opens to return headers. A response that has started is finished,
   * since the socket would download the same snapshot again.
   */
  const awaitEarlyLoad = Effect.fnUntraced(function* (
    early: ActiveEarlyShellLoad,
    heldRowsResume: boolean,
    omissions: ShellOmissions,
    session: RpcSession,
  ) {
    const answered = early.fiber.pollUnsafe();
    if (answered !== undefined) return answered;
    if (!heldRowsResume && sameOmissions(early.omissions, omissions)) {
      const grace = session.opened.pipe(
        Effect.matchEffect({
          onSuccess: () =>
            Deferred.await(early.responseStarted).pipe(
              Effect.timeoutOption("30 millis"),
              Effect.flatMap((started) =>
                Option.isSome(started) ? session.closed.pipe(Effect.ignore) : Effect.void,
              ),
            ),
          onFailure: () => Effect.void,
        }),
      );
      const completed = yield* Effect.raceFirst(
        Fiber.await(early.fiber).pipe(Effect.asSome),
        grace.pipe(Effect.as(Option.none<Exit.Exit<HttpShellOutcome>>())),
      );
      if (Option.isSome(completed)) return completed.value;
    }
    // Returns after an answer that is being applied has finished, so the cursor below is read
    // from rows that no longer change under it.
    yield* Fiber.interrupt(early.fiber);
    return yield* Fiber.await(early.fiber);
  });

  yield* SubscriptionRef.changes(supervisor.prepared).pipe(
    // Reads the connection of this moment: a change handled late must not start a load for a
    // connection that ended, which would also drop the items of the session that replaced it.
    Stream.runForEach(() =>
      SubscriptionRef.get(supervisor.prepared).pipe(
        Effect.flatMap((prepared) => useEarlyLoad(Option.getOrNull(prepared))),
      ),
    ),
    Effect.forkScoped,
  );

  const resubscriptions = Stream.merge(
    Stream.fromQueue(reloadRequests),
    Option.match(wakeups, {
      onNone: () => Stream.never,
      onSome: (service) =>
        service.changes.pipe(Stream.filter(ConnectionWakeups.shouldResubscribeAfterWakeup)),
    }),
  );

  const verifiedConfigs = new WeakMap<RpcSession, ShellConfig>();

  yield* setSynchronizing;
  yield* Effect.forkScoped(
    subscribeDynamicWithSession(
      ORCHESTRATION_V2_WS_METHODS.subscribeShell,
      Effect.fn("EnvironmentShellState.makeSubscribeInput")(function* (session) {
        const previousSubscription = yield* Ref.get(activeSubscription);
        if (
          previousSubscription !== null &&
          previousSubscription.session !== session &&
          previousSubscription.verification !== undefined
        ) {
          yield* Deferred.succeed(previousSubscription.verification, { kind: "rejected" });
        }
        const currentPrepared = Option.getOrNull(yield* SubscriptionRef.get(supervisor.prepared));
        const descriptorOmissions = descriptorShellOmissions(currentPrepared?.descriptor);
        let config: ShellConfig;
        let verification: Deferred.Deferred<OpeningVerification> | undefined;
        let reloadQueued = false;
        const queueMismatchReload = Effect.suspend(() => {
          if (reloadQueued) return Effect.void;
          reloadQueued = true;
          return Ref.set(origin, undefined).pipe(
            Effect.andThen(Queue.offer(reloadRequests, undefined)),
          );
        });
        const verified = verifiedConfigs.get(session);
        if (verified !== undefined) {
          config = verified;
        } else if (descriptorOmissions !== null && supervisor.openingSession !== undefined) {
          const held = yield* Ref.get(origin);
          const assumedGeneration =
            Option.isSome((yield* SubscriptionRef.get(state)).snapshot) &&
            originMayResume(held, descriptorOmissions, yield* Clock.currentTimeMillis)
              ? held.generation
              : null;
          config = { ...descriptorOmissions, generation: assumedGeneration };
          verification = yield* Deferred.make<OpeningVerification>();
          const currentVerification = verification;
          const openingSessionRef = supervisor.openingSession;
          const sessionSuperseded = SubscriptionRef.changes(openingSessionRef).pipe(
            Stream.filter((opening) => Option.getOrNull(opening) !== session),
            Stream.filterEffect(() =>
              SubscriptionRef.get(supervisor.session).pipe(
                Effect.map((active) => Option.getOrNull(active) !== session),
              ),
            ),
            Stream.runHead,
            Effect.andThen(Effect.fail(undefined)),
          );
          // Verify live config identity and flags in parallel; applyItems buffers until settled.
          yield* Effect.raceFirst(
            session.initialConfig,
            Effect.raceFirst(session.closed, sessionSuperseded),
          ).pipe(
            Effect.matchEffect({
              onFailure: () =>
                Deferred.succeed(currentVerification, { kind: "rejected" }).pipe(Effect.asVoid),
              onSuccess: (serverConfig) => {
                if (serverConfig.environment.environmentId !== environmentId) {
                  return Deferred.succeed(currentVerification, { kind: "rejected" }).pipe(
                    Effect.asVoid,
                  );
                }
                const live = shellConfig(serverConfig);
                verifiedConfigs.set(session, live);
                if (
                  sameOmissions(descriptorOmissions, live) &&
                  (assumedGeneration === null || assumedGeneration === live.generation)
                ) {
                  return Deferred.succeed(currentVerification, {
                    kind: "matched",
                    config: live,
                  }).pipe(Effect.asVoid);
                }
                return Deferred.succeed(currentVerification, {
                  kind: "mismatched",
                  config: live,
                }).pipe(
                  Effect.andThen(
                    Effect.gen(function* () {
                      const active = yield* Ref.get(activeSubscription);
                      if (
                        active?.session !== session ||
                        active.verification !== currentVerification
                      ) {
                        return;
                      }
                      yield* queueMismatchReload;
                    }),
                  ),
                );
              },
            }),
            Effect.ensuring(
              Deferred.succeed(currentVerification, { kind: "rejected" }).pipe(Effect.asVoid),
            ),
            Effect.forkIn(stateScope),
          );
        } else {
          config = shellConfig(
            Option.getOrUndefined(yield* session.initialConfig.pipe(Effect.option)) ?? {},
          );
          verifiedConfigs.set(session, config);
        }
        // The same live session, or a new session to the same server run after these rows (in
        // memory or cached) synchronized from a recent snapshot with the same omissions, resumes
        // from the cursor.
        const heldRowsResume = Effect.gen(function* () {
          if (Option.isNone((yield* SubscriptionRef.get(state)).snapshot)) return false;
          if ((yield* Ref.get(lastAuthoritativeSession)) === session) return true;
          const resumable = yield* Ref.get(origin);
          return (
            originMayResume(resumable, config, yield* Clock.currentTimeMillis) &&
            resumable.generation === config.generation
          );
        });
        const early = yield* useEarlyLoad(currentPrepared, session);
        const earlyExit =
          early === null
            ? null
            : yield* awaitEarlyLoad(early, yield* heldRowsResume, config, session);
        if (verification !== undefined) {
          const settled = yield* pollOpeningVerification(verification);
          if (Option.isSome(settled)) {
            if (settled.value.kind === "matched") {
              config = settled.value.config;
              verification = undefined;
            } else if (settled.value.kind === "mismatched") {
              config = settled.value.config;
              verification = undefined;
              yield* Ref.set(origin, undefined);
            }
          }
        }
        // Rows loaded with the descriptor's omissions are not kept when the live config differs.
        let loaded =
          early !== null && earlyExit !== null && sameOmissions(early.omissions, config)
            ? Exit.isSuccess(earlyExit)
              ? earlyExit.value
              : ({ kind: "failed" } satisfies HttpShellOutcome)
            : null;
        yield* replaceActiveSubscription({
          session,
          ...config,
          ...(verification === undefined ? {} : { verification }),
        });
        if (verification !== undefined) {
          const settled = yield* pollOpeningVerification(verification);
          if (Option.isSome(settled) && settled.value.kind === "mismatched") {
            yield* queueMismatchReload;
          }
        }
        yield* Ref.set(awaitingCompletion, true);
        yield* setSynchronizing;
        if (loaded?.kind === "snapshot") yield* Ref.set(lastAuthoritativeSession, session);

        // Anything that cannot resume reloads the HTTP snapshot so a valid cursor cannot
        // preserve incomplete cached data. A `resumable` answer is checked again too: the
        // server run, or the age of the rows, can rule them out.
        const resumingHeldRows = loaded?.kind !== "snapshot" && (yield* heldRowsResume);
        if (
          !resumingHeldRows &&
          (loaded === null || loaded.kind === "resumable") &&
          !canPipelineDirectSocket(currentPrepared)
        ) {
          const prepared = yield* SubscriptionRef.get(supervisor.prepared).pipe(
            Effect.flatMap(
              Option.match({
                onSome: Effect.succeed,
                onNone: () =>
                  SubscriptionRef.changes(supervisor.prepared).pipe(
                    Stream.filter(Option.isSome),
                    Stream.map((value) => value.value),
                    Stream.runHead,
                    Effect.map(Option.getOrThrow),
                  ),
              }),
            ),
          );
          loaded = yield* loadOverHttp(
            prepared,
            config,
            undefined,
            session,
            Effect.succeed(session),
          );
        }

        const current = yield* SubscriptionRef.get(state);
        const omission = {
          ...(config.omitIdleSubagents ? { omitIdleSubagents: true as const } : {}),
          // Rows cached without this hold more, never less, so they still resume.
          ...(config.omitOlderDone
            ? { omitOlderDone: true as const, omitOlderDelegatedTasks: true as const }
            : {}),
          compactShell: true as const,
          compactIds: true as const,
          acceptShellDeltas: true as const,
          acceptArtifactChanges: true as const,
        };
        if (Option.isNone(current.snapshot) || !(resumingHeldRows || loaded?.kind === "snapshot")) {
          return { ...omission, requestCompletionMarker: true as const };
        }
        const afterSequence = current.snapshot.value.snapshotSequence;
        yield* Ref.update(activeSubscription, (active) =>
          active?.session === session ? { ...active, afterSequence } : active,
        );
        return {
          afterSequence,
          ...(current.snapshot.value.eventLogId === undefined
            ? {}
            : { eventLogId: current.snapshot.value.eventLogId }),
          // Only rows the client already held may be refused; a cursor from the snapshot just
          // loaded falls back to the socket snapshot, so a refusal cannot loop.
          ...(resumingHeldRows ? { httpSnapshotFallback: true as const } : {}),
          // No stream item has touched the snapshot just loaded, so its identities still hold.
          ...(loaded?.kind === "snapshot" && loaded.projectIdentities !== undefined
            ? { knownProjectIdentities: loaded.projectIdentities }
            : {}),
          ...omission,
          requestCompletionMarker: true as const,
        };
      }),
      {
        // A defect parks the stream, so resubscribe after a backoff rather than wait for a wakeup.
        onDefect: (cause) =>
          setStreamError(Cause.squash(cause)).pipe(
            Effect.andThen(Effect.sleep(subscriptionRetryDelay("250 millis", defectRetries++))),
            Effect.andThen(Queue.offer(reloadRequests, undefined)),
          ),
        onExpectedFailure: (cause) => setStreamError(Cause.squash(cause)),
        retryExpectedFailureAfter: "250 millis",
        resubscribe: resubscriptions,
        includeOpeningSession: true,
      },
    ).pipe(
      Stream.runForEachArray((entries) =>
        applyItems(entries).pipe(
          Effect.andThen(
            Effect.sync(() => {
              defectRetries = 0;
            }),
          ),
        ),
      ),
    ),
  );
  yield* SubscriptionRef.changes(supervisor.state).pipe(
    Stream.runForEach((connectionState) => {
      switch (connectionProjectionPhase(connectionState)) {
        case "synchronizing":
          return Effect.gen(function* () {
            const [waiting, current, active] = yield* Effect.all([
              Ref.get(awaitingCompletion),
              SubscriptionRef.get(state),
              Ref.get(activeSubscription),
            ]);
            if (
              !waiting &&
              active !== null &&
              current.status === "live" &&
              current.commandHistory?.synchronizedSession === active.session
            ) {
              return;
            }
            yield* setSynchronizing;
          });
        case "disconnected":
          return setDisconnected;
        case "ready":
          return setReady;
      }
    }),
    Effect.forkScoped,
  );

  return state;
});

/**
 * Every environment's shell, synced once per environment and shared by everyone reading it.
 * The sync starts with the first reader and stops an idle TTL after the last one leaves, and it
 * restarts when the environment is registered again.
 */
export class EnvironmentShells extends Context.Service<
  EnvironmentShells,
  {
    /** The environment's shell state, then each change, for as long as the stream runs. */
    readonly changes: (environmentId: EnvironmentId) => Stream.Stream<EnvironmentShellState>;
  }
>()("@supaterm/client-runtime/state/environmentShells") {}

// A reader that leaves and returns within this time keeps the sync instead of reloading it.
const IDLE_TIME_TO_LIVE = "30 seconds";

const make = Effect.gen(function* () {
  const states = yield* RcMap.make({
    lookup: Effect.fn("EnvironmentShells.sync")(function* (environmentId: EnvironmentId) {
      const state = yield* SubscriptionRef.make(EMPTY_SHELL_STATE);
      const sync = Effect.gen(function* () {
        let held = yield* SubscriptionRef.get(state);
        const shell = yield* makeEnvironmentShellState(held.removedAt);
        yield* SubscriptionRef.changes(shell).pipe(
          Stream.runForEach((next) => {
            // A resume can deliver tag changes and removals before its completion marker.
            if (
              next.generation === 0 &&
              Option.isSome(held.snapshot) &&
              (shellSnapshotSequence(next) ?? 0) <= held.snapshot.value.snapshotSequence
            ) {
              return SubscriptionRef.set(state, {
                ...next,
                snapshot: held.snapshot,
                removedAt: held.removedAt,
                status: next.status === "empty" ? "cached" : next.status,
              });
            }
            held = EMPTY_SHELL_STATE;
            return SubscriptionRef.set(state, next);
          }),
        );
      }).pipe(Effect.scoped);
      yield* followStreamInEnvironment(environmentId, Stream.fromEffect(sync), {
        onRemoved: Stream.fromEffect(SubscriptionRef.set(state, EMPTY_SHELL_STATE)),
      }).pipe(Stream.runDrain, Effect.forkScoped);
      return state;
    }),
    idleTimeToLive: IDLE_TIME_TO_LIVE,
  });
  return EnvironmentShells.of({
    changes: (environmentId) =>
      Stream.unwrap(Effect.map(RcMap.get(states, environmentId), SubscriptionRef.changes)),
  });
});

export const layer = Layer.effect(EnvironmentShells, make);
