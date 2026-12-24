import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadStreamItem,
} from "@supaterm/contracts/orchestrationV2";
import {
  PeerLinkThreadReadError,
  type PeerLinkSubscribeThreadInput,
  type PeerLinkSummary,
} from "@supaterm/contracts/peerLink";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { describe, expect, it, vi } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as TestClock from "effect/testing/TestClock";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import type { LinkedThreadView } from "../linkedThread.ts";
import type { RpcSession } from "../rpc/session.ts";
import { v2MessageRow, v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import {
  createPeerLinkEnvironmentAtoms,
  linkIntermediaries,
  linkThroughRoutes,
} from "./peerLinks.ts";

// regression: #40544 earlier messages vanished when a linked thread's view opened again
it.effect(
  "keeps loaded messages when a linked thread retries and reopens on the same snapshot",
  () =>
    Effect.gen(function* () {
      const recent = v2MessageRow("Recent message", 2);
      const older = v2MessageRow("Earlier message", 1);
      const snapshot = (historyCursor: string): OrchestrationV2ThreadStreamItem => ({
        kind: "snapshot",
        snapshotSequence: 7,
        snapshotHash: "a".repeat(64),
        projection: { ...v2Projection, turnItems: [recent.item], visibleTurnItems: [recent] },
        historyCursor,
        hasMoreHistory: true,
      });
      const subscriptions = yield* Queue.unbounded<{
        ifSnapshotMatches: string | null | undefined;
        items: Queue.Queue<OrchestrationV2ThreadStreamItem, PeerLinkThreadReadError>;
        stopped: Deferred.Deferred<void>;
      }>();
      const requested: string[] = [];
      const client = {
        [WS_METHODS.peerLinksSubscribeThread]: ({
          ifSnapshotMatches,
        }: PeerLinkSubscribeThreadInput) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const items = yield* Queue.unbounded<
                OrchestrationV2ThreadStreamItem,
                PeerLinkThreadReadError
              >();
              const stopped = yield* Deferred.make<void>();
              yield* Effect.addFinalizer(() => Deferred.succeed(stopped, undefined));
              yield* Queue.offer(subscriptions, { ifSnapshotMatches, items, stopped });
              return Stream.fromQueue(items);
            }),
          ),
        [WS_METHODS.peerLinksThreadHistoryPage]: ({ cursor }: { cursor: string }) =>
          Effect.sync((): OrchestrationV2ThreadHistoryPage => {
            requested.push(cursor);
            return cursor === "before-recent"
              ? {
                  snapshotSequence: 7,
                  items: [older],
                  nextCursor: "before-earlier",
                  hasMoreHistory: true,
                }
              : { snapshotSequence: 7, items: [], nextCursor: null, hasMoreHistory: false };
          }),
      } as unknown as RpcSession["client"];
      const target = {
        environmentId: EnvironmentId.make("via"),
        input: { environmentId: EnvironmentId.make("linked"), threadId: v2ThreadId },
      };
      const supervisor = EnvironmentSupervisor.of({
        target: { environmentId: target.environmentId, label: "Via" },
        session: yield* SubscriptionRef.make(Option.some({ client })),
      } as unknown as EnvironmentSupervisor["Service"]);
      const environment = EnvironmentRegistry.of({
        followStream: (_id, stream) =>
          Stream.provideService(stream, EnvironmentSupervisor, supervisor),
      } as Pick<EnvironmentRegistry["Service"], "followStream"> as EnvironmentRegistry["Service"]);
      const links = createPeerLinkEnvironmentAtoms(
        Atom.runtime(Layer.succeed(EnvironmentRegistry, environment)),
      );
      const registry = yield* Effect.acquireRelease(
        Effect.sync(() => AtomRegistry.make()),
        (registry) => Effect.sync(() => registry.dispose()),
      );
      const views = yield* Queue.unbounded<LinkedThreadView>();
      const open = () =>
        registry.subscribe(links.threadView(target), (result) => {
          if (AsyncResult.isSuccess(result)) Queue.offerUnsafe(views, result.value);
        });
      const visibleMessages = (view: LinkedThreadView) =>
        view.thread.projection?.visibleTurnItems.map((row) => row.sourceItemId);

      const unmount = open();
      const first = yield* Queue.take(subscriptions);
      expect(first.ifSnapshotMatches).toBeNull();
      yield* Queue.offer(first.items, snapshot("before-recent"));
      (yield* Queue.take(views)).loadEarlier();
      yield* Queue.take(views); // Loading.
      expect(visibleMessages(yield* Queue.take(views))).toEqual([
        older.sourceItemId,
        recent.sourceItemId,
      ]);
      const unreachable = new PeerLinkThreadReadError({
        reason: "unreachable",
        label: "Linked",
        message: "The linked machine is temporarily unreachable.",
      });
      yield* Queue.fail(first.items, unreachable);
      expect((yield* Queue.take(views)).error).toBe(unreachable);

      registry.refresh(links.threadView(target));
      yield* TestClock.adjust(0);
      const retry = yield* Queue.poll(subscriptions);
      if (Option.isNone(retry)) throw new Error("Refresh did not start a new linked thread read");
      yield* Queue.offer(retry.value.items, snapshot("before-recent"));
      const recovered = yield* Queue.take(views).pipe(
        Effect.repeat({ until: (view) => view.error === null }),
      );
      expect(visibleMessages(recovered)).toEqual([older.sourceItemId, recent.sourceItemId]);

      unmount();
      yield* Deferred.await(retry.value.stopped);

      open();
      const reopened = yield* Queue.take(subscriptions);
      expect(reopened.ifSnapshotMatches).toBe("a".repeat(64));
      yield* Queue.offer(reopened.items, { kind: "synchronized" });
      const resumed = yield* Queue.take(views);
      expect(resumed.thread).toEqual(recovered.thread);
      expect(visibleMessages(resumed)).toEqual([older.sourceItemId, recent.sourceItemId]);
      // Paging goes on from where the closed view stopped, without reading the same page again.
      expect(resumed.thread.historyCursor).toBe("before-earlier");
      expect(requested).toEqual(["before-recent"]);

      // A snapshot of another window replaces the rows held for the old one.
      yield* Queue.offer(reopened.items, snapshot("new-window"));
      const refreshed = yield* Queue.take(views);
      expect(visibleMessages(refreshed)).toEqual([recent.sourceItemId]);
      expect(refreshed.thread.historyCursor).toBe("new-window");
    }).pipe(Effect.scoped),
);

