import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { type ReorderQueuedRunInput, withCommandDispatch } from "../operations/commands.ts";
import { threadKey } from "./entities.ts";
import {
  type EnvironmentShellState,
  type ShellCommandDispatch,
  shellCommandHistoryInvalidated,
} from "./environmentShells.ts";
import type { AtomCommand } from "./runtime.ts";
import type { EnvironmentThreadState } from "./threadState.ts";
import type { ThreadQueueWorkflowState } from "./threadWorkflows.ts";

type Target<Input> = { readonly environmentId: EnvironmentId; readonly input: Input };
export const pendingQueueMoveAtom = Atom.family((_key: string) =>
  Atom.make<ReorderQueuedRunInput | null>(null),
);

export const queueMovingAtom = Atom.family((key: string) =>
  Atom.make((get) => get(pendingQueueMoveAtom(key)) !== null),
);

export function applyQueueMove(
  workflow: ThreadQueueWorkflowState | null,
  move: ReorderQueuedRunInput | null,
) {
  if (!move || !workflow) return workflow;
  const { queuedRuns } = workflow;
  const from = queuedRuns.findIndex(({ run }) => run.id === move.runId);
  const before =
    move.beforeRunId === null
      ? queuedRuns.length
      : queuedRuns.findIndex(({ run }) => run.id === move.beforeRunId);
  if (from < 0 || before < 0 || before === from || before === from + 1) return workflow;
  const moved = queuedRuns.slice();
  moved.splice(from, 1);
  moved.splice(before > from ? before - 1 : before, 0, queuedRuns[from]!);
  return { ...workflow, queuedRuns: moved };
}

export function unlessQueueMoving<Input extends { readonly threadId: ThreadId }, A, E>(
  command: AtomCommand<Target<Input>, A, E>,
): typeof command {
  return {
    label: command.label,
    run: (registry, target) =>
      Effect.suspend(() => {
        const key = threadKey({
          environmentId: target.environmentId,
          threadId: target.input.threadId,
        });
        return registry.get(pendingQueueMoveAtom(key)) === null
          ? command.run(registry, target)
          : Effect.interrupt;
      }),
  };
}

export function withOptimisticQueueMove<A extends { readonly sequence: number }, E>(
  command: AtomCommand<Target<ReorderQueuedRunInput>, A, E>,
  stateAtom: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThreadState>,
  historyAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState["commandHistory"]>,
): typeof command {
  return unlessQueueMoving({
    label: command.label,
    run: Effect.fn("ThreadQueue.move")((registry, target) => {
      const { environmentId, input } = target;
      const ref = { environmentId, threadId: input.threadId };
      const source = stateAtom(ref);
      const history = historyAtom(environmentId);
      const pending = pendingQueueMoveAtom(threadKey(ref));
      const move = { ...input };
      const release = registry.mount(pending);
      let latest = registry.get(source).sequence;
      let sequence: number | undefined;
      let dispatched: ShellCommandDispatch | undefined;
      const finish = () => {
        unsubscribe();
        unwatchHistory();
        registry.set(pending, null);
        release();
      };
      const reconcile = () => {
        if (registry.get(pending) !== move) return;
        const state = registry.get(source);
        const currentHistory = registry.get(history);
        if (
          Option.isNone(state.data) ||
          state.sequence < latest ||
          (currentHistory?.rewind !== dispatched?.history?.rewind &&
            shellCommandHistoryInvalidated(dispatched, currentHistory)) ||
          (sequence !== undefined && state.sequence >= sequence)
        )
          return finish();
        latest = state.sequence;
      };
      const unsubscribe = registry.subscribe(source, reconcile);
      const unwatchHistory = registry.subscribe(history, reconcile);
      registry.set(pending, move);
      return withCommandDispatch(command.run(registry, target), (session) => {
        dispatched = { session, history: registry.get(history) };
      }).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (registry.get(pending) !== move) return;
            if (Exit.isFailure(exit)) return finish();
            sequence = exit.value.value.sequence;
            reconcile();
          }),
        ),
        Effect.map(({ value }) => value),
      );
    }),
  });
}
