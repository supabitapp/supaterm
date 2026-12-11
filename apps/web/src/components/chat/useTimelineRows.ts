import type { MessageResolver } from "../../i18n/messages";
import {
  handoffRunsSignature,
  type MessagesTimelineRowsInput,
  type MessagesTimelineRow,
  deriveMessagesTimelineRowsWithState,
  nextWorktreeSetupRowPlacement,
  sameRowsInput,
  type StableMessagesTimelineRowsState,
  computeStableMessagesTimelineRows,
  withExitingWorktreeSetupRow,
  type WorktreeSetupRowPlacement,
} from "./MessagesTimeline.logic";
import { useEffect, useState } from "react";
import { TIMELINE_ROW_EXIT_MS } from "./TimelineRowExit";
import type { HandoffTimelineRun } from "./V2LifecycleRow";
import { useLocale, useMessages } from "gt-react";

const EMPTY_TIMELINE_RUNS: ReadonlyArray<HandoffTimelineRun> = [];

function createHandoffRunsProjector() {
  let source: ReadonlyArray<HandoffTimelineRun> | null = null;
  let signature = "";
  let value: ReadonlyArray<HandoffTimelineRun> = EMPTY_TIMELINE_RUNS;
  return (runs: ReadonlyArray<HandoffTimelineRun>): ReadonlyArray<HandoffTimelineRun> => {
    if (source === runs) return value;
    const nextSignature = handoffRunsSignature(runs);
    if (nextSignature !== signature) {
      signature = nextSignature;
      value = runs.map((run) => ({
        id: run.id,
        ordinal: run.ordinal,
        providerInstanceId: run.providerInstanceId,
        modelSelection: run.modelSelection,
      }));
    }
    source = runs;
    return value;
  };
}

export function useStableHandoffRuns(
  runs: ReadonlyArray<HandoffTimelineRun>,
): ReadonlyArray<HandoffTimelineRun> {
  const [project] = useState(createHandoffRunsProjector);
  return project(runs);
}

interface TimelineRowsEntry {
  readonly identity: string;
  readonly locale: string;
  readonly projection: ReturnType<typeof deriveMessagesTimelineRowsWithState>;
}

function createRowsProjector() {
  let current: TimelineRowsEntry | undefined;
  // Retain derived rows only while their exact timelineEntries array stays alive.
  const cachedByEntries = new WeakMap<
    MessagesTimelineRowsInput["timelineEntries"],
    TimelineRowsEntry
  >();
  return (
    identity: string,
    locale: string,
    input: MessagesTimelineRowsInput,
    resolve: MessageResolver,
  ) => {
    if (current?.identity !== identity) {
      if (current && current.projection.input.timelineEntries.length > 0) {
        cachedByEntries.set(current.projection.input.timelineEntries, current);
      }
      current = cachedByEntries.get(input.timelineEntries);
    }
    const previous =
      current?.identity === identity && current.locale === locale ? current.projection : null;
    if (previous && sameRowsInput(previous.input, input)) return previous.rows;
    const projection = deriveMessagesTimelineRowsWithState(input, previous, resolve);
    current = { identity, locale, projection };
    return projection.rows;
  };
}

/**
 * Rows derived from the previous projection of the same list, so a streamed
 * text update patches its message rows instead of deriving every row again.
 */
export function useIncrementalTimelineRows(
  identity: string,
  input: MessagesTimelineRowsInput,
): MessagesTimelineRow[] {
  // Keyed on the locale: without a GTProvider, useMessages() returns a new function every render.
  const locale = useLocale();
  const resolve = useMessages();
  const [project] = useState(createRowsProjector);
  return project(identity, locale, { ...input, locale }, resolve);
}

function createStableRowsProjector() {
  let currentIdentity = "";
  let currentSource: MessagesTimelineRow[] | null = null;
  let currentStable: StableMessagesTimelineRowsState = { byId: new Map(), result: [] };
  const cachedBySource = new WeakMap<
    MessagesTimelineRow[],
    { readonly identity: string; readonly stable: StableMessagesTimelineRowsState }
  >();
  return (rows: MessagesTimelineRow[], identity: string): MessagesTimelineRow[] => {
    if (currentIdentity === identity && currentSource === rows) {
      return currentStable.result;
    }
    if (currentIdentity !== identity) {
      if (currentSource && currentSource.length > 0) {
        cachedBySource.set(currentSource, { identity: currentIdentity, stable: currentStable });
      }
      const restored = cachedBySource.get(rows);
      if (restored && restored.identity === identity) {
        currentIdentity = identity;
        currentSource = rows;
        currentStable = restored.stable;
        return currentStable.result;
      }
    }
    const stable = computeStableMessagesTimelineRows(
      rows,
      currentIdentity === identity ? currentStable : { byId: new Map(), result: [] },
    );
    currentIdentity = identity;
    currentSource = rows;
    currentStable = stable;
    return stable.result;
  };
}

export function useStableRows(
  rows: MessagesTimelineRow[],
  identity: string,
): MessagesTimelineRow[] {
  const [project] = useState(createStableRowsProjector);
  return project(rows, identity);
}

/**
 * Keeps a worktree setup row that left the list where it was, marked exiting,
 * for its exit transition. Switching lists drops it at once.
 */
export function useExitingWorktreeSetupRow(
  rows: MessagesTimelineRow[],
  identity: string,
): MessagesTimelineRow[] {
  const [state, setState] = useState<{
    readonly identity: string;
    readonly source: MessagesTimelineRow[] | null;
    readonly placement: WorktreeSetupRowPlacement | null;
    readonly result: MessagesTimelineRow[];
  }>({ identity, source: null, placement: null, result: rows });
  let current = state;
  if (state.identity !== identity || state.source !== rows) {
    const placement = nextWorktreeSetupRowPlacement(
      state.identity === identity ? state.placement : null,
      rows,
    );
    current = {
      identity,
      source: rows,
      placement,
      result: withExitingWorktreeSetupRow(rows, placement),
    };
    setState(current);
  }
  const exitingRow = current.placement?.row.exiting ? current.placement.row : null;

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drops the exiting row once its CSS exit transition has run; the timer is cleared if the setup comes back
  useEffect(() => {
    if (!exitingRow) return;
    const timeout = window.setTimeout(() => {
      setState((latest) =>
        latest.placement?.row === exitingRow
          ? { ...latest, placement: null, result: latest.source ?? [] }
          : latest,
      );
    }, TIMELINE_ROW_EXIT_MS);
    return () => window.clearTimeout(timeout);
  }, [exitingRow]);

  return current.result;
}
