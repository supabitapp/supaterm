import type {
  ProviderSessionId,
  ProviderThreadId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurnTokenUsage,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
} from "@supaterm/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { modelSelectionsEqual } from "@supaterm/shared/model";
import type * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";

const BACKGROUND_COMPACTION_START_RATIO = 0.65;

export interface BackgroundCompactionSource {
  readonly appThreadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly providerSessionId: ProviderSessionId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly sourceNativeThreadId: string;
  readonly modelSelection: ModelSelection;
  readonly requiresUnpinnedHead: boolean;
  readonly usedTokensAtCut: number;
}

export interface BackgroundCompactionStart {
  readonly appThreadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
}

export interface PreparedBackgroundCompaction extends BackgroundCompactionSource {
  readonly prepared: ProviderAdapter.ProviderAdapterPreparedCompaction;
}

export function shouldPrepareBackgroundCompaction(
  usage: OrchestrationV2ProviderTurnTokenUsage | undefined,
  sessionThreshold?: number,
  retainedTokens = 0,
): boolean {
  const threshold = usage?.autoCompactThreshold ?? sessionThreshold;
  return (
    usage !== undefined &&
    threshold !== undefined &&
    usage.usedTokens - retainedTokens >=
      BACKGROUND_COMPACTION_START_RATIO * (threshold - retainedTokens)
  );
}

export function invalidatesBackgroundCompaction(
  source: BackgroundCompactionSource | BackgroundCompactionStart,
  event: OrchestrationV2DomainEvent,
): boolean {
  const starting = !("sourceNativeThreadId" in source);
  switch (event.type) {
    case "provider-thread.updated":
      return (
        event.payload.id === source.providerThreadId &&
        (starting ||
          event.payload.providerSessionId !== source.providerSessionId ||
          event.payload.nativeThreadRef?.nativeId !== source.sourceNativeThreadId ||
          (source.requiresUnpinnedHead && event.payload.nativeConversationHeadRef !== null))
      );
    case "turn-item.updated":
      return (
        event.payload.type === "compaction" &&
        event.payload.providerThreadId === source.providerThreadId
      );
    case "run.created":
      return (
        event.threadId === source.appThreadId &&
        (starting ||
          event.payload.providerThreadId !== source.providerThreadId ||
          !modelSelectionsEqual(event.payload.modelSelection, source.modelSelection))
      );
    case "thread.model-selection-updated":
      return (
        event.threadId === source.appThreadId &&
        (starting || !modelSelectionsEqual(event.payload.modelSelection, source.modelSelection))
      );
    case "provider-session.detached":
      return (
        event.threadId === source.appThreadId &&
        (starting || event.payload.providerSessionId === source.providerSessionId)
      );
    case "provider-session.updated":
      return (
        event.threadId === source.appThreadId &&
        (starting || event.payload.id === source.providerSessionId) &&
        (event.payload.status === "stopped" || event.payload.status === "error")
      );
    case "run.updated":
      return (
        event.payload.providerThreadId === source.providerThreadId &&
        (event.payload.status === "interrupted" || event.payload.status === "rolled_back")
      );
    case "thread.archived":
    case "thread.deleted":
    case "thread.provider-switched":
      return event.threadId === source.appThreadId;
    default:
      return false;
  }
}

export function backgroundCompactionMatches(
  source: BackgroundCompactionSource,
  current: {
    readonly providerThread: OrchestrationV2ProviderThread;
    readonly run: Pick<OrchestrationV2Run, "providerInstanceId" | "modelSelection">;
  },
): boolean {
  return (
    current.providerThread.id === source.providerThreadId &&
    current.providerThread.providerSessionId === source.providerSessionId &&
    current.providerThread.nativeThreadRef?.nativeId === source.sourceNativeThreadId &&
    (!source.requiresUnpinnedHead || current.providerThread.nativeConversationHeadRef === null) &&
    current.run.providerInstanceId === source.providerInstanceId &&
    modelSelectionsEqual(current.run.modelSelection, source.modelSelection)
  );
}

