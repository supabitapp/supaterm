interface Fiber {
  readonly type: unknown;
  readonly child: Fiber | null;
  readonly sibling: Fiber | null;
  readonly memoizedProps: Record<string, unknown> | null;
}
interface DevToolsHook {
  onCommitFiberRoot?: (
    id: unknown,
    root: { current: Fiber & { readonly actualDuration?: number } },
    ...rest: unknown[]
  ) => unknown;
  __supatermBehaviorProbe?: true;
}
interface ListState {
  readonly scroll: number;
  readonly scrollLength: number;
  readonly contentLength: number;
  readonly isAtEnd: boolean;
  readonly isFollowingEnd: boolean;
  readonly distanceFromEnd: number;
  readonly start: number;
  readonly end: number;
  readonly data: ReadonlyArray<{ readonly id?: string; readonly key?: string }>;
  readonly positionAtIndex: (index: number) => number;
}
interface Feed {
  readonly threadId: string;
  readonly list: { readonly current: { getState?: () => ListState } | null } | undefined;
}
const roots = new Set<{ current: Fiber }>();

function installCommitHook() {
  const hook = (globalThis as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: DevToolsHook })
    .__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (!hook || typeof hook.onCommitFiberRoot !== "function") {
    setTimeout(installCommitHook, 50);
    return;
  }
  if (hook.__supatermBehaviorProbe) return;
  hook.__supatermBehaviorProbe = true;
  const original = hook.onCommitFiberRoot.bind(hook);
  hook.onCommitFiberRoot = (id, next, ...rest) => {
    if (next.current.child) roots.add(next);
    else roots.delete(next);
    if (perf) perf.commits.push({ at: performance.now(), ms: next.current.actualDuration ?? 0 });
    return original(id, next, ...rest);
  };
}

interface PerfWindow {
  readonly startedAt: number;
  readonly inputs: Array<{ readonly kind: string; readonly at: number }>;
  readonly commits: Array<{ readonly at: number; readonly ms: number }>;
  readonly content: Array<{ readonly thread: string; readonly at: number; frameAt: number | null }>;
  readonly keys: number[];
}
let perf: PerfWindow | null = null;
const shownFeeds = new Set<{ readonly thread: string }>();
const perfInput = (kind: string) => perf?.inputs.push({ kind, at: performance.now() });