const id = (value: string) => EnvironmentId.make(value);
const now = DateTime.makeUnsafe("2026-11-21T00:00:00.000Z");
const vps = EnvironmentId.make("vps");
const link = (overrides: Partial<PeerLinkSummary>): PeerLinkSummary => ({
  environmentId: vps,
  label: "vps",
  urls: ["https://vps.example.ts.net"],
  access: "full-access",
  linkedAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
  expiresAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
  lastReachedAt: null,
  lastError: null,
  status: "reachable",
  ...overrides,
});

it.effect(
  "lists links again only when a linked machine drops, returns, or the host reports a change",
  () =>
    Effect.gen(function* () {
      const source = id("source");
      const pushes = yield* Queue.unbounded<object>();
      const reads = yield* Queue.unbounded<number>();
      let count = 0;
      const session = {
        client: {
          [WS_METHODS.peerLinksList]: () =>
            Effect.sync(() => {
              count += 1;
              Queue.offerUnsafe(reads, count);
              return { links: [link({})] };
            }),
          [WS_METHODS.peerLinksSubscribeChanges]: () => Stream.fromQueue(pushes),
        },
        initialConfig: Effect.succeed({ environment: { capabilities: { peerLinkChanges: true } } }),
      };
      const machine = Effect.fnUntraced(function* (environmentId: EnvironmentId) {
        const state = yield* SubscriptionRef.make({ phase: "connected", lastFailure: null });
        const service = EnvironmentSupervisor.of({
          target: { environmentId, label: environmentId },
          state,
          session: yield* SubscriptionRef.make(Option.some(session)),
          prepared: yield* SubscriptionRef.make(Option.none()),
        } as unknown as EnvironmentSupervisor["Service"]);
        return { state, service };
      });
      const machines = new Map([
        [source, yield* machine(source)],
        [vps, yield* machine(vps)],
        [id("unlinked"), yield* machine(id("unlinked"))],
      ]);
      const environment = EnvironmentRegistry.of({
        run: (environmentId, effect) =>
          Effect.provideService(
            effect,
            EnvironmentSupervisor,
            machines.get(environmentId)!.service,
          ),
        followStream: (environmentId, stream) =>
          Stream.provideService(
            stream,
            EnvironmentSupervisor,
            machines.get(environmentId)!.service,
          ),
      } as Pick<
        EnvironmentRegistry["Service"],
        "run" | "followStream"
      > as EnvironmentRegistry["Service"]);
      const links = createPeerLinkEnvironmentAtoms(
        Atom.runtime(Layer.succeed(EnvironmentRegistry, environment)),
      );
      const registry = yield* Effect.acquireRelease(
        Effect.sync(() => AtomRegistry.make()),
        (registry) => Effect.sync(() => registry.dispose()),
      );
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
      const list = links.list({ environmentId: source, input: {} });
      const settle = Effect.promise(() => vi.advanceTimersByTimeAsync(1_000));
      const setPhase = (environmentId: EnvironmentId, phase: string) =>
        SubscriptionRef.set(machines.get(environmentId)!.state, { phase, lastFailure: null });

      const leave = registry.mount(list);
      expect(yield* Queue.take(reads)).toBe(1);
      yield* setPhase(id("unlinked"), "backoff");
      yield* settle;
      expect(count).toBe(1);

      yield* setPhase(vps, "backoff");
      yield* settle;
      expect(yield* Queue.take(reads)).toBe(2);
      yield* Queue.offerAll(pushes, [{}, {}, {}]);
      yield* setPhase(vps, "connected");
      yield* settle;
      expect(yield* Queue.take(reads)).toBe(3);

      // A drop while nobody shows the list must not leave it fresh for whoever opens it next.
      leave();
      yield* setPhase(vps, "backoff");
      const leaveAgain = registry.mount(list);
      yield* settle;
      expect(yield* Queue.take(reads)).toBe(4);
      leaveAgain();
      registry.mount(list);
      yield* settle;
      expect(count).toBe(4);
    }).pipe(Effect.scoped),
);

