import {
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@supaterm/contracts";

import { isCodexMarkerOnlyMarkdown } from "@supaterm/shared/codexMarkdownDirectives";
import { htmlRenderFromToolItem } from "@supaterm/shared/toolOutput";

import type { ThreadStructureTurnItem, ThreadStructureVisibleTurnItem } from "./models.ts";

const WORKSPACE_PREPARATION_INPUT = "Preparing workspace";

const VISUALIZE_REFERENCE = /^\uE200visualize\uE202([^\r\n\uE201]+)\uE201[ \t]*(?:(?:\r?\n)+|$)/;

export function projectRenderedReply<Row extends ThreadStructureVisibleTurnItem>(
  row: Row,
  previous: Row,
): Row | null {
  const item = row.item;
  if (
    item.type !== "assistant_message" ||
    !("text" in item) ||
    typeof item.text !== "string" ||
    item.runId === null ||
    previous.sourceThreadId !== row.sourceThreadId ||
    previous.item.runId !== item.runId ||
    previous.item.type !== "dynamic_tool" ||
    previous.item.status !== "completed"
  )
    return row;
  const marker = VISUALIZE_REFERENCE.exec(item.text);
  if (!marker || !htmlRenderFromToolItem(previous.item)) return row;
  try {
    const ref: unknown = JSON.parse(marker[1]!);
    if (
      !ref ||
      typeof ref !== "object" ||
      !("path" in ref) ||
      typeof ref.path !== "string" ||
      !ref.path.endsWith(".html")
    )
      return row;
  } catch {
    return row;
  }
  const text = item.text.slice(marker[0].length);
  return text || item.attachments?.length ? { ...row, item: { ...item, text } } : null;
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
