import type { ThreadId, WorktreeSetupSnapshot } from "@supaterm/contracts";
import {
  holdWorktreeSetupSnapshot,
  worktreeSetupEndedBeforeAgent,
  worktreeSetupSettledTurn,
  type HeldWorktreeSetup,
} from "@supaterm/client-runtime/worktree-setup";
import type { ThreadFeedRow } from "./pending-thread-feed";

export interface WorktreeSetupCardProps {
  snapshot: WorktreeSetupSnapshot;
  turnStarted: boolean;
  onCancel: () => void;
  onSkipWorktree: (() => void) | null;
}

/** A subscription can close or replay an older value during the setup handoff. */
export function resolveWorktreeSetupSnapshot(
  threadId: ThreadId | null,
  latest: WorktreeSetupSnapshot | null | undefined,
  held: HeldWorktreeSetup | null,
): HeldWorktreeSetup | null {
  const previous = held?.snapshot.threadId === threadId ? held : null;
  if (latest === undefined || (latest !== null && latest.threadId !== threadId)) return previous;
  return holdWorktreeSetupSnapshot(previous, latest);
}

export interface WorktreeSetupPresence {
  readonly setup: WorktreeSetupCardProps | null;
  readonly exiting: boolean;
  readonly generation: number;
}

/**
 * A setup that leaves the feed stays, marked exiting, for its collapse. Ending an
 * exit starts a new generation, so the next card never reuses a collapsed one.
 */
export function nextWorktreeSetupPresence(
  previous: WorktreeSetupPresence,
  current: WorktreeSetupCardProps | null,
): WorktreeSetupPresence {
  if (current === null) {
    return previous.setup === null || previous.exiting ? previous : { ...previous, exiting: true };
  }
  if (previous.exiting) {
    return { setup: current, exiting: false, generation: previous.generation + 1 };
  }
  return previous.setup?.snapshot === current.snapshot &&
    previous.setup.turnStarted === current.turnStarted
    ? previous
    : { ...previous, setup: current };
}

export function finishWorktreeSetupExit(
  presence: WorktreeSetupPresence,
  generation: number,
): WorktreeSetupPresence {
  return presence.exiting && presence.generation === generation
    ? { setup: null, exiting: false, generation: generation + 1 }
    : presence;
}

function setupWentWrong(snapshot: WorktreeSetupSnapshot): boolean {
  return (
    snapshot.phase === "failed" ||
    snapshot.phase === "cancelled" ||
    (snapshot.phase === "done" &&
      snapshot.stages.some(
        (stage) =>
          stage.id === "setup-script" && (stage.status === "failed" || stage.status === "warning"),
      ))
  );
}

/**
 * Before handoff the full card shows. After it, running setup is a chip on the live Working
 * fold, so the card stays only while no fold carries that chip; setup that went wrong shows a summary.
 */
export function worktreeSetupCardMode(
  snapshot: WorktreeSetupSnapshot,
  handedOff: boolean,
  chipCarried: boolean,
): "card" | "summary" | null {
  if (!handedOff) return "card";
  if (snapshot.phase === "running") return chipCarried ? null : "card";
  return setupWentWrong(snapshot) ? "summary" : null;
}

/**
 * The feed row the setup card renders below: the first prompt or, as on web, the follow-up a
 * handed-off setup settled in, at its prompt when the agent waited for setup and else at its end.
 * -1 when the feed has no prompt yet.
 */
export function resolveWorktreeSetupAnchorIndex(
  feed: ReadonlyArray<ThreadFeedRow>,
  handedOffSnapshot: WorktreeSetupSnapshot | null,
): number {
  const userEntries = feed.flatMap((entry, index) =>
    entry.type === "message" && entry.message.role === "user"
      ? [{ index, sentAt: entry.message.createdAt }]
      : [],
  );
  const lateTurn = handedOffSnapshot
    ? worktreeSetupSettledTurn(
        handedOffSnapshot,
        userEntries.map((entry) => entry.sentAt),
      )
    : -1;
  if (handedOffSnapshot === null || lateTurn <= 0) return userEntries[0]?.index ?? -1;
  return worktreeSetupEndedBeforeAgent(handedOffSnapshot)
    ? userEntries[lateTurn]!.index
    : (userEntries[lateTurn + 1]?.index ?? feed.length) - 1;
}
