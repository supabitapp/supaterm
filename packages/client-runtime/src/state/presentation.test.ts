import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ServerConfig } from "@supaterm/contracts/server";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  hostAnswered,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import { isEnvironmentConnected } from "../connection/presentation.ts";
import {
  groupUpdates,
  groupUpdatesIn,
  holdUpdateGroupsForLaunch,
  MAX_GROUP_MS,
  pauseUpdateGroups,
  publishWaitingUpdates,
} from "./groupedUpdates.ts";
import {
  createEnvironmentPresentationAtoms,
  createEnvironmentSummaryAtoms,
  leftOutEnvironmentIds,
  OFFLINE_ENVIRONMENT_GRACE_MS,
  withoutOfflineEnvironmentThreads,
} from "./presentation.ts";
import type { EnvironmentCatalogState } from "./connections.ts";
import { type CachedRows, createFirstListReadAtom } from "./shell.ts";

const FIRST = EnvironmentId.make("first");
const SECOND = EnvironmentId.make("second");
const THIRD = EnvironmentId.make("third");
function entry(
  environmentId: EnvironmentId,
  label = environmentId as string,
): ConnectionCatalogEntry {
  return {
    target: new PrimaryConnectionTarget({
      environmentId,
      label,
      httpBaseUrl: "https://example.test",
      wsBaseUrl: "wss://example.test",
    }),
    enabled: true,
    profile: Option.none(),
  };
}
function config(cwd = "/workspace"): ServerConfig {
  return {
    cwd,
    environment: { capabilities: {}, platform: { machine: "desktop" } },
  } as ServerConfig;
}
function harness(registryOptions?: Parameters<typeof AtomRegistry.make>[0]) {
  const catalog = Atom.make<EnvironmentCatalogState>({
    isReady: true,
    entries: new Map([
      [FIRST, entry(FIRST)],
      [SECOND, entry(SECOND)],
    ]),
  });
  const configs = Atom.family((_id: EnvironmentId) => Atom.make<ServerConfig | null>(config()));
  const state = Atom.make(AsyncResult.success(AVAILABLE_CONNECTION_STATE));
  const full = createEnvironmentPresentationAtoms({
    catalogValueAtom: catalog,
    stateAtom: () => state,
    serverConfigValueAtom: configs,
  });
  const saved = Atom.make<ReadonlySet<EnvironmentId> | null>(null);
  const summaries = createEnvironmentSummaryAtoms({
    catalogValueAtom: catalog,
    presentationAtom: full.presentationAtom,
    savedOfflineEnvironmentIdsAtom: saved,
  });
  return {
    catalog,
    saved,
    configs,
    state,
    full,
    ...summaries,
    registry: AtomRegistry.make(registryOptions),
  };
}

