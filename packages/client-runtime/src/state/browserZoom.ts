import { ThreadId, type EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  PREVIEW_ZOOM_LEVELS,
  type PreviewAdjustInput,
  type PreviewSessionSnapshot,
  type PreviewZoomFactor,
} from "@supaterm/contracts/preview";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Atom from "effect/reactivity/Atom";

import type { AtomCommand, AtomCommandConcurrency, AtomCommandScheduler } from "./runtime.ts";

interface BrowserTarget {
  readonly environmentId: EnvironmentId;
  readonly serverEpoch: string | null;
  readonly tab: PreviewSessionSnapshot | null;
}

interface ZoomState {
  readonly desired: PreviewZoomFactor | null;
  readonly confirmed: Pick<PreviewSessionSnapshot, "updatedAt" | "zoomFactor"> | null;
}

const zoomByTab = Atom.family((_key: string) =>
  Atom.make<ZoomState>({ desired: null, confirmed: null }).pipe(Atom.setIdleTTL(60_000)),
);

export function browserZoomAtom({ environmentId, serverEpoch, tab }: BrowserTarget) {
  return zoomByTab(JSON.stringify([environmentId, tab?.threadId, serverEpoch, tab?.tabId]));
}

export function browserZoomFactor({ desired, confirmed }: ZoomState, tab: BrowserTarget["tab"]) {
  const latest = confirmed && (!tab || confirmed.updatedAt > tab.updatedAt) ? confirmed : tab;
  return desired ?? latest?.zoomFactor ?? DEFAULT_PREVIEW_ZOOM_FACTOR;
}

export type BrowserAdjustment =
  | Omit<PreviewAdjustInput, "threadId" | "tabId" | "zoomFactor">
  | "zoomIn"
  | "zoomOut"
  | "resetZoom";

type AdjustTarget = { environmentId: EnvironmentId; input: PreviewAdjustInput };

export function runBrowserAdjustment<E>(
  adjust: AtomCommand<AdjustTarget, PreviewSessionSnapshot, E>,
  scheduler: AtomCommandScheduler,
  concurrency: AtomCommandConcurrency<AdjustTarget>,
): AtomCommand<
  BrowserTarget & { change: BrowserAdjustment },
  PreviewSessionSnapshot | void,
  E
>["run"] {
  return (registry, target) =>
    Effect.gen(function* () {
      const { environmentId, tab, change } = target;
      if (!tab) return;
      const input = { threadId: ThreadId.make(tab.threadId), tabId: tab.tabId };
      const schedule = <A>(effect: Effect.Effect<A, E>) =>
        scheduler.schedule(registry, concurrency, { environmentId, input }, effect);
      if (typeof change !== "string") {
        return yield* schedule(
          adjust.run(registry, { environmentId, input: { ...input, ...change } }),
        );
      }
      const atom = browserZoomAtom(target);
      const state = registry.get(atom);
      const current = browserZoomFactor(state, tab);
      const next =
        change === "resetZoom"
          ? DEFAULT_PREVIEW_ZOOM_FACTOR
          : PREVIEW_ZOOM_LEVELS[
              PREVIEW_ZOOM_LEVELS.indexOf(current) + (change === "zoomIn" ? 1 : -1)
            ];
      if (next === undefined || next === current) return;
      registry.set(atom, { ...state, desired: next });
      if (state.desired !== null) return;

      const unmount = registry.mount(atom);
      const send = (zoomFactor: PreviewZoomFactor) =>
        adjust.run(registry, { environmentId, input: { ...input, zoomFactor } });
      const drain = Effect.gen(function* () {
        let zoomFactor = registry.get(atom).desired;
        while (zoomFactor !== null) {
          const result = yield* Effect.exit(send(zoomFactor));
          const { desired, confirmed } = registry.get(atom);
          const latest = Exit.isSuccess(result)
            ? { zoomFactor: result.value.zoomFactor, updatedAt: result.value.updatedAt }
            : confirmed;
          const pending = desired === zoomFactor ? null : desired;
          registry.set(atom, { desired: pending, confirmed: latest });
          if (pending === null) return yield* result;
          zoomFactor = pending;
        }
      });
      return yield* schedule(drain).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => registry.update(atom, (value) => ({ ...value, desired: null }))),
        ),
        Effect.ensuring(Effect.sync(unmount)),
      );
    });
}
