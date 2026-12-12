import {
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@supaterm/contracts";

import {
  isCodexMarkerOnlyMarkdown,
  leadingVisualization,
} from "@supaterm/shared/codexMarkdownDirectives";
import { htmlRenderFromToolItem } from "@supaterm/shared/toolOutput";

import * as Predicate from "effect/Predicate";
import type { ThreadStructureTurnItem } from "./models.ts";

const WORKSPACE_PREPARATION_INPUT = "Preparing workspace";

export function projectRenderedReply(
  row: OrchestrationV2ProjectedTurnItem,
  previous: OrchestrationV2ProjectedTurnItem,
): OrchestrationV2ProjectedTurnItem | null {
  const item = row.item;
  if (
    item.type !== "assistant_message" ||
    item.runId === null ||
    previous.sourceThreadId !== row.sourceThreadId ||
    previous.item.runId !== item.runId ||
    previous.item.type !== "dynamic_tool" ||
    previous.item.status !== "completed"
  )
    return row;
  const reference = leadingVisualization(item.text);
  if (reference === undefined || !htmlRenderFromToolItem(previous.item)) return row;
  if (reference === "pending" && !item.streaming) return row;
  const input = previous.item.input;
  if (
    reference !== "pending" &&
    Predicate.isObject(input) &&
    typeof input.path === "string" &&
    input.path !== reference.path
  )
    return row;
  const text = reference === "pending" ? "" : reference.text;
  return text || item.streaming || item.attachments?.length
    ? { ...row, item: { ...item, text } }
    : null;
}

export function turnItemIsWorkspacePreparation(item: OrchestrationV2TurnItem): boolean {
  return (
    (item.type === "command_execution" && item.input === WORKSPACE_PREPARATION_INPUT) ||
    (item.status === "cancelled" &&
      (item.type === "run_interrupt_request" ||
        item.type === "run_interrupt_result" ||
        (item.type === "error" &&
          item.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE)))
  );
}

/** A reply with nothing to show: withdrawn after a retry replaced it, or only Codex markers. */
export function turnItemIsHiddenReply(item: OrchestrationV2TurnItem): boolean {
  if (item.type !== "assistant_message" || item.attachments?.length) return false;
  return (
    (item.status === "cancelled" && item.text.length === 0) || isCodexMarkerOnlyMarkdown(item.text)
  );
}

export function workspacePreparationRetryRunIds(
  runs: ReadonlyArray<
    Pick<OrchestrationV2Run, "id" | "status" | "startedAt" | "workspacePreparation">
  >,
  items: ReadonlyArray<ThreadStructureTurnItem>,
): ReadonlySet<OrchestrationV2Run["id"]> {
  const stoppedRuns = new Map<OrchestrationV2Run["id"], "failed" | "interrupted">();
  for (const run of runs) {
    if (run.workspacePreparation === undefined) continue;
    if (
      run.status === "failed" ||
      (run.status === "interrupted" &&
        run.startedAt === null &&
        run.workspacePreparation.type === "worktree")
    ) {
      stoppedRuns.set(run.id, run.status);
    }
  }
  const retryable = new Set<OrchestrationV2Run["id"]>();
  if (stoppedRuns.size === 0) return retryable;
  for (const item of items) {
    if (item.runId === null) continue;
    const runStatus = stoppedRuns.get(item.runId);
    if (
      (runStatus === "failed" &&
        item.type === "error" &&
        item.status === "failed" &&
        item.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE) ||
      (runStatus === "interrupted" &&
        item.type === "command_execution" &&
        item.input === WORKSPACE_PREPARATION_INPUT &&
        item.status === "interrupted")
    ) {
      retryable.add(item.runId);
    }
  }
  return retryable;
}