describe("environment summary subscriptions", () => {
  it("stops waiting for a sleeping peer as soon as its cached configuration arrives", () => {
    const h = harness();
    const leftOut = () => leftOutEnvironmentIds(h.registry.get(h.environmentsAtom));
    try {
      h.registry.set(
        h.state,
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connecting" }),
      );
      expect(leftOut()).toEqual(new Set());
      const laptop = { ...config(), environment: { ...config().environment, alwaysOn: false } };
      h.registry.set(h.configs(FIRST), laptop);
      expect(leftOut()).toEqual(new Set([FIRST]));
      const [sleeping, peer] = h.registry.get(h.environmentsAtom);
      for (const connectionState of ["error", "unsupported"] as const) {
        const blocked = { ...peer!, environmentId: THIRD, connectionState };
        expect(leftOutEnvironmentIds([sleeping!, peer!, blocked], new Set([THIRD]))).toEqual(
          new Set([FIRST]),
        );
      }
      expect(leftOutEnvironmentIds(h.registry.get(h.environmentsAtom), new Set([SECOND]))).toEqual(
        new Set(),
      );
      h.registry.set(h.configs(SECOND), laptop);
      expect(leftOut()).toEqual(new Set());
      h.registry.set(
        h.state,
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connected" }),
      );
      expect(leftOut()).toEqual(new Set());
    } finally {
      h.registry.dispose();
    }
  });

  it("updates thread connection selectors only when their own environment connects or disconnects", () => {
    const h = harness();
    const states = Atom.family((_id: EnvironmentId) =>
      Atom.make(AsyncResult.success(AVAILABLE_CONNECTION_STATE)),
    );
    const presentations = createEnvironmentPresentationAtoms({
      catalogValueAtom: h.catalog,
      stateAtom: states,
      serverConfigValueAtom: h.configs,
    });
    const connected = Atom.family((id: EnvironmentId) =>
      Atom.map(presentations.presentationAtom(id), isEnvironmentConnected),
    );
    h.registry.get(connected(FIRST));
    h.registry.get(connected(SECOND));
    const changes = { first: 0, second: 0 };
    const stops = [
      h.registry.subscribe(connected(FIRST), () => changes.first++),
      h.registry.subscribe(connected(SECOND), () => changes.second++),
    ];
    try {
      expect(h.registry.get(connected(FIRST))).toBe(false);
      expect(h.registry.get(connected(SECOND))).toBe(false);
      h.registry.set(
        states(FIRST),
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connecting" }),
      );
      h.registry.set(h.configs(FIRST), config("/updated-config"));
      expect(changes).toEqual({ first: 0, second: 0 });

      h.registry.set(
        states(FIRST),
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connected", generation: 1 }),
      );
      expect(h.registry.get(connected(FIRST))).toBe(true);
      expect(h.registry.get(connected(SECOND))).toBe(false);
      expect(changes).toEqual({ first: 1, second: 0 });

      h.registry.set(
        states(FIRST),
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "backoff", attempt: 2 }),
      );
      expect(h.registry.get(connected(FIRST))).toBe(false);
      expect(changes).toEqual({ first: 2, second: 0 });
      h.registry.set(
        states(FIRST),
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connecting", attempt: 2 }),
      );
      expect(changes).toEqual({ first: 2, second: 0 });

      h.registry.set(
        states(FIRST),
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connected", generation: 2 }),
      );
      expect(h.registry.get(connected(FIRST))).toBe(true);
      expect(changes).toEqual({ first: 3, second: 0 });
      h.registry.set(h.catalog, { isReady: true, entries: new Map([[SECOND, entry(SECOND)]]) });
      expect(h.registry.get(connected(FIRST))).toBe(false);
      expect(changes).toEqual({ first: 4, second: 0 });
    } finally {
      stops.forEach((stop) => stop());
      h.registry.dispose();
    }
  });

  it("publishes full config updates without notifying membership, labels, connections or capability consumers", () => {
    const h = harness();
    h.registry.get(h.full.presentationsAtom);
    h.registry.get(h.environmentIdsAtom);
    h.registry.get(h.identitiesAtom);
    h.registry.get(h.environmentsAtom);
    h.registry.get(h.pullRequestsSupportedAtom);
    h.registry.get(h.machineByIdAtom);
    const counts = { full: 0, ids: 0, labels: 0, connections: 0, capability: 0, machines: 0 };
    const stops = [
      h.registry.subscribe(h.machineByIdAtom, () => counts.machines++),
      h.registry.subscribe(h.full.presentationsAtom, () => counts.full++),
      h.registry.subscribe(h.environmentIdsAtom, () => counts.ids++),
      h.registry.subscribe(h.identitiesAtom, () => counts.labels++),
      h.registry.subscribe(h.environmentsAtom, () => counts.connections++),
      h.registry.subscribe(h.pullRequestsSupportedAtom, () => counts.capability++),
    ];
    const initialIds = h.registry.get(h.environmentIdsAtom);
    const initialLabels = h.registry.get(h.identitiesAtom);
    try {
      for (let i = 0; i < 20; i++) {
        const next = config(`/workspace-${i}`);
        h.registry.set(h.configs(FIRST), next);
        expect(h.registry.get(h.full.presentationsAtom).get(FIRST)?.serverConfig?.cwd).toBe(
          next.cwd,
        );
        expect(h.registry.get(h.environmentIdsAtom)).toBe(initialIds);
        expect(h.registry.get(h.identitiesAtom)).toBe(initialLabels);
        h.registry.get(h.environmentsAtom);
        expect(h.registry.get(h.machineByIdAtom).get(FIRST)).toBe("desktop");
        expect(h.registry.get(h.pullRequestsSupportedAtom)).toBe(true);
      }
      expect(counts).toEqual({
        full: 20,
        ids: 0,
        labels: 0,
        connections: 0,
        capability: 0,
        machines: 0,
      });
      h.registry.set(h.catalog, {
        isReady: true,
        entries: new Map([
          [FIRST, entry(FIRST, "Renamed")],
          [SECOND, entry(SECOND)],
        ]),
      });
      expect(h.registry.get(h.identitiesAtom)[0]?.label).toBe("Renamed");
      expect(h.registry.get(h.environmentIdsAtom)).toBe(initialIds);
      expect(h.registry.get(h.environmentsAtom)[0]?.environmentLabel).toBe("Renamed");
      expect(counts.labels).toBe(1);
      expect(counts.ids).toBe(0);
    } finally {
      stops.forEach((stop) => stop());
      h.registry.dispose();
    }
  });

  it("keeps presentations identical when only provider statuses change", () => {
    const h = harness();
    const pushes = { presentations: 0, providers: 0, configs: 0 };
    const stops = [
      h.registry.subscribe(h.full.presentationsAtom, () => pushes.presentations++),
      h.registry.subscribe(h.full.providersByEnvironmentAtom, () => pushes.providers++),
      h.registry.subscribe(h.full.serverConfigsAtom, () => pushes.configs++),
    ];
    try {
      const base = config();
      h.registry.set(h.configs(FIRST), { ...base, providers: [] } as ServerConfig);
      const presentations = h.registry.get(h.full.presentationsAtom);
      const configs = h.registry.get(h.full.serverConfigsAtom);
      const before = { ...pushes };
      const providers = [{ instanceId: "codex" }] as unknown as ServerConfig["providers"];
      h.registry.set(h.configs(FIRST), { ...base, providers } as ServerConfig);

      expect(h.registry.get(h.full.presentationsAtom)).toBe(presentations);
      expect(h.registry.get(h.full.providersByEnvironmentAtom).get(FIRST)).toBe(providers);
      expect(
        h.registry.get(h.full.presentationsWithProvidersAtom).get(FIRST)?.serverConfig,
      ).toEqual({ ...base, providers });
      expect(h.registry.get(h.full.serverConfigsAtom)).toBe(configs);
      expect(pushes.presentations).toBe(before.presentations);
      expect(pushes.configs).toBe(before.configs);
      expect(pushes.providers).toBe(before.providers + 1);

      h.registry.set(h.configs(FIRST), { ...base, cwd: "/moved", providers } as ServerConfig);
      expect(h.registry.get(h.full.presentationsAtom).get(FIRST)?.serverConfig?.cwd).toBe("/moved");
      expect(h.registry.get(h.full.serverConfigsAtom).get(FIRST)?.cwd).toBe("/moved");
      expect(h.registry.get(h.full.providersByEnvironmentAtom).get(FIRST)).toBe(providers);
    } finally {
      stops.forEach((stop) => stop());
      h.registry.dispose();
    }
  });

  it("keeps connected search targets stable through config refreshes and updates them on disconnect", () => {
    const h = harness();
    let changes = 0;
    const stop = h.registry.subscribe(h.connectedEnvironmentIdsAtom, () => changes++);
    try {
      expect(h.registry.get(h.connectedEnvironmentIdsAtom)).toEqual([]);
      h.registry.set(
        h.state,
        AsyncResult.success({
          ...AVAILABLE_CONNECTION_STATE,
          phase: "connected",
          generation: 1,
        }),
      );
      const connected = h.registry.get(h.connectedEnvironmentIdsAtom);
      expect(connected).toEqual([FIRST, SECOND]);
      const connectionChanges = changes;
      expect(connectionChanges).toBeGreaterThan(0);
      for (let index = 0; index < 20; index++) {
        h.registry.set(h.configs(FIRST), config(`/workspace-${index}`));
        expect(h.registry.get(h.connectedEnvironmentIdsAtom)).toBe(connected);
      }
      expect(changes).toBe(connectionChanges);
      h.registry.set(h.state, AsyncResult.success(AVAILABLE_CONNECTION_STATE));
      expect(h.registry.get(h.connectedEnvironmentIdsAtom)).toEqual([]);
      expect(changes).toBeGreaterThan(connectionChanges);
    } finally {
      stop();
      h.registry.dispose();
    }
  });

  it("updates machine icons and preserves cached icons for disabled environments", () => {
    const h = harness();
    try {
      expect(h.registry.get(h.machineByIdAtom).get(FIRST)).toBe("desktop");
      h.registry.set(h.configs(FIRST), {
        ...config(),
        settings: { environmentIcon: "laptop" },
      } as ServerConfig);
      expect(h.registry.get(h.machineByIdAtom).get(FIRST)).toBe("laptop");
      h.registry.set(h.catalog, {
        isReady: true,
        entries: new Map([[FIRST, { ...entry(FIRST), enabled: false }]]),
      });
      expect(h.registry.get(h.machineByIdAtom)).toEqual(new Map([[FIRST, "laptop"]]));
      h.registry.set(h.configs(FIRST), null);
      expect(h.registry.get(h.machineByIdAtom).get(FIRST)).toBe("server");
    } finally {
      h.registry.dispose();
    }
  });

  it("tracks loaded configs across environments, config loss and removal", () => {
    const h = harness();
    const stop = h.registry.subscribe(h.pullRequestsSupportedAtom, () => {});
    try {
      h.registry.set(h.configs(FIRST), null);
      h.registry.set(h.configs(SECOND), null);
      expect(h.registry.get(h.pullRequestsSupportedAtom)).toBe(false);
      h.registry.set(h.configs(FIRST), config());
      expect(h.registry.get(h.pullRequestsSupportedAtom)).toBe(true);
      // The first true result short-circuits: the second must be read when the first loses its config.
      h.registry.set(h.configs(SECOND), config());
      h.registry.set(h.configs(FIRST), null);
      expect(h.registry.get(h.pullRequestsSupportedAtom)).toBe(true);
      h.registry.set(h.catalog, { isReady: true, entries: new Map([[FIRST, entry(FIRST)]]) });
      expect(h.registry.get(h.pullRequestsSupportedAtom)).toBe(false);
      expect(h.registry.get(h.environmentIdsAtom)).toEqual([FIRST]);
      expect(h.registry.get(h.identitiesAtom)).toEqual([{ environmentId: FIRST, label: "first" }]);
      h.registry.set(h.catalog, {
        isReady: true,
        entries: new Map([
          [SECOND, entry(SECOND)],
          [FIRST, entry(FIRST)],
        ]),
      });
      expect(h.registry.get(h.environmentIdsAtom)).toEqual([SECOND, FIRST]);
      expect(h.registry.get(h.pullRequestsSupportedAtom)).toBe(true);
      h.registry.set(h.configs(SECOND), null);
      expect(h.registry.get(h.pullRequestsSupportedAtom)).toBe(false);
      h.registry.set(h.catalog, { isReady: true, entries: new Map() });
      expect(h.registry.get(h.environmentIdsAtom)).toEqual([]);
      expect(h.registry.get(h.identitiesAtom)).toEqual([]);
      expect(h.registry.get(h.environmentsAtom)).toEqual([]);
    } finally {
      stop();
      h.registry.dispose();
    }
  });
});