export function providerThreadUsageByRun(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "runs" | "attempts" | "providerTurns" | "turnItems"
  >,
  providerThreadId: ProviderThreadId,
  beforeRunOrdinal: number,
): ReadonlyArray<OrchestrationV2ProviderTurnTokenUsage> {
  const ordinalOf = new Map(
    projection.runs.flatMap((run) =>
      run.status === "rolled_back" ? [] : [[run.id, run.ordinal] as const],
    ),
  );
  const compactedAt = Math.max(
    -Infinity,
    ...projection.turnItems.flatMap((item) => {
      const ordinal = item.runId === null ? undefined : ordinalOf.get(item.runId);
      return item.type === "compaction" &&
        item.status === "completed" &&
        item.providerThreadId === providerThreadId &&
        ordinal !== undefined &&
        ordinal < beforeRunOrdinal
        ? [ordinal]
        : [];
    }),
  );
  const runOrdinalByAttempt = new Map(
    projection.attempts.flatMap((attempt) => {
      const ordinal = ordinalOf.get(attempt.runId);
      return ordinal === undefined || ordinal >= beforeRunOrdinal || ordinal < compactedAt
        ? []
        : [[attempt.id, ordinal] as const];
    }),
  );
  const latestByRun = new Map<number, OrchestrationV2ProviderTurnTokenUsage>();
  for (const turn of projection.providerTurns) {
    const ordinal =
      turn.runAttemptId === null ? undefined : runOrdinalByAttempt.get(turn.runAttemptId);
    if (turn.providerThreadId !== providerThreadId || ordinal === undefined) continue;
    const usage = turn.tokenUsage;
    const current = latestByRun.get(ordinal);
    if (
      usage !== undefined &&
      (current === undefined || Date.parse(usage.updatedAt) >= Date.parse(current.updatedAt))
    ) {
      latestByRun.set(ordinal, usage);
    }
  }
  return [...latestByRun.entries()]
    .toSorted(([left], [right]) => left - right)
    .map(([, usage]) => usage);
}

export function backgroundCompactionTokenCounts(
  compaction: PreparedBackgroundCompaction,
  latest: OrchestrationV2ProviderTurnTokenUsage | undefined,
) {
  const { afterTokenCount, tokensAtCut } = compaction.prepared;
  if (afterTokenCount === undefined || latest === undefined) return undefined;
  // Usage when the copy was started can be past a cut placed behind work still in flight.
  const tailTokens = Math.max(0, latest.usedTokens - (tokensAtCut ?? compaction.usedTokensAtCut));
  return { beforeTokenCount: latest.usedTokens, afterTokenCount: afterTokenCount + tailTokens };
}

export function backgroundCompactionApplyReason(input: {
  readonly compaction: PreparedBackgroundCompaction;
  readonly message: "compaction" | "other_slash" | "normal";
  readonly usageByRun: ReadonlyArray<OrchestrationV2ProviderTurnTokenUsage>;
  readonly sessionThreshold?: number | undefined;
}): "compaction_command" | "compaction_due" | "does_not_fit" | null {
  if (input.message === "other_slash") return null;
  const latest = input.usageByRun.at(-1);
  const threshold = latest?.autoCompactThreshold ?? input.sessionThreshold;
  if (input.compaction.prepared.afterTokenCount !== undefined) {
    const counts = backgroundCompactionTokenCounts(input.compaction, latest);
    if (counts === undefined || threshold === undefined) return null;
    if (counts.afterTokenCount >= threshold) return "does_not_fit";
  }
  if (input.message === "compaction") return "compaction_command";
  const previous = input.usageByRun.at(-2);
  if (latest === undefined || previous === undefined || threshold === undefined) return null;
  const growth = Math.max(0, latest.usedTokens - previous.usedTokens);
  return latest.usedTokens + growth >= threshold ? "compaction_due" : null;
}
