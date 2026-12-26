import type { EnvironmentId, ScheduledTaskId } from "@supaterm/contracts/baseSchemas";
import type {
  ScheduledTask,
  ScheduledTaskListInput,
  ScheduledTaskListResult,
  ScheduledTaskMutationResult,
  ScheduledTaskSetEnabledInput,
} from "@supaterm/contracts/scheduledTask";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { AtomCommand } from "./runtime.ts";

export type LiveScheduledTask = ScheduledTask & { readonly togglePending?: true };
type LiveTasks = Omit<ScheduledTaskListResult, "tasks"> & {
  readonly tasks: readonly LiveScheduledTask[];
};
type Toggle =
  | { readonly pending: true; readonly enabled: boolean }
  | ({ readonly pending: false } & Pick<ScheduledTask, "enabled" | "updatedAt" | "nextRunAt">);
type Target<Input> = { readonly environmentId: EnvironmentId; readonly input: Input };

export function createScheduledTaskToggles<E, CE>(
  source: (
    target: Target<ScheduledTaskListInput>,
  ) => Atom.Atom<AsyncResult.AsyncResult<ScheduledTaskListResult, E>>,
  command: AtomCommand<Target<ScheduledTaskSetEnabledInput>, ScheduledTaskMutationResult, CE>,
) {
  const toggles = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make<ReadonlyMap<ScheduledTaskId, Toggle>>(new Map()).pipe(Atom.setIdleTTL(5 * 60_000)),
  );
  const live = Atom.family((environmentId: EnvironmentId) =>
    Atom.transform(
      source({ environmentId, input: {} }),
      (get, atom): AsyncResult.AsyncResult<LiveTasks, E> => {
        const result = get(atom);
        const changes = get(toggles(environmentId));
        if (changes.size === 0) return result;
        return AsyncResult.map(result, (list) => {
          const remaining = new Map<ScheduledTaskId, Toggle>();
          const tasks = list.tasks.map((task) => {
            const change = changes.get(task.id);
            if (!change) return task;
            if (!change.pending && task.updatedAt >= change.updatedAt) return task;
            remaining.set(task.id, change);
            return change.pending
              ? { ...task, enabled: change.enabled, togglePending: true as const }
              : { ...task, enabled: change.enabled, nextRunAt: change.nextRunAt };
          });
          if (remaining.size !== changes.size) get.set(toggles(environmentId), remaining);
          return { ...list, tasks };
        });
      },
    ),
  );

  const run: typeof command.run = (registry, target) =>
    Effect.suspend(() => {
      const atom = toggles(target.environmentId);
      const { id, enabled } = target.input;
      const previous = registry.get(atom).get(id);
      if (previous?.pending) return Effect.interrupt;
      const pending = { pending: true, enabled } as const;
      registry.update(atom, (changes) => new Map(changes).set(id, pending));
      return Effect.suspend(() => command.run(registry, target)).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            const current = registry.get(atom);
            if (current.get(id) !== pending) return;
            const changes = new Map(current);
            if (Exit.isSuccess(exit)) {
              const { enabled, updatedAt, nextRunAt } = exit.value.task;
              changes.set(id, { pending: false, enabled, updatedAt, nextRunAt });
            } else if (previous) changes.set(id, previous);
            else changes.delete(id);
            registry.set(atom, changes);
          }),
        ),
      );
    });

  return {
    scheduledTasksLive: (target: Target<ScheduledTaskListInput>) => live(target.environmentId),
    run,
  };
}