describe("offline environments", () => {
  it("lists an environment once it stays disconnected past the grace period", () => {
    vi.useFakeTimers();
    const removals: Array<() => void> = [];
    const h = harness({
      scheduleTask: (task) => {
        removals.push(task);
        return () => {};
      },
    });
    const removeUnobservedAtoms = () => removals.splice(0).forEach((task) => task());
    const stop = h.registry.subscribe(h.offlineEnvironmentIdsAtom, () => {});
    const offline = () => [...h.registry.get(h.offlineEnvironmentIdsAtom)];
    const setPhase = (phase: "connected" | "connecting" | "backoff" | "blocked") =>
      h.registry.set(
        h.state,
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase, attempt: 1 }),
      );
    const offlineAfter = (phase: Parameters<typeof setPhase>[0]) => {
      setPhase(phase);
      return offline();
    };
    try {
      expect(offlineAfter("connected")).toEqual([]);
      expect(offlineAfter("backoff")).toEqual([]);
      vi.advanceTimersByTime(OFFLINE_ENVIRONMENT_GRACE_MS - 1);
      expect(offline()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(offline()).toEqual([FIRST, SECOND]);
      // A retry does not restart the grace period; only a connection does.
      expect(offlineAfter("connecting")).toEqual([FIRST, SECOND]);
      expect(offlineAfter("connected")).toEqual([]);
      expect(offlineAfter("backoff")).toEqual([]);
      // Retrying cannot fix a blocked connection, so it is offline at once.
      expect(offlineAfter("blocked")).toEqual([FIRST, SECOND]);

      // With no list open, a reconnect still resets the grace period and retries still do not.
      stop();
      removeUnobservedAtoms();
      vi.advanceTimersByTime(OFFLINE_ENVIRONMENT_GRACE_MS);
      setPhase("connected");
      setPhase("backoff");
      expect(offline()).toEqual([]);
      removeUnobservedAtoms();
      vi.advanceTimersByTime(OFFLINE_ENVIRONMENT_GRACE_MS / 2);
      setPhase("connecting");
      vi.advanceTimersByTime(OFFLINE_ENVIRONMENT_GRACE_MS / 2);
      expect(offline()).toEqual([FIRST, SECOND]);
    } finally {
      h.registry.dispose();
      vi.useRealTimers();
    }
  });

  it("starts from the last session's offline set and saves each change once", () => {
    vi.useFakeTimers();
    const h = harness();
    const saves: Array<ReadonlyArray<EnvironmentId>> = [];
    const stops = [
      h.registry.subscribe(h.offlineEnvironmentIdsAtom, () => {}),
      h.rememberOfflineEnvironments(h.registry, (ids) => saves.push(ids)),
    ];
    const offline = () => [...h.registry.get(h.offlineEnvironmentIdsAtom)];
    const setPhase = (phase: "connected" | "connecting" | "backoff") =>
      h.registry.set(
        h.state,
        AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase, attempt: 1 }),
      );
    const loadedCatalog = h.registry.get(h.catalog);
    try {
      setPhase("connecting");
      h.registry.set(h.catalog, { isReady: false, entries: new Map() });
      // SECOND was offline last session; THIRD has not registered yet.
      h.registry.set(h.saved, new Set([SECOND, THIRD]));
      h.registry.set(h.catalog, loadedCatalog);
      expect(offline()).toEqual([SECOND]);
      expect(saves).toEqual([]);
      // Only the set loaded at launch counts; the session's own saves do not feed back.
      h.registry.set(h.saved, new Set([FIRST, SECOND]));
      expect(offline()).toEqual([SECOND]);

      setPhase("connected");
      expect(offline()).toEqual([]);
      expect(saves).toEqual([[THIRD]]);

      // A drop after connecting gets the full grace period.
      setPhase("backoff");
      expect(offline()).toEqual([]);
      vi.advanceTimersByTime(OFFLINE_ENVIRONMENT_GRACE_MS);
      expect(offline()).toEqual([FIRST, SECOND]);
      expect(saves.at(-1)).toEqual([THIRD, FIRST, SECOND]);
      const saveCount = saves.length;
      h.registry.set(h.catalog, { ...loadedCatalog });
      expect(saves).toHaveLength(saveCount);
    } finally {
      for (const stop of stops) stop();
      h.registry.dispose();
      vi.useRealTimers();
    }
  });

  it("leaves out threads of offline environments except the open one", () => {
    const thread = (environmentId: EnvironmentId, id: string) => ({
      environmentId,
      id: ThreadId.make(id),
    });
    const threads = [thread(FIRST, "a"), thread(SECOND, "b"), thread(SECOND, "c")];
    const listedIds = (offline: ReadonlySet<EnvironmentId>, openThreadKey: string | null) =>
      withoutOfflineEnvironmentThreads(threads, offline, openThreadKey).map((entry) => entry.id);

    expect(listedIds(new Set(), null)).toEqual(["a", "b", "c"]);
    expect(listedIds(new Set([SECOND]), null)).toEqual(["a"]);
    expect(listedIds(new Set([SECOND]), `${SECOND}:c`)).toEqual(["a", "c"]);
    expect(listedIds(new Set([FIRST, SECOND]), `${FIRST}:a`)).toEqual(["a"]);
  });
});