interface StartupMark {
  readonly name: string;
  readonly at: number;
  readonly modules: number | null;
}
const probeLoadedAt = performance.now();
const startupMarks: StartupMark[] = [];
const metroModules = (
  globalThis as {
    __r?: {
      getModules?: () => Map<number, { isInitialized: boolean; verboseName?: string }>;
    };
  }
).__r?.getModules;
const initializedSources = () => {
  const counts = new Map<string, number>();
  for (const module of metroModules?.().values() ?? []) {
    if (!module.isInitialized || !module.verboseName) continue;
    const path = module.verboseName;
    const packageMatch = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path);
    const source = packageMatch?.[1] ?? path.split("/").slice(0, 4).join("/");
    counts.set(source, (counts.get(source) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 60);
};
const initializedModules = () => {
  const modules = metroModules?.();
  if (!modules) return null;
  let count = 0;
  for (const module of modules.values()) if (module.isInitialized) count += 1;
  return count;
};
Object.assign(globalThis, {
  __supatermPerfProbe: {
    startup: (name: string) => {
      if (startupMarks.some((entry) => entry.name === name)) return;
      startupMarks.push({ name, at: performance.now(), modules: initializedModules() });
    },
    touchStart: () => perfInput("touch-start"),
    touchEnd: () => perfInput("touch-end"),
    menuAction: () => perfInput("menu-action"),
    key: () => {
      const window = perf;
      if (!window) return;
      const at = performance.now();
      window.inputs.push({ kind: "key", at });
      requestAnimationFrame(() => window.keys.push(performance.now() - at));
    },
    contentShown: (thread: string) => {
      const entry = { thread, at: performance.now(), frameAt: null as number | null };
      perf?.content.push(entry);
      const frame = requestAnimationFrame(() => {
        entry.frameAt = performance.now();
        shownFeeds.add(entry);
      });
      return () => {
        cancelAnimationFrame(frame);
        shownFeeds.delete(entry);
      };
    },
  },
});

function walk(fiber: Fiber | null, enter: (fiber: Fiber) => void) {
  let node = fiber;
  while (node) {
    enter(node);
    if (node.child) walk(node.child, enter);
    node = node.sibling;
  }
}

function scanTree() {
  const feeds = new Map<string, Feed>();
  const editors: Array<{ value: string; expanded: boolean }> = [];
  let floatingStatus: string | null = null;
  let homeList: Array<{
    type: string;
    threadId?: string;
    count?: number;
    expanded?: boolean;
  }> | null = null;
  const enter = (fiber: Fiber) => {
    const props = fiber.memoizedProps;
    if (!props || typeof props !== "object") return;
    if (
      "listRef" in props &&
      typeof props.threadId === "string" &&
      "contentPresentation" in props
    ) {
      if (feeds.has(props.threadId)) return;
      feeds.set(props.threadId, {
        threadId: props.threadId,
        list: props.listRef as Feed["list"],
      });
      return;
    }
    if (typeof props.value === "string" && "chipsInert" in props)
      editors.push({ value: props.value, expanded: props.chipsInert === false });
    if ("status" in props && "showScrollToEnd" in props) {
      const status = props.status as { kind?: string } | null;
      floatingStatus = status?.kind ?? (props.agents ? "agents" : null);
    }
    if (homeList === null && Array.isArray(props.data) && "renderItem" in props) {
      const data = props.data as ReadonlyArray<{
        type?: string;
        item?: { thread?: { id?: string } };
        count?: number;
        expanded?: boolean;
      }>;
      if (data.some((entry) => typeof entry?.type === "string" && entry.type.startsWith("list-"))) {
        homeList = data.map((entry) => ({
          type: String(entry.type),
          ...(entry.item?.thread?.id
            ? {
                threadId: entry.item.thread.id,
              }
            : {}),
          ...(typeof entry.count === "number" ? { count: entry.count } : {}),
          ...(typeof entry.expanded === "boolean" ? { expanded: entry.expanded } : {}),
        }));
      }
    }
  };
  for (const root of roots) walk(root.current, enter);
  return { feeds: [...feeds.values()], editors, floatingStatus, homeList };
}

function feedState(feed: Feed) {
  const state = feed.list?.current?.getState?.();
  if (!state) return { threadId: feed.threadId, ready: false as const };
  const start = Math.max(0, state.start);
  const end = Math.min(state.data.length - 1, state.end);
  const rows: Record<string, number> = {};
  for (let index = start; index <= end; index++) {
    const row = state.data[index];
    const key = row?.id ?? row?.key;
    if (key) rows[key] = Math.round(state.positionAtIndex(index) - state.scroll);
  }
  return {
    threadId: feed.threadId,
    ready: true as const,
    scroll: Math.round(state.scroll),
    viewport: Math.round(state.scrollLength),
    content: Math.round(state.contentLength),
    fromEnd: Math.round(state.distanceFromEnd),
    atEnd: state.isAtEnd,
    following: state.isFollowingEnd,
    count: state.data.length,
    rows,
  };
}

function route() {
  const { rootNavigationRef } =
    require("../../lib/rootNavigation") as typeof import("../../lib/rootNavigation");
  if (!rootNavigationRef.isReady()) return null;
  const current = rootNavigationRef.getCurrentRoute();
  const params = (current?.params ?? {}) as Record<string, unknown>;
  const { workspaceHasColumns } = require("../layout/workspace/workspace-selection-store") as {
    workspaceHasColumns: () => boolean;
  };
  return {
    name: current?.name ?? null,
    params: { threadId: params.threadId, environmentId: params.environmentId },
    columns: workspaceHasColumns(),
  };
}

function snapshot() {
  const { Platform } = require("react-native") as typeof import("react-native");
  const { deriveDeviceType } =
    require("../../lib/device-type") as typeof import("../../lib/device-type");
  const { currentNativeLayoutMetrics } =
    require("../../native/native-layout-metrics") as typeof import("../../native/native-layout-metrics");
  const scan = scanTree();
  const at = route();
  const threadId = typeof at?.params.threadId === "string" ? at.params.threadId : null;
  const environmentId =
    typeof at?.params.environmentId === "string" ? at.params.environmentId : null;
  const threadKey = threadId && environmentId ? `${environmentId}:${threadId}` : null;
  const { appAtomRegistry } =
    require("../../state/atom-registry") as typeof import("../../state/atom-registry");
  const { composerDraftsAtom } =
    require("../../state/use-composer-drafts") as typeof import("../../state/use-composer-drafts");
  const { threadComposerErrorsAtom } =
    require("../../state/thread-composer-error") as typeof import("../../state/thread-composer-error");
  const { KeyboardController } =
    require("react-native-keyboard-controller") as typeof import("react-native-keyboard-controller");
  const { environmentThreadShells } =
    require("../../state/threads") as typeof import("../../state/threads");
  const { resolveThreadRowShownStatus } =
    require("@supaterm/client-runtime/state/thread-row-status") as typeof import("@supaterm/client-runtime/state/thread-row-status");
  const { environmentCatalog } =
    require("../../connection/catalog") as typeof import("../../connection/catalog");
  const drafts = appAtomRegistry.get(composerDraftsAtom);
  const errors = appAtomRegistry.get(threadComposerErrorsAtom);
  const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
  const shells = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
  const feed = visibleFeed(scan.feeds);
  return {
    deviceType: deriveDeviceType({
      isPad: Platform.OS === "ios" && Platform.isPad,
      metrics: currentNativeLayoutMetrics(),
    }),
    catalogReady: catalog.isReady,
    environments: [...catalog.entries.keys()],
    threads: Object.fromEntries(
      shells.map((shell) => [shell.id, resolveThreadRowShownStatus(shell)]),
    ),
    route: at,
    feed: feed
      ? { ...feedState(feed), shown: [...shownFeeds].some((entry) => entry.thread === threadKey) }
      : null,
    composer: {
      key: threadKey,
      draft: threadKey ? (drafts[threadKey]?.text ?? "") : null,
      editors: scan.editors,
      error: threadKey ? (errors[threadKey]?.message ?? null) : null,
      keyboard: KeyboardController.isVisible(),
    },
    floatingStatus: scan.floatingStatus,
    homeList: scan.homeList,
  };
}

interface FeedMotion {
  startFeedMotion(threadId: string): Promise<boolean>;
  takeFeedMotion(): Promise<Array<Record<string, number>>>;
}

let recording: { js: number[]; feed: Array<Record<string, unknown>>; motion?: FeedMotion } | null =
  null;

function uiFramesStart() {
  "worklet";
  const ui = globalThis as { __supatermUiFrames?: number[] };
  const frames: number[] = [];
  ui.__supatermUiFrames = frames;
  const tick = (time: number) => {
    if (ui.__supatermUiFrames !== frames) return;
    frames.push(time);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function uiFramesStop() {
  "worklet";
  const ui = globalThis as { __supatermUiFrames?: number[] };
  const frames = ui.__supatermUiFrames ?? [];
  delete ui.__supatermUiFrames;
  return frames;
}

function stopRecording() {
  const { runOnUISync } =
    require("react-native-worklets") as typeof import("react-native-worklets");
  const current = recording;
  recording = null;
  if (!current) throw new Error("No active recording.");
  return { ...current, ui: runOnUISync(uiFramesStop) };
}

function visibleFeed(feeds: ReadonlyArray<Feed>) {
  const threadId = route()?.params.threadId;
  return feeds.find((feed) => feed.threadId === threadId) ?? feeds.at(-1) ?? null;
}

installCommitHook();

Object.assign(globalThis, {
  __supatermBehavior: {
    async pair(url: string) {
      const { pairEnvironment } =
        require("../../state/use-remote-environment-registry") as typeof import("../../state/use-remote-environment-registry");
      return (await pairEnvironment(url)).ok;
    },
    reload() {
      const { DevSettings } = require("react-native") as typeof import("react-native");
      setTimeout(() => DevSettings.reload(), 100);
      return true;
    },
    state: () => JSON.stringify(snapshot()),
    startup() {
      return JSON.stringify({
        probeLoadedAt,
        marks: startupMarks,
        modules: initializedModules(),
        sources: initializedSources(),
      });
    },

    async removeEnvironment(id: import("@supaterm/contracts/baseSchemas").EnvironmentId) {
      const { runAtomCommand } =
        require("@supaterm/client-runtime/state/runtime") as typeof import("@supaterm/client-runtime/state/runtime");
      const { appAtomRegistry } =
        require("../../state/atom-registry") as typeof import("../../state/atom-registry");
      const { environmentCatalog } =
        require("../../connection/catalog") as typeof import("../../connection/catalog");
      await runAtomCommand(appAtomRegistry, environmentCatalog.remove, id);
      return true;
    },
    async recordStart(mode: "frames" | "feed" | "motion") {
      const { scheduleOnUI } =
        require("react-native-worklets") as typeof import("react-native-worklets");
      const current: NonNullable<typeof recording> = { js: [], feed: [] };
      const feed = mode === "feed" ? visibleFeed(scanTree().feeds) : null;
      if (mode === "motion") {
        const { requireNativeModule } = require("expo") as typeof import("expo");
        const threadId = route()?.params.threadId;
        if (typeof threadId !== "string") throw new Error("Open a thread before measuring motion.");
        current.motion = requireNativeModule<FeedMotion>("SupatermNativeControls");
        if (!current.motion.startFeedMotion)
          throw new Error("Use the iOS simulator client from this checkout to measure scrolling.");
        if (!(await current.motion.startFeedMotion(threadId)))
          throw new Error("The thread window is unavailable.");
      }
      recording = current;
      const tick = (at: number) => {
        if (recording !== current) return;
        current.js.push(at);
        if (feed) current.feed.push({ at, ...feedState(feed) });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      scheduleOnUI(uiFramesStart);
      return true;
    },
    async recordStop() {
      const { motion, ...frames } = stopRecording();
      return JSON.stringify({ ...frames, motion: await motion?.takeFeedMotion() });
    },

    perfStart() {
      perf = { startedAt: performance.now(), inputs: [], commits: [], content: [], keys: [] };
      const counter = globalThis as { __supatermRenderCounterStart?: () => boolean };
      counter.__supatermRenderCounterStart?.();
      return this.recordStart("frames");
    },

    perfPeek() {
      const window = perf;
      const last = Math.max(
        window?.inputs.at(-1)?.at ?? 0,
        window?.commits.at(-1)?.at ?? 0,
        window?.content.at(-1)?.frameAt ?? 0,
      );
      return JSON.stringify({
        now: performance.now(),
        last,
        inputs: window?.inputs.length ?? 0,
        content: window?.content.flatMap((entry) => (entry.frameAt === null ? [] : [entry.thread])),
      });
    },
    perfStop() {
      const window = perf;
      perf = null;
      const counter = globalThis as { __supatermRenderCounterStop?: () => unknown };
      const { js, ui } = stopRecording();
      const hermes = (
        globalThis as { HermesInternal?: { getInstrumentedStats?: () => Record<string, number> } }
      ).HermesInternal?.getInstrumentedStats?.();
      return JSON.stringify({
        ...window,
        js,
        ui,
        renders: counter.__supatermRenderCounterStop?.() ?? null,
        heapBytes: hermes?.js_heapSize ?? null,
      });
    },

    retention() {
      const { appAtomRegistry } = require("../../state/atom-registry") as {
        appAtomRegistry: { getNodes: () => ReadonlyMap<unknown, unknown> };
      };
      const atoms = new Map<string, number>();
      for (const key of appAtomRegistry.getNodes().keys()) {
        const label =
          typeof key === "string"
            ? `key:${key.split(/[:/]/)[0]}`
            : ((key as { label?: readonly [string, ...unknown[]] | string }).label ?? "unlabeled");
        const name = Array.isArray(label) ? String(label[0]) : String(label);
        atoms.set(name, (atoms.get(name) ?? 0) + 1);
      }
      const fibers = new Map<string, number>();
      let fiberCount = 0;
      for (const root of roots)
        walk(root.current, (fiber) => {
          fiberCount += 1;
          const type = fiber.type as { displayName?: string; name?: string } | string | null;
          const name = typeof type === "string" ? type : (type?.displayName ?? type?.name ?? "");
          if (name) fibers.set(name, (fibers.get(name) ?? 0) + 1);
        });
      const top = (map: Map<string, number>) =>
        Object.fromEntries([...map].sort((a, b) => b[1] - a[1]).slice(0, 25));
      return JSON.stringify({
        atomCount: appAtomRegistry.getNodes().size,
        fiberCount,
        atoms: top(atoms),
        fibers: top(fibers),
      });
    },

    heap() {
      const internal = globalThis as {
        gc?: () => void;
        HermesInternal?: { getInstrumentedStats?: () => Record<string, number> };
      };
      internal.gc?.();
      return JSON.stringify({
        bytes: internal.HermesInternal?.getInstrumentedStats?.().js_heapSize ?? null,
        collected: typeof internal.gc === "function",
      });
    },
  },
});
