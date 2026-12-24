import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  resolveVisibleWorktreeSetup,
  type HeldWorktreeSetup,
} from "@supaterm/client-runtime/worktree-setup";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { vcsEnvironment } from "../../state/vcs";
import { resolveWorktreeSetupSnapshot } from "./worktree-setup-state";

export function useWorktreeSetup(input: {
  environmentId: EnvironmentId | null;
  threadId: ThreadId | null;
  preparing: boolean;
  hasWorktree: boolean;
  retryablePreparation: boolean;
  runs: Parameters<typeof resolveVisibleWorktreeSetup>[0]["runs"];
  userMessages: Parameters<typeof resolveVisibleWorktreeSetup>[0]["userMessages"];
}) {
  const key = JSON.stringify([input.environmentId, input.threadId]);
  const [held, setHeld] = useState<{ key: string; hold: HeldWorktreeSetup } | null>(null);
  const current = held?.key === key ? held.hold : null;
  const live = current?.snapshot ?? null;
  const query = useEnvironmentQuery(
    input.environmentId &&
      input.threadId &&
      (input.preparing ||
        live?.phase === "running" ||
        input.retryablePreparation ||
        input.hasWorktree)
      ? vcsEnvironment.worktreeSetup({
          environmentId: input.environmentId,
          input: { threadId: input.threadId },
        })
      : null,
  );
  const next = resolveWorktreeSetupSnapshot(
    input.threadId,
    query.isSuccess ? query.data : undefined,
    current,
  );
  // Set during render so each emission commits once; the resolver returns `current` by identity
  // on the next pass, which ends the update.
  if (next !== current) setHeld(next ? { key, hold: next } : null);
  return resolveVisibleWorktreeSetup({
    live: next?.snapshot ?? null,
    recorded: null,
    runs: input.runs,
    userMessages: input.userMessages,
  });
}