describe("grouped environment updates", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("updates a list of every environment once when they change together", () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    groupUpdatesIn(registry);
    const sources = Array.from({ length: 24 }, () => Atom.make(0));
    const grouped = sources.map((source) => groupUpdates(source));
    const total = Atom.make((get) => grouped.reduce((sum, atom) => sum + get(atom), 0));
    const seen: Array<number> = [];
    registry.subscribe(total, (value) => seen.push(value));
    registry.get(total);

    // A value that changes alone waits only for its turn.
    registry.set(sources[0]!, 1);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual([1]);

    for (const value of [1, 2, 3]) for (const source of sources) registry.set(source, value);
    // The device clock can move back while a group waits.
    vi.setSystemTime(0);
    vi.advanceTimersByTime(MAX_GROUP_MS);
    expect(seen).toEqual([1, 72]);

    // A reader that throws does not stop the groups after it.
    const stop = registry.subscribe(grouped[1]!, () => {
      throw new Error("reader");
    });
    registry.set(sources[1]!, 4);
    expect(() => vi.advanceTimersByTime(MAX_GROUP_MS)).toThrow("reader");
    stop();
    registry.set(sources[1]!, 3);
    vi.advanceTimersByTime(MAX_GROUP_MS);
    expect(registry.get(total)).toBe(72);
    seen.length = 0;

    // An action that decides from these values reads the latest ones.
    registry.set(sources[0]!, 4);
    publishWaitingUpdates();
    expect(registry.get(grouped[0]!)).toBe(4);
    registry.set(sources[0]!, 3);
    vi.advanceTimersByTime(MAX_GROUP_MS);
    seen.length = 0;

    // Android stops timers in the background: what waits publishes, and later changes do not wait.
    registry.set(sources[0]!, 4);
    pauseUpdateGroups(true);
    expect(seen).toEqual([73]);
    registry.set(sources[0]!, 5);
    expect(seen).toEqual([73, 74]);
    pauseUpdateGroups(false);
    registry.dispose();
  });

  it("gives a launch's first frame every machine's rows, with what can hide them, in one update", async () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    groupUpdatesIn(registry);
    const rows = Atom.family((_id: EnvironmentId) => Atom.make<CachedRows>("unread"));
    const configs = Atom.family((_id: EnvironmentId) => Atom.make("unread"));
    const catalogValueAtom = Atom.make<EnvironmentCatalogState>({
      isReady: true,
      entries: new Map([
        [FIRST, entry(FIRST)],
        [SECOND, entry(SECOND)],
      ]),
    });
    const grouped = [FIRST, SECOND].map((id) => [
      groupUpdates(rows(id)),
      groupUpdates(configs(id)),
    ]);
    const list = Atom.make((get) =>
      grouped
        .flat()
        .map((atom) => get(atom))
        .join(),
    );
    const seen: Array<string> = [];
    registry.subscribe(list, (value) => seen.push(value));
    registry.get(list);
    // A link can open a thread of a machine this client does not have: its rows are never read.
    registry.subscribe(groupUpdates(rows(EnvironmentId.make("unknown"))), () => {});
    const firstFrameShown = holdUpdateGroupsForLaunch(
      registry,
      createFirstListReadAtom({
        catalogValueAtom,
        cachedRowsAtom: rows,
        configCacheReadAtom: Atom.family((id: EnvironmentId) =>
          Atom.make((get) => get(configs(id)) !== "unread"),
        ),
      }),
    );

    registry.set(rows(FIRST), "tagged");
    registry.set(rows(SECOND), "read");
    await vi.advanceTimersByTimeAsync(MAX_GROUP_MS);
    expect(seen).toEqual([]);
    // No timer runs between the last read and the first render, so none may be needed.
    registry.set(configs(FIRST), "hides private");
    await Promise.resolve();
    expect(seen).toEqual(["tagged,hides private,read,unread"]);

    // What comes before the first frame is shown does not redraw it.
    registry.set(configs(SECOND), "hides nothing");
    await vi.advanceTimersByTimeAsync(MAX_GROUP_MS);
    expect(seen).toHaveLength(1);
    firstFrameShown();
    expect(seen.slice(1)).toEqual(["tagged,hides private,read,hides nothing"]);

    // From then on a change waits no longer than any other group, whatever is still unread.
    await vi.advanceTimersByTimeAsync(MAX_GROUP_MS);
    registry.set(rows(SECOND), "tagged");
    await vi.advanceTimersByTimeAsync(MAX_GROUP_MS);
    expect(seen).toHaveLength(3);
    registry.dispose();
  });

  it("does not hold fresh environments back for the values that change with them", () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    groupUpdatesIn(registry);
    const shells = Array.from({ length: 3 }, () => Atom.make("cached"));
    const noise = Atom.make(0);
    const grouped = shells.map((shell) =>
      groupUpdates(shell, {
        upToDate: (state) => state !== "cached",
        behind: Atom.make((get) => get(shell) === "cached"),
      }),
    );
    const list = Atom.make((get) => grouped.map((shell) => get(shell)).join());
    const seen: Array<string> = [];
    registry.subscribe(list, (value) => seen.push(value));
    registry.subscribe(groupUpdates(noise), () => {});
    registry.get(list);
    registry.set(noise, -1);
    publishWaitingUpdates();
    vi.advanceTimersByTime(1);

    // Connections report something all the time while the first environments come up to date.
    const report = (ms: number) => {
      for (let passed = 0; passed < ms; passed += 10) {
        registry.update(noise, (count) => count + 1);
        vi.advanceTimersByTime(10);
      }
    };
    registry.set(shells[0]!, "live");
    report(20);
    registry.set(shells[1]!, "live");
    report(40);
    expect(seen).toEqual(["live,live,cached"]);

    // Once they are, their changes share the longer groups again.
    registry.set(shells[0]!, "live again");
    report(100);
    expect(seen).toHaveLength(1);
    vi.advanceTimersByTime(MAX_GROUP_MS);
    expect(seen.at(-1)).toBe("live again,live,cached");

    // The last one shows on the next turn, since no other can join it.
    vi.advanceTimersByTime(MAX_GROUP_MS);
    registry.set(noise, 0);
    registry.set(shells[2]!, "live");
    vi.advanceTimersByTime(1);
    expect(seen.at(-1)).toBe("live again,live,live");
    registry.dispose();
  });
});

