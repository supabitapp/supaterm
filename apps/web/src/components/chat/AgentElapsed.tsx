import {
  workflowMemberCachedLabel,
  type RuntimeSubagent,
} from "@supaterm/client-runtime/state/subagentRuntime";
import { isOrchestrationV2WorkActive } from "@supaterm/contracts";
import { deriveSubagentElapsedMs } from "@supaterm/shared/orchestrationTiming";
import { tickTextContent } from "~/lib/tickTextContent";
import { msg, useMessages } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

export function formatElapsedSeconds(totalSeconds: number, resolve: MessageResolver): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) {
    return resolve(msg({ context: "elapsed time, seconds" })`${{ seconds }}s`);
  }
  const hours = Math.floor(minutes / 60);
  if (hours === 0) {
    return resolve(
      msg({
        context: "elapsed time, minutes and seconds",
      })`${{ minutes }}m ${{ seconds: String(seconds % 60).padStart(2, "0") }}s`,
    );
  }
  return resolve(
    msg({
      context: "elapsed time, hours and minutes",
    })`${{ hours }}h ${{ minutes: String(minutes % 60).padStart(2, "0") }}m`,
  );
}

/**
 * Elapsed time for the current activation. Live agents self-tick via DOM
 * writes (zero React commits per tick); settled agents freeze at completedAt.
 */
export function AgentElapsed({
  agent,
}: {
  agent: Pick<RuntimeSubagent, "status" | "startedAt" | "completedAt">;
}) {
  const m = useMessages();
  const live = isOrchestrationV2WorkActive(agent.status);
  const { status, startedAt, completedAt } = agent;
  if (deriveSubagentElapsedMs(agent, 0) === null) {
    return null;
  }
  return (
    <span
      ref={tickTextContent((nowMs) => {
        const elapsedMs = deriveSubagentElapsedMs({ status, startedAt, completedAt }, nowMs);
        return elapsedMs === null ? "" : formatElapsedSeconds(elapsedMs / 1000, m);
      }, live)}
      className="tabular-nums"
    />
  );
}

/** A workflow member's duration, or that a resumed run reused its answer instead of running it. */
export function WorkflowMemberElapsed({
  member,
}: {
  member: Pick<RuntimeSubagent, "status" | "startedAt" | "completedAt" | "cached">;
}) {
  const m = useMessages();
  return member.cached ? (
    <span>{workflowMemberCachedLabel(m)}</span>
  ) : (
    <AgentElapsed agent={member} />
  );
}
