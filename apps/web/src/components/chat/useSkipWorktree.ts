import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { OrchestrationV2ProjectedTurnItem, ThreadId } from "@supaterm/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { useRef } from "react";

import { newMessageId, newThreadId } from "../../lib/utils";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { Thread } from "../../types";

/**
 * Cancels a new thread's worktree setup and sends its prompt again in the project folder.
 * Null once the thread holds more than that prompt, which a new thread would leave behind.
 */
export function useSkipWorktree(input: {
  readonly thread: Thread | null;
  readonly turnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly cancelWorktreeSetup: () => Promise<boolean>;
  readonly setThreadError: (threadId: ThreadId, error: string | null) => void;
}): (() => Promise<void>) | null {
  const { thread, turnItems, cancelWorktreeSetup, setThreadError } = input;
  const m = useMessages();
  const navigate = useNavigate();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const inFlight = useRef(false);
  const prompts = turnItems.flatMap(({ item }) => (item.type === "user_message" ? [item] : []));
  const prompt = prompts.length === 1 ? prompts[0] : undefined;
  if (!thread || !prompt) return null;

  const relaunch = async () => {
    if (!(await cancelWorktreeSetup())) return;
    const threadId = newThreadId();
    const { environmentId, projectId, title, modelSelection, runtimeMode } = thread;
    const createdAt = new Date().toISOString();
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: prompt.text,
          attachments: prompt.attachments,
          ...(prompt.context ? { context: prompt.context } : {}),
        },
        modelSelection,
        titleSeed: title,
        runtimeMode,
        bootstrap: {
          createThread: {
            projectId,
            title,
            modelSelection,
            runtimeMode,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      },
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      setThreadError(
        thread.id,
        error instanceof Error ? error.message : m(msg("Could not start the thread.")),
      );
      return;
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
      replace: true,
    });
  };

  return async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    await relaunch().finally(() => {
      inFlight.current = false;
    });
  };
}
