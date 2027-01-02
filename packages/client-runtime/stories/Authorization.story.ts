import { describe, expect, it } from "@effect/vitest";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { createAuthEnvironmentAtoms } from "../src/state/auth.ts";
import {
  makeAtomRuntime,
  reconnectHost,
  recordRpcStream,
  type RpcStreamRecorder,
} from "../testkit/story/Runner.ts";
import * as Story from "../testkit/story/Story.ts";

const { Auth } = Story;

describe("Spec: Bearer authorization", () => {
  it.effect("enforces address-class authorization timeouts (3s LAN vs 10s tailnet and SSH)", () => {
    const lan = Story.Host.define("env-auth-lan", {
      label: "LAN Auth Box",
      httpBaseUrl: "http://192.168.1.90:3773",
    });
    const tailnet = Story.Host.define("env-auth-tail", {
      label: "Tailnet Auth Box",
      httpBaseUrl: "http://100.101.102.90:3773",
    });
    const sshLoopback = Story.Host.define("env-ssh-loopback", {
      label: "SSH Loopback",
      httpBaseUrl: "http://127.0.0.1:4010",
    });

    return Story.make({
      name: "address-class-auth-timeouts",
      hosts: [lan, tailnet, sshLoopback],
    })(
      Story.Host.setHttpSilent(lan, true),
      Story.Host.setHttpSilent(tailnet, true),
      Story.Host.setHttpSilent(sshLoopback, true),
      Auth.startAttempt(lan, { as: "lan", kind: "bearer", connectionMethod: "direct" }),
      Auth.startAttempt(tailnet, { as: "tailnet", kind: "bearer", connectionMethod: "direct" }),
      Auth.startAttempt(sshLoopback, { as: "ssh", kind: "bearer", connectionMethod: "ssh" }),
      Story.advance("3100 millis"),
      Auth.expectAttempt("lan", {
        failed: { tag: "ConnectionTransientError", reason: "timeout" },
      }),
      Auth.expectAttempt("tailnet", "pending"),
      Auth.expectAttempt("ssh", "pending"),
      Story.advance("7500 millis"),
      Auth.expectAttempt("tailnet", { failed: {} }),
      Auth.expectAttempt("ssh", { failed: {} }),
    );
  });

  it.effect(
    "enforces checked-descriptor cache rules and blocks warm identity impersonation without fetching ws-ticket",
    () => {
      const lan = Story.Host.define("env-auth-lan", {
        label: "LAN Auth Box",
        httpBaseUrl: "http://192.168.1.90:3773",
      });

      return Story.make({ name: "checked-descriptor-cache-and-pinning", hosts: [lan] })(
        Auth.rememberCounts(lan),
        Auth.rememberCheckedDescriptor(lan, { keepHost: true }),
        Auth.authorize(lan, { mode: "bearer" }),
        Auth.expectCounts(lan, { descriptorFetchesDelta: 0 }),
        Auth.authorize(lan, { mode: "bearer" }),
        Auth.expectCounts(lan, { descriptorFetchesDelta: 1 }),

        Auth.rememberCheckedDescriptor(lan, { keepHost: true }),
        Story.advance("6100 millis"),
        Auth.authorize(lan, { mode: "bearer" }),
        Auth.expectCounts(lan, { descriptorFetchesDelta: 2 }),

        Auth.rememberCheckedDescriptor(lan, { keepHost: false }),
        Auth.authorize(lan, { mode: "bearer" }),
        Auth.expectCounts(lan, { descriptorFetchesDelta: 3 }),

        Auth.rememberCheckedDescriptor(lan, { keepHost: true, environmentId: "stale-cached-id" }),
        Auth.authorize(lan, { mode: "bearer" }),
        Auth.expectCounts(lan, { descriptorFetchesDelta: 4 }),
        Auth.rememberCheckedDescriptor(lan, { keepHost: true, none: true }),
        Auth.authorize(lan, { mode: "bearer" }),
        Auth.expectCounts(lan, { descriptorFetchesDelta: 5 }),

        Auth.setIdentity(lan, "impostor-env"),
        Auth.rememberCounts(lan),
        Auth.authorize(lan, {
          mode: "bearer",
          expectFailure: { tag: "ConnectionBlockedError", reason: "configuration" },
        }),
        Auth.expectCounts(lan, { wsTicketFetchesDelta: 0 }),
        Auth.setIdentity(lan, null),
      );
    },
  );

  it.effect("a watched access list waits on each new socket, unless Settings reads it", () => {
    const box = Story.Host.define("env-access-list", {
      label: "Access List",
      httpBaseUrl: "http://192.168.1.68:3773",
    });
    const launchQuiet = Deferred.makeUnsafe<void>();
    // `Story.advance` moves the TestClock, so this takes no real time.
    const watchDelay = Effect.sleep("2 seconds");
    const registry = AtomRegistry.make();
    const target = { environmentId: box.environmentId, input: null };
    let atoms!: ReturnType<typeof createAuthEnvironmentAtoms>;
    let lists!: RpcStreamRecorder<unknown>;
    let unwatch = () => {};
    let leaveSettings = () => {};
    const watch = Story.do("the watcher mounts", () => {
      unwatch = registry.mount(atoms.watchedAccessChanges(target));
    });
    /** As the watcher's component does, which shows only for a connected host. */
    const reconnect = (generation: number) => [
      Story.do("the host disconnects, and the watcher goes", (state) => {
        unwatch();
        return reconnectHost(state, box, { minGeneration: generation });
      }),
      watch,
    ];
    const expectLists = (total: number, active: number) => [
      Story.settle(12),
      Story.do(`${total} access lists asked for, ${active} open`, () => {
        expect([lists.all.length, lists.activeCount()]).toEqual([total, active]);
      }),
    ];
    const answer = Story.do("the host answers with its list", () => {
      lists.all.at(-1)?.send({
        version: 1,
        revision: lists.all.length,
        type: "snapshot",
        payload: { pairingLinks: [], clientSessions: [] },
      });
    });
    const expectRevision = (revision: number | null) => [
      Story.settle(12),
      Story.do(`the watcher has list ${revision}`, () => {
        const list = registry.get(atoms.watchedAccessChanges(target));
        expect(AsyncResult.getOrElse(list, () => null)?.revision ?? null).toBe(revision);
      }),
    ];
    return Story.make({ name: "watched-access-list", hosts: [box] })(
      Story.do("set up", (state) =>
        Effect.gen(function* () {
          lists = yield* recordRpcStream(state.host(box), WS_METHODS.subscribeAuthAccess);
          atoms = createAuthEnvironmentAtoms(yield* makeAtomRuntime(state), {
            beforeWatchedAccess: Effect.all([Deferred.await(launchQuiet), watchDelay], {
              concurrency: "unbounded",
              discard: true,
            }),
          });
        }),
      ),
      // A cold launch.
      Story.Client.registerBearer(box),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
      watch,
      Story.advance("5 seconds"),
      ...expectLists(0, 0),
      Story.do("the launch is quiet", () => Deferred.succeed(launchQuiet, undefined)),
      ...expectLists(1, 1),
      answer,
      ...expectRevision(1),

      // A short trip to the background, with a socket that is still there.
      Story.Network.wakeup("application-resumed"),
      Story.advance("5 seconds"),
      Story.Client.expectConnected(box, { generation: 1 }),
      ...expectLists(1, 1),

      // The old list can hold a request that was answered meanwhile, so it must not come back.
      ...reconnect(2),
      ...expectRevision(null),
      Story.advance("1900 millis"),
      ...expectLists(1, 0),
      // Gone again before the list was asked for: the wait starts over.
      ...reconnect(3),
      Story.advance("1900 millis"),
      ...expectLists(1, 0),
      Story.advance("100 millis"),
      ...expectLists(2, 1),
      answer,
      ...expectRevision(2),

      // A new network can replace the socket while the host stays connected, and the watcher mounted.
      Story.Host.setProbeBehavior(box, { mode: "ok", delay: "5 seconds" }),
      Story.Network.wakeup("network-changed"),
      Story.advance("200 millis"),
      Story.Client.awaitConnected(box, { minGeneration: 4 }),
      Story.Host.setProbeBehavior(box, { mode: "ok" }),
      ...expectLists(2, 0),

      // Settings does not wait, and the watcher then shares its list.
      Story.do("Settings opens", () => {
        leaveSettings = registry.mount(atoms.accessChanges(target));
      }),
      ...expectLists(3, 1),
      Story.advance("5 seconds"),
      ...expectLists(3, 1),
      ...reconnect(5),
      ...expectLists(4, 1),
      Story.do("Settings closes", () => leaveSettings()),
      ...reconnect(6),
      ...expectLists(4, 0),

      // Nothing is left waiting.
      Story.do("the app closes", () => registry.dispose()),
      Story.advance("5 seconds"),
      ...expectLists(4, 0),
    );
  });
});