describe("linkIntermediaries", () => {
  const host = (name: string, links: ReadonlyArray<PeerLinkSummary>) => ({
    environmentId: id(name),
    label: name,
    links,
  });

  it("offers only hosts whose full-access link to the target answers", () => {
    expect(
      linkIntermediaries({
        targetId: vps,
        hosts: [
          host("vps", [link({ environmentId: id("other") })]),
          host("via", [link({ environmentId: id("other") }), link({})]),
          host("supervised", [link({ access: "approval-required" })]),
          host("down", [link({ status: "unreachable" })]),
          host("lapsed", [link({ expiresAt: now })]),
          host("elsewhere", [link({ environmentId: id("other") })]),
          host("later", [link({})]),
        ],
        now,
      }),
    ).toEqual([
      { environmentId: id("via"), label: "via" },
      { environmentId: id("later"), label: "later" },
    ]);
  });
});

it("keeps the first answering full-access intermediary and its relay address", () => {
  const irohRelayUrls = ["https://relay.example/"] as const;
  const routes = linkThroughRoutes({
    sourceEnvironmentId: id("source"),
    now,
    hosts: [
      { environmentId: id("source"), links: [link({ environmentId: id("own") })] },
      {
        environmentId: id("via"),
        links: [
          link({ irohRelayUrls }),
          link({ environmentId: id("source") }),
          link({ environmentId: id("supervised"), access: "approval-required" }),
          link({ environmentId: id("down"), status: "unreachable" }),
          link({ environmentId: id("lapsed"), expiresAt: now }),
        ],
      },
      { environmentId: id("later"), links: [link({})] },
    ],
  });
  expect([...routes.values()]).toEqual([
    {
      viaEnvironmentId: id("via"),
      environmentId: vps,
      label: link({}).label,
      urls: link({}).urls,
      irohRelayUrls,
    },
  ]);
});
