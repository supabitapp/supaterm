import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import type { CancelQueuedRunInput } from "../operations/commands.ts";
import type { AtomCommand } from "./runtime.ts";
import type { EnvironmentThreadState } from "./threadState.ts";

type ThreadStateAtom = Atom.Atom<EnvironmentThreadState>;
type Target = { readonly environmentId: EnvironmentId; readonly input: CancelQueuedRunInput };

const removalsAtom = Atom.family((_source: ThreadStateAtom) =>
  Atom.make<ReadonlyArray<CancelQueuedRunInput>>([]),
);

export const queueStateAtom = Atom.family((source: ThreadStateAtom) => {
  const runsAtom = Atom.map(source, (state) => Option.getOrNull(state.data)?.runs);
  const visibleRuns = Atom.make((get) => {
    const runs = get(runsAtom);
    const removals = get(removalsAtom(source));
    return removals.length === 0
      ? runs
      : runs?.filter(
          (run) => run.status !== "queued" || !removals.some(({ runId }) => run.id === runId),
        );
  });
  return Atom.make((get) => {
    const state = get(source);
    const runs = get(visibleRuns);
    if (!runs || Option.isNone(state.data) || state.data.value.runs === runs) return state;
    return { ...state, data: Option.some({ ...state.data.value, runs }) };
  }).pipe(Atom.setIdleTTL(0));
});

export function withOptimisticQueueRemoval<A extends { readonly sequence: number }, E>(
  command: AtomCommand<Target, A, E>,
  stateAtom: (ref: ScopedThreadRef) => ThreadStateAtom,
): typeof command {
  return {
    label: command.label,
    run: (registry, target) =>
      Effect.suspend(() => {
        const { environmentId, input } = target;
        const source = stateAtom({ environmentId, threadId: input.threadId });
        const removals = removalsAtom(source);
        let sequence: number | undefined;
        const finish = () => {
          unsubscribe();
          registry.update(removals, (current) => current.filter((item) => item !== input));
        };
        const reconcile = (state: EnvironmentThreadState) => {
          if (sequence !== undefined && (Option.isNone(state.data) || state.sequence >= sequence))
            finish();
        };
        const unsubscribe = registry.subscribe(queueStateAtom(source), reconcile);
        registry.update(removals, (current) => [...current, input]);
        return command.run(registry, target).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (Exit.isFailure(exit)) return finish();
              sequence = exit.value.sequence;
              reconcile(registry.get(source));
            }),
          ),
        );
      }),
  };
}
