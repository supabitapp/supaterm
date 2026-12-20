import {
  workflowRunState,
  type WorkflowRunNode,
  type WorkflowRunTone,
} from "@supaterm/client-runtime/workflows";
import { useGT, useMessages } from "gt-react";

// Past this long without a change, a run that says it is working is worth a second look.
const QUIET_MS = 15 * 60_000;

export const WORKFLOW_TONE_TEXT: Record<WorkflowRunTone, string> = {
  input: "text-warning-foreground",
  failed: "text-destructive-foreground",
  working: "text-foreground",
  quiet: "text-muted-foreground",
  done: "text-muted-foreground",
};

/**
 * What a run is doing, in a few words, and since when: the step it is on while it works, else its
 * state. The time is when that began, so a row says each age once.
 */
export function useWorkflowRunPhase(
  node: WorkflowRunNode,
  nowMs: number,
): {
  readonly text: string;
  readonly tone: WorkflowRunTone;
  readonly since: string;
} {
  const gt = useGT();
  const m = useMessages();
  const { run } = node;
  const state = workflowRunState(node, m);
  const ended = run.endedAt !== null;
  const step = run.progress?.step ?? null;
  // Only while it works: a queued or sleeping run says so, not the step it last ran.
  const onStep = !ended && step !== null && state.tone === "working";
  // Quiet since the run last changed or its current step began, whichever is later.
  const changedMs = Math.max(
    Date.parse(run.updatedAt),
    step === null ? 0 : Date.parse(step.startedAt),
  );
  const stalled = !ended && state.tone === "working" && nowMs - changedMs > QUIET_MS;
  const text = onStep ? step.name.replaceAll(/[-_]/g, " ") : state.word;
  return {
    text: stalled ? `${text} · ${gt`may be stalled`}` : text,
    tone: stalled ? "input" : state.tone,
    since: ended ? (run.endedAt ?? run.updatedAt) : onStep ? step.startedAt : run.updatedAt,
  };
}