describe("rows of machines that came up to date", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("do not wait for a machine that is switched off, fails or is removed", async () => {
    vi.useFakeTimers();
    const connecting = (stage: "preparing" | "opening"): SupervisorConnectionState => ({
      ...AVAILABLE_CONNECTION_STATE,
      phase: "connecting",
      stage,
    });
    const machine = () => {
      const connection = Atom.make(connecting("opening"));
      const shell = Atom.make("synchronizing");
      const rows = groupUpdates(shell, {
        upToDate: (status) => status === "live",
        behind: Atom.make((get) => hostAnswered(get(connection)) && get(shell) !== "live"),
      });
      return { connection, shell, rows };
    };
    for (const [end, waits] of [
      ["answers", true],
      ["off", false],
      ["fails", false],
      ["removed", false],
    ] as const) {
      const registry = AtomRegistry.make();
      groupUpdatesIn(registry);
      const [fresh, other, noise] = [machine(), machine(), Atom.make(0)];
      if (end === "off") registry.set(other.connection, connecting("preparing"));
      const seen: Array<string> = [];
      registry.subscribe(fresh.rows, (value) => seen.push(value));
      registry.subscribe(groupUpdates(noise), () => {});
      registry.get(fresh.rows);
      const remove = registry.subscribe(other.rows, () => {});
      registry.get(other.rows);
      // A group was just shown, so that the next one waits.
      registry.set(noise, 1);
      publishWaitingUpdates();
      vi.advanceTimersByTime(1);

      registry.set(fresh.shell, "live");
      if (end === "fails") {
        registry.set(other.connection, { ...AVAILABLE_CONNECTION_STATE, phase: "backoff" });
      }
      if (end === "removed") remove();
      await vi.advanceTimersByTimeAsync(5);
      expect(seen, end).toEqual(waits ? [] : ["live"]);
      await vi.advanceTimersByTimeAsync(MAX_GROUP_MS);
      expect(seen, end).toEqual(["live"]);
      registry.dispose();
      await vi.advanceTimersByTimeAsync(MAX_GROUP_MS);
    }
  });
});

describe("presentations with providers", () => {
  it("leaves out disabled connections until they are re-enabled", () => {
    const h = harness();
    const atom = h.full.presentationsWithProvidersAtom;
    const withSecond = (enabled: boolean): EnvironmentCatalogState => ({
      isReady: true,
      entries: new Map([
        [FIRST, entry(FIRST)],
        [SECOND, { ...entry(SECOND), enabled }],
      ]),
    });
    const stop = h.registry.subscribe(atom, () => {});
    try {
      h.registry.set(h.configs(SECOND), config("/second"));
      h.registry.set(h.catalog, withSecond(false));
      expect([...h.registry.get(atom).keys()]).toEqual([FIRST]);
      expect(h.registry.get(h.full.presentationsAtom).has(SECOND)).toBe(true);
      h.registry.set(h.catalog, withSecond(true));
      expect([...h.registry.get(atom).keys()]).toEqual([FIRST, SECOND]);
      expect(h.registry.get(atom).get(SECOND)?.serverConfig?.cwd).toBe("/second");
    } finally {
      stop();
      h.registry.dispose();
    }
  });

  it("orders pinned environments first and re-emits when pin state changes", () => {
    const h = harness();
    const stopPresentations = h.registry.subscribe(h.full.presentationsAtom, () => {});
    const stopSummaries = h.registry.subscribe(h.environmentsAtom, () => {});
    try {
      expect([...h.registry.get(h.full.presentationsAtom).keys()]).toEqual([FIRST, SECOND]);
      expect(h.registry.get(h.environmentIdsAtom)).toEqual([FIRST, SECOND]);
      expect(
        h.registry.get(h.environmentsAtom).map((env) => [env.environmentId, env.isPinned]),
      ).toEqual([
        [FIRST, false],
        [SECOND, false],
      ]);

      h.registry.set(h.catalog, {
        isReady: true,
        entries: new Map([
          [FIRST, entry(FIRST)],
          [SECOND, { ...entry(SECOND), pinned: true }],
        ]),
      });

      expect([...h.registry.get(h.full.presentationsAtom).keys()]).toEqual([SECOND, FIRST]);
      expect(h.registry.get(h.environmentIdsAtom)).toEqual([SECOND, FIRST]);
      expect(h.registry.get(h.identitiesAtom).map((item) => item.environmentId)).toEqual([
        SECOND,
        FIRST,
      ]);
      expect(
        h.registry.get(h.environmentsAtom).map((env) => [env.environmentId, env.isPinned]),
      ).toEqual([
        [SECOND, true],
        [FIRST, false],
      ]);

      h.registry.set(h.catalog, {
        isReady: true,
        entries: new Map([
          [FIRST, entry(FIRST)],
          [SECOND, entry(SECOND)],
        ]),
      });

      expect([...h.registry.get(h.full.presentationsAtom).keys()]).toEqual([FIRST, SECOND]);
      expect(h.registry.get(h.environmentIdsAtom)).toEqual([FIRST, SECOND]);
    } finally {
      stopPresentations();
      stopSummaries();
      h.registry.dispose();
    }
  });
});

describe("connection subscriptions", () => {
  it("does not notify connection readers when only the server config changes", () => {
    const h = harness();
    const atom = h.full.connectionAtom(FIRST);
    let notifications = 0;
    const stop = h.registry.subscribe(atom, () => {
      notifications += 1;
    });
    try {
      const connection = h.registry.get(atom);
      h.registry.set(h.configs(FIRST), config("/elsewhere"));
      expect(h.registry.get(h.full.presentationAtom(FIRST))?.serverConfig?.cwd).toBe("/elsewhere");
      expect(h.registry.get(atom)).toBe(connection);
      expect(notifications).toBe(0);
    } finally {
      stop();
      h.registry.dispose();
    }
  });
});
