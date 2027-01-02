import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import { describe, expect, it } from "@effect/vitest";
import type * as Duration from "effect/Duration";

import { setBackgroundUse } from "../src/connection/backgroundUse.ts";
import * as Story from "../testkit/story/Story.ts";

const { Auth, Connection, Shell } = Story;

describe("Spec: Connection Lifecycle, Routing, Wakeups, and Registry", () => {
  it.effect(
    "ignores offline for primary, gates remote hosts while offline, honors retryNow, and prioritizes disconnect over wakeups",
    () => {
      const primary = Story.Host.define("env-primary", {
        label: "Local Mac",
        httpBaseUrl: "http://127.0.0.1:3773",
      });
      const remote = Story.Host.define("env-remote", {
        label: "Remote Box",
        httpBaseUrl: "https://remote.example.test",
      });

      return Story.make({
        name: "startup-offline-gating-and-disconnect-priority",
        initialNetworkStatus: "offline",
        hosts: [primary, remote],
      })(
        Story.Client.setPlatformPrimary(primary),
        Story.Client.registerBearer(remote),

        Story.Client.awaitConnected(primary, { minGeneration: 1 }),
        Story.Client.awaitPhase(remote, "offline"),
        Connection.expectTransport(remote, { socketCount: 0 }),

        Story.Client.retryNow(remote),
        Story.Client.awaitConnected(remote, { minGeneration: 1 }),

        Story.Network.wakeup("application-active"),
        Story.Client.setEnabled(remote, false),
        Story.Client.awaitPhase(remote, "available"),
        Connection.expectStorage(remote, { disabled: true }),
        Connection.expectTransport(remote, { allSocketsClosed: true }),
      );
    },
  );

  it.effect(
    "self-heals crashed connectivity stream on online and presents involuntary close as reconnecting while keeping cached config",
    () => {
      const remote = Story.Host.define("env-remote-heal", {
        label: "Remote Box",
        httpBaseUrl: "https://remote-heal.example.test",
      });

      return Story.make({
        name: "self-healing-connectivity-and-involuntary-close",
        initialNetworkStatus: "offline",
        hosts: [remote],
      })(
        Story.Client.registerBearer(remote),
        Story.Client.awaitPhase(remote, "offline"),

        Story.Network.crashConnectivityStream(),
        Story.advance("2 seconds"),
        Story.Network.setStatus("online"),
        Story.Client.awaitConnected(remote, { minGeneration: 1 }),

        Connection.seedServerConfigCache(remote),
        Connection.setEndpoint(remote, { socketOpenDelay: "50 millis" }),
        Story.Host.dropSockets(remote, { code: 1012 }),
        Story.Client.awaitPhase(remote, "backoff"),
        Connection.expectState(remote, {
          phase: "backoff",
          presented: { phase: "reconnecting" },
        }),
        Story.Network.wakeup("application-active"),
        Story.Client.awaitPhase(remote, "connecting"),
        Connection.expectState(remote, {
          phase: "connecting",
          presented: {
            phase: ["connecting", "reconnecting"],
            error: null,
            traceId: null,
          },
        }),
        Connection.setEndpoint(remote, { socketOpenDelay: null }),
        Story.advance("1 second"),
        Story.Client.awaitConnected(remote, { minGeneration: 2 }),
        Connection.expectStorage(remote, { hasServerConfigCache: true }),
      );
    },
  );

  it.effect(
    "diagnoses direct-header WebSocket handshake failures via ws-ticket probe, stays idle while blocked, and recovers on network-changed",
    () => {
      const direct = Story.Host.define("env-direct", {
        label: "Direct Box",
        httpBaseUrl: "https://direct.example.test",
      });

      return Story.make({
        name: "direct-header-diagnosis-and-backoff",
        connection: { directWebSocketHeaders: true },
        hosts: [direct],
      })(
        Connection.setEndpoint(direct, { failSocketOpen: true }),
        Auth.setHostFault(direct, {
          wsTicket: {
            status: 401,
            credentialFailureReason: "session_revoked",
            traceId: "trace-revoked-1",
          },
        }),
        Story.Client.registerBearer(direct),
        Story.Client.awaitPhase(direct, "blocked"),
        Connection.expectState(direct, {
          phase: "blocked",
          failure: {
            tag: "ConnectionBlockedError",
            reason: "authentication",
            failureCause: "session_revoked",
            traceId: "trace-revoked-1",
          },
        }),
        Connection.expectTransport(direct, {
          httpRequests: { pathname: "/api/auth/websocket-ticket/rpc", count: 1 },
        }),

        Story.advance("1 hour"),
        Connection.expectTransport(direct, { socketCount: 1 }),

        Auth.setHostFault(direct, { wsTicket: null }),
        Story.Client.retryNow(direct),
        Story.Client.awaitPhase(direct, "backoff"),
        Connection.expectState(direct, {
          phase: "backoff",
          failure: { tag: "ConnectionTransientError" },
        }),

        Connection.setEndpoint(direct, { failSocketOpen: false }),
        Story.Network.wakeup("network-changed"),
        Story.Client.awaitConnected(direct, { minGeneration: 1 }),
      );
    },
  );

  it.effect(
    "probes on foreground wakeups, reconnects on failed probe, and seamlessly swaps on slow mobile resume",
    () => {
      const box = Story.Host.define("env-wakeups", {
        label: "Workstation",
        httpBaseUrl: "http://192.168.1.20:3773",
      });

      return Story.make({ name: "foreground-wakeups-and-mobile-resume-swap", hosts: [box] })(
        Story.Client.registerBearer(box),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),

        Story.Network.wakeup("application-active"),
        Story.settle(),
        Story.Client.expectConnected(box, { generation: 1 }),

        Story.Network.wakeup("application-resumed"),
        Story.settle(),
        Connection.expectState(box, {
          phase: "connected",
          generation: 1,
          minConfirmedResumes: 1,
        }),

        Story.Host.setProbeBehavior(box, { mode: "fail", message: "probe died" }),
        Story.Network.wakeup("application-active"),
        Story.settle(),
        Story.Host.setProbeBehavior(box, { mode: "ok" }),
        Story.advance("1 second"),
        Story.Client.awaitConnected(box, { minGeneration: 2 }),

        Connection.remember(box),
        Connection.watchPhases(box),
        Story.Host.setProbeBehavior(box, { mode: "ok", delay: "5 seconds" }),
        Story.Network.wakeup("application-background"),
        Story.advance("15 seconds"),
        Story.Network.wakeup("application-resumed"),
        Story.advance("200 millis"),
        Story.Client.awaitConnected(box, { minGeneration: 3 }),
        Connection.expectWatchedPhases(box, { all: "connected", previousSocketClosed: true }),
      );
    },
  );

  it.effect(
    "switches from silent LAN HTTP origin to answering tailnet route on checkHttpOrigin",
    () => {
      const box = Story.Host.define("env-http-switch", {
        label: "Workstation",
        httpBaseUrl: "http://192.168.1.20:3773",
        aliasOrigins: ["http://100.101.102.20:3773"],
      });

      return Story.make({ name: "silent-http-origin-route-switch", hosts: [box] })(
        Story.Client.registerBearer(box, {
          httpBaseUrl: "http://192.168.1.20:3773",
          connectionId: "bearer:lan",
        }),
        Story.Client.registerBearer(box, {
          httpBaseUrl: "http://100.101.102.20:3773",
          connectionId: "bearer:tailnet",
        }),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),

        Connection.setEndpoint(box, { origin: "http://192.168.1.20:3773", httpSilent: true }),
        Story.Client.expectConnected(box),
        Connection.checkHttpOrigin(box),
        Story.settle(),
        Story.advance("2600 millis"),
        Story.advance("2600 millis"),
        Story.advance("500 millis"),
        Story.Client.awaitConnected(box, { minGeneration: 2 }),
        Connection.expectState(box, { prepared: { httpBaseUrl: "http://100.101.102.20:3773" } }),
      );
    },
  );

  it.effect(
    "tracks unsupported protocol recovery, in-place pinning/rename, and credential re-pair rotation",
    () => {
      const box = Story.Host.define("env-reg-1", {
        label: "Alpha",
        httpBaseUrl: "https://alpha.example.test",
        acceptedBearerTokens: ["token-v1", "token-v2"],
      });
      const outdated = Story.Host.define("env-reg-2", {
        label: "Outdated Box",
        httpBaseUrl: "https://outdated.example.test",
        orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION + 1,
      });

      return Story.make({
        name: "registry-compatibility-pinning-and-repair",
        hosts: [box, outdated],
        seedStorage: (storage) => {
          storage.pinnedEnvs.add(box.environmentId);
        },
      })(
        Story.Client.registerBearer(outdated, { bearerToken: "token-outdated" }),
        Story.Client.registerBearer(box, { bearerToken: "token-v1" }),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),
        Story.Client.awaitPhase(outdated, "available"),
        Connection.expectEntry(outdated, { unsupported: true }),
        Connection.expectStorage(outdated, { disabled: false }),
        Connection.expectEntry(box, { pinned: true }),

        Connection.upgradeProtocol(outdated),
        Story.Client.setEnabled(outdated, true),
        Story.Client.awaitConnected(outdated, { minGeneration: 1 }),

        Connection.setPinned(box, false),
        Connection.setPinned(box, true),
        Story.Host.configure(box, 'rename host to "Alpha Renamed"', (host) => {
          const renamed = {
            ...host.serverConfig,
            environment: { ...host.descriptor, label: "Alpha Renamed" },
          };
          host.serverConfig = renamed;
          host.pushServerConfig({ version: 1, type: "snapshot", config: renamed });
        }),
        Story.settle(2),
        Story.Client.expectConnected(box, { generation: 1 }),
        Connection.expectEntry(box, { label: "Alpha Renamed" }),

        Story.Client.registerBearer(box, { bearerToken: "token-v2", label: "Alpha Renamed" }),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),
        Connection.expectTransport(box, { minSocketCount: 2 }),
        Connection.expectStorage(box, {
          bearerCredential: {
            connectionId: `bearer:${box.environmentId}:https://alpha.example.test`,
            token: "token-v2",
          },
        }),
      );
    },
  );

  it.effect(
    "shadows persisted entry on platform primary takeover, rejects platform removal, and clears owned data on removal",
    () => {
      const box = Story.Host.define("env-reg-primary", {
        label: "Alpha",
        httpBaseUrl: "https://alpha.example.test",
      });
      const removable = Story.Host.define("env-reg-remove", {
        label: "Removable Box",
        httpBaseUrl: "https://removable.example.test",
      });

      return Story.make({
        name: "platform-primary-takeover-and-removal-cleanup",
        hosts: [box, removable],
        seedStorage: (storage) => {
          storage.pinnedEnvs.add(box.environmentId);
        },
      })(
        Story.Client.registerBearer(box),
        Story.Client.registerBearer(removable),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),
        Story.Client.awaitConnected(removable, { minGeneration: 1 }),

        Connection.injectStorageFault({
          hook: "registrationRemove",
          times: 1,
          message: "transient disk lock",
        }),
        Story.Client.setPlatformPrimary(box),
        Story.settle(2),
        Story.Client.awaitConnected(box),
        Connection.expectEntry(box, {
          targetTag: "PrimaryConnectionTarget",
          pinned: true,
        }),
        Connection.expectRemoveRejected(box, "PlatformEnvironmentRemovalError"),

        Connection.seedServerConfigCache(removable),
        Story.Client.remove(removable),
        Connection.expectStorage(removable, {
          hasTargets: false,
          hasServerConfigCache: false,
          ownedDataCleared: true,
        }),
      );
    },
  );

  it.effect(
    "surfaces answered direct auth refusal over silent alternate route and removes environment only on last route",
    () => {
      const dualDirect = Story.Host.define("env-dual-direct", {
        label: "Dual Direct",
        httpBaseUrl: "http://192.168.1.51:3773",
        aliasOrigins: ["http://192.168.1.52:3773"],
      });
      const dualRoute1 = `bearer:${dualDirect.environmentId}:1`;
      const dualRoute2 = `bearer:${dualDirect.environmentId}:2`;

      return Story.make({ name: "direct-refusal-priority-and-route-removal", hosts: [dualDirect] })(
        Auth.setHostFault(dualDirect, {
          wsTicket: { status: 401, credentialFailureReason: "session_revoked" },
        }),
        Connection.setEndpoint(dualDirect, {
          origin: "http://192.168.1.52:3773",
          httpSilent: true,
        }),
        Story.Client.registerBearer(dualDirect, {
          connectionId: dualRoute1,
          httpBaseUrl: "http://192.168.1.51:3773",
          bearerToken: "revoked",
        }),
        Story.Client.registerBearer(dualDirect, {
          connectionId: dualRoute2,
          httpBaseUrl: "http://192.168.1.52:3773",
          bearerToken: "revoked",
        }),
        Connection.stepUntil(dualDirect, { step: "1 second", maxSteps: 24, phase: "blocked" }),

        Connection.expectState(dualDirect, {
          phase: "blocked",
          failure: { tag: "ConnectionBlockedError", reason: "authentication" },
        }),

        Connection.seedServerConfigCache(dualDirect),
        Connection.removeRoute(dualDirect, dualRoute2),
        Connection.expectEntry(dualDirect, { present: true }),
        Connection.expectStorage(dualDirect, { hasServerConfigCache: true }),
        Connection.removeRoute(dualDirect, dualRoute1),
        Connection.expectEntry(dualDirect, { present: false }),
        Connection.expectStorage(dualDirect, { hasServerConfigCache: false }),
      );
    },
  );

  it.effect(
    "keeps followStream alive across in-place updates, route replacement, and reorder",
    () => {
      const followBox = Story.Host.define("env-follow", {
        label: "Follow Box",
        httpBaseUrl: "https://follow-1.example.test",
        aliasOrigins: ["https://follow-2.example.test"],
      });
      const followRoute1 = `bearer:${followBox.environmentId}:first`;
      const followRoute2 = `bearer:${followBox.environmentId}:second`;

      return Story.make({ name: "followstream-and-route-reorder", hosts: [followBox] })(
        Story.Client.registerBearer(followBox, {
          connectionId: followRoute1,
          bearerToken: "tok-1",
        }),
        Story.Client.awaitConnected(followBox, { minGeneration: 1 }),
        Connection.startFollowStream(followBox, {
          expectInitialUrl: "https://follow-1.example.test",
        }),
        Connection.setPinned(followBox, true),
        Story.Client.expectConnected(followBox, { generation: 1 }),

        Story.Client.registerBearer(followBox, {
          connectionId: followRoute2,
          httpBaseUrl: "https://follow-2.example.test",
          bearerToken: "tok-2",
        }),
        Connection.reverseRoutes(followBox),

        Connection.removeRoute(followBox, followRoute1),
        Story.Client.awaitConnected(followBox),
        Connection.expectFollowStreamObserved(followBox, "https://follow-2.example.test"),
        Story.Client.restart(),
        Story.Client.awaitConnected(followBox),
        Connection.expectEntry(followBox, { alternateRouteCount: 0 }),
        Connection.expectStorage(followBox, {
          removedRoute: followRoute1,
          bearerCredential: { connectionId: followRoute2, token: "tok-2" },
        }),
      );
    },
  );

  it.effect(
    "rotates platform-managed bearer tokens live without dropping WS and rolls back failed storage writes",
    () => {
      const platformBearer = Story.Host.define("env-plat-bearer", {
        label: "Platform Bearer",
        httpBaseUrl: "https://plat-bearer.example.test",
        aliasOrigins: ["https://plat-bearer-2.example.test"],
        acceptedBearerTokens: ["plat-tok-1"],
      });

      return Story.make({
        name: "platform-bearer-live-rotation-and-rollback",
        hosts: [platformBearer],
      })(
        Connection.setPlatformBearer(platformBearer, { token: "wrong-tok" }),
        Story.Client.awaitPhase(platformBearer, "blocked"),
        Connection.setPlatformBearer(platformBearer, { token: "plat-tok-1" }),
        Story.Client.awaitConnected(platformBearer, { minGeneration: 1 }),

        Connection.remember(platformBearer),
        Story.Host.configure(platformBearer, "accept rotated bearer tokens", (h) =>
          h.setAcceptedBearerTokens(["plat-tok-1", "plat-tok-2"]),
        ),
        Connection.setPlatformBearer(platformBearer, { token: "plat-tok-2" }),
        Connection.expectState(platformBearer, {
          phase: "connected",
          generation: 1,
          prepared: { bearerToken: "plat-tok-2" },
        }),
        Connection.expectTransport(platformBearer, { socketCountUnchanged: true }),

        Connection.injectStorageFault({ hook: "credentialPut", message: "keychain locked" }),
        Connection.setPlatformBearer(platformBearer, { token: "plat-tok-3" }),
        Connection.expectStorage(platformBearer, {
          bearerCredential: {
            connectionId: `platform:${platformBearer.environmentId}`,
            token: "plat-tok-2",
          },
        }),
        Connection.injectStorageFault({ hook: "credentialPut", clear: true }),
      );
    },
  );

  it.effect(
    "keeps gen 1 when live probe beats mobile replacement, rescues timed-out probe, and detects silent-socket stalls",
    () => {
      const mobileBox = Story.Host.define("env-mobile-deep", {
        label: "Mobile Deep",
        httpBaseUrl: "http://192.168.1.60:3773",
      });

      return Story.make({ name: "supervisor-liveness-probe-and-stall", hosts: [mobileBox] })(
        Story.Client.registerBearer(mobileBox, { bearerToken: "mob-tok" }),
        Story.Client.awaitConnected(mobileBox, { minGeneration: 1 }),

        Story.Host.setProbeBehavior(mobileBox, { mode: "ok", delay: "300 millis" }),
        Connection.setEndpoint(mobileBox, { httpDelay: "800 millis" }),
        Story.Network.wakeup("application-resumed"),
        Story.settle(2),
        Story.advance("400 millis"),
        Connection.expectState(mobileBox, {
          phase: "connected",
          generation: 1,
          minConfirmedResumes: 1,
        }),
        Story.Host.setProbeBehavior(mobileBox, { mode: "ok" }),
        Connection.setEndpoint(mobileBox, { httpDelay: null }),

        Story.Host.setProbeBehavior(mobileBox, { mode: "silent" }),
        Story.Network.wakeup("application-active"),
        Story.settle(1),
        Story.advance("14 seconds"),
        Story.Host.setProbeBehavior(mobileBox, { mode: "ok" }),
        Story.advance("2 seconds"),
        Story.Client.expectConnected(mobileBox, { generation: 1 }),

        Connection.setEndpoint(mobileBox, { suppressPong: true }),
        Story.Host.setProbeBehavior(mobileBox, { mode: "silent" }),
        Connection.sendPendingRpc(mobileBox),
        Story.advance("4 seconds"),
        Story.Client.awaitConnected(mobileBox, { minGeneration: 2 }),
        Story.Client.expectConnected(mobileBox, { generation: 2 }),
      );
    },
  );

  it.effect(
    "keeps the relay session until a better LAN has connected, and reconnects over the last route",
    () => {
      const lan = "http://192.168.1.62:3773";
      const relay = "https://relay-upgrade.example.test";
      const box = Story.Host.define("env-relay-upgrade", {
        label: "Relay Upgrade",
        httpBaseUrl: lan,
        aliasOrigins: [relay],
      });
      const overRelay = (generation: number) =>
        Connection.expectState(box, {
          phase: "connected",
          generation,
          prepared: { connectionMethod: "relay" },
        });
      const reconnect = (maxSteps: number) => [
        Story.Host.dropSockets(box),
        Story.Client.awaitPhase(box, "backoff"),
        Connection.stepUntil(box, { step: "100 millis", maxSteps, connected: true }),
      ];

      return Story.make({ name: "relay-keeps-session-until-lan-connects", hosts: [box] })(
        Connection.setEndpoint(box, { origin: lan, httpSilent: true }),
        Story.Client.registerBearer(box, { httpBaseUrl: lan }),
        Story.Client.registerRelay(box, { origin: relay }),
        Connection.stepUntil(box, { step: "100 millis", maxSteps: 20, connected: true }),
        overRelay(1),

        Story.do("the app is left", (state) => state.platform.appState.set("background")),
        Story.advance("31 seconds"),
        // The LAN answers its check, but its socket never opens.
        Connection.watchPhases(box),
        Connection.startWork(box, { answersOn: lan }),
        Connection.setEndpoint(box, { origin: lan, httpSilent: false, failSocketOpen: true }),
        Story.Network.wakeup("network-changed"),
        Story.settle(),
        Story.advance("5 seconds"),
        Connection.expectTransport(box, { socketCount: 2 }),
        overRelay(1),

        // Once it opens, the session moves without passing through a reconnect, even while the
        // app is closed.
        Connection.setEndpoint(box, { origin: lan, failSocketOpen: false }),
        Connection.stepUntil(box, { step: "30 seconds", maxSteps: 20, preparedUrlIncludes: lan }),
        Connection.expectState(box, { generation: 2, prepared: { httpBaseUrlContains: lan } }),
        Connection.expectWorkMoved(box),
        Connection.expectWatchedPhases(box, { all: "connected" }),
        Story.do("the app is opened", (state) => state.platform.appState.set("active")),

        // Away from home, only the first reconnect waits for the LAN to answer.
        Story.advance("31 seconds"),
        Connection.setEndpoint(box, { origin: lan, httpSilent: true, socketSilent: true }),
        ...reconnect(20),
        overRelay(3),
        Story.advance("31 seconds"),
        ...reconnect(6),
        overRelay(4),
      );
    },
  );

  it.effect(
    "ignores in-flight wakeups during hung setup, times out on a silent route, and cancels cleanly on offline",
    () => {
      const setupTimeoutBox = Story.Host.define("env-setup-timeout", {
        label: "Setup Timeout",
        httpBaseUrl: "https://setup-timeout.example.test",
      });

      return Story.make({
        name: "hung-setup-timeout-and-offline-cancel",
        hosts: [setupTimeoutBox],
      })(
        Connection.setEndpoint(setupTimeoutBox, { httpSilent: true }),
        Story.Client.registerBearer(setupTimeoutBox),
        Story.Client.awaitPhase(setupTimeoutBox, "connecting"),
        Story.settle(12),
        Connection.expectTransport(setupTimeoutBox, {
          httpRequests: { pathname: "/.well-known/supaterm/environment", count: 1 },
        }),
        Connection.remember(setupTimeoutBox),

        Story.Network.wakeup("application-active"),
        Story.advance("1 second"),
        Connection.expectTransport(setupTimeoutBox, {
          httpRequests: { pathname: "/.well-known/supaterm/environment", count: 1 },
        }),
        Connection.expectState(setupTimeoutBox, { phase: "connecting", failure: null }),

        Connection.stepUntil(setupTimeoutBox, {
          step: "500 millis",
          maxSteps: 40,
          phase: "backoff",
        }),
        Connection.expectState(setupTimeoutBox, {
          phase: "backoff",
          failure: { reason: "timeout" },
        }),
        Story.advance("1 second"),
        Connection.expectTransport(setupTimeoutBox, {
          httpRequests: { pathname: "/.well-known/supaterm/environment", increased: true },
        }),

        Story.Network.setStatus("offline"),
        Story.Client.awaitPhase(setupTimeoutBox, "offline"),
        Connection.setEndpoint(setupTimeoutBox, { httpSilent: false }),
        Story.Network.setStatus("online"),
      );
    },
  );

  it.effect("redials at once on resume while the interrupted retry's socket is opening", () => {
    const box = Story.Host.define("env-wake-socket-opening", {
      label: "Workstation",
      httpBaseUrl: "https://wake-socket-opening.example.test",
    });
    const holdSocketOpen = (hold: boolean) =>
      Story.Host.configure(box, `hold socket open: ${hold}`, (host) => {
        host.endpointBehavior().socketOpenSilent = hold;
      });
    let socketsSoonAfterWake = 0;

    return Story.make({
      name: "resume-while-socket-opening",
      hosts: [box],
    })(
      Story.Client.registerBearer(box),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),

      Auth.rememberCounts(box),
      holdSocketOpen(true),
      Story.Host.dropSockets(box),
      Story.Client.awaitPhase(box, "backoff"),
      Story.advance("400 millis"),
      Auth.expectCounts(box, { socketsDelta: 1 }),

      holdSocketOpen(false),
      Story.Network.wakeup("application-resumed"),
      Story.settle(),
      Story.advance("100 millis"),
      Story.Host.configure(box, "record sockets 100 ms after the wake", (host) => {
        socketsSoonAfterWake = host.sockets.length;
      }),
      // Asserting while the old attempt still closes would hang teardown on the paused clock.
      Story.advance("1 second"),
      Story.Client.awaitConnected(box, { minGeneration: 2 }),
      Story.do("the wake redialed within 100 ms", () => {
        expect(socketsSoonAfterWake).toBe(3);
      }),
    );
  });

  it.effect("connects for 30 s after the app is used, then not until it is opened again", () => {
    const box = Story.Host.define("env-left-app", {
      label: "Workstation",
      httpBaseUrl: "https://left-app.example.test",
    });
    const other = Story.Host.define("env-left-app-other", {
      label: "Laptop",
      httpBaseUrl: "https://left-app-other.example.test",
    });
    const setAppState = (appState: string) =>
      Story.do(`the app becomes ${appState}`, (state) => state.platform.appState.set(appState));
    const uploadFrom = (...hosts: ReadonlyArray<typeof box>) =>
      Story.do(`${hosts.length} hosts upload files`, () =>
        setBackgroundUse(
          "uploads",
          hosts.map((host) => host.environmentId),
        ),
      );
    const dropAndWait = (duration: Duration.Input) => [
      Story.Host.dropSockets(box),
      Story.Host.dropSockets(other),
      Story.advance(duration),
    ];

    return Story.make({
      name: "left-app-rests",

      hosts: [box, other],
    })(
      Story.Client.registerRelay(box),
      Story.Client.registerRelay(other),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
      Story.Client.awaitConnected(other, { minGeneration: 1 }),

      // Control Center leaves the app on screen.
      setAppState("inactive"),
      Story.advance("1 minute"),
      ...dropAndWait("2 seconds"),
      Story.Client.awaitConnected(box, { minGeneration: 2 }),

      Story.advance("1 minute"),
      setAppState("background"),
      Story.advance("20 seconds"),
      ...dropAndWait("2 seconds"),
      Story.Client.awaitConnected(box, { minGeneration: 3 }),
      Story.Client.awaitConnected(other, { minGeneration: 3 }),

      Story.advance("20 seconds"),
      Connection.remember(box),
      Connection.remember(other),
      ...dropAndWait("5 minutes"),
      Story.Network.setStatus("offline"),
      Story.Network.setStatus("online"),
      Story.advance("5 minutes"),
      // A server update retries on its own while the server restarts.
      Story.Client.retryNow(box),
      Story.advance("1 minute"),
      Connection.expectTransport(box, { socketCountUnchanged: true }),

      // Reading aloud goes on behind the lock screen, and its environment makes each part.
      uploadFrom(box),
      Story.advance("100 millis"),
      Story.Client.awaitConnected(box, { minGeneration: 4 }),
      Story.advance("1 minute"),
      ...dropAndWait("2 seconds"),
      Story.Client.awaitConnected(box, { minGeneration: 5 }),
      Connection.expectTransport(other, { socketCountUnchanged: true }),

      // The 30 s start over when that work ends, with quick retries whatever failed before.
      Connection.setEndpoint(box, { failSocketOpen: true }),
      ...dropAndWait("10 minutes"),
      uploadFrom(),
      Story.advance("5 seconds"),
      Connection.setEndpoint(box, { failSocketOpen: false }),
      Story.advance("20 seconds"),
      Story.Client.awaitConnected(box, { minGeneration: 6 }),
      Story.advance("40 seconds"),
      Connection.remember(box),
      ...dropAndWait("5 minutes"),
      Connection.expectTransport(box, { socketCountUnchanged: true }),
      Connection.expectTransport(other, { socketCountUnchanged: true }),

      setAppState("active"),
      Story.Network.wakeup("application-resumed"),
      Story.advance("100 millis"),
      Story.Client.awaitConnected(box, { minGeneration: 7 }),
      Story.Client.awaitConnected(other, { minGeneration: 4 }),
    );
  });

  describe("on another network", () => {
    const LAN = "http://192.168.1.80:3773";
    const TAILNET = "http://100.101.102.80:3773";
    const box = Story.Host.define("env-moved-phone", {
      label: "Workstation",
      httpBaseUrl: LAN,
      aliasOrigins: [TAILNET],
    });
    const onLan = (name: string, steps: ReadonlyArray<ReturnType<typeof Story.advance>>) =>
      Story.make({ name, hosts: [box] })(
        Story.Client.registerBearer(box, { httpBaseUrl: LAN, connectionId: "bearer:moved-lan" }),
        Story.Client.registerBearer(box, { httpBaseUrl: TAILNET, connectionId: "bearer:moved-ts" }),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),
        Story.advance("31 seconds"),
        Connection.expectState(box, { prepared: { httpBaseUrlContains: LAN } }),
        ...steps,
      );
    const setLanSilent = (silent: boolean) =>
      Connection.setEndpoint(box, { origin: LAN, httpSilent: silent, socketSilent: silent });
    const routeWithin = (ms: number, httpBaseUrl: string) => [
      Connection.stepUntil(box, {
        step: "50 millis",
        maxSteps: ms / 50,
        preparedUrlIncludes: httpBaseUrl,
        connected: true,
      }),
      Connection.expectState(box, {
        phase: "connected",
        prepared: { httpBaseUrlContains: httpBaseUrl },
      }),
    ];

    it.effect(
      "moves a session to the tailnet as soon as the LAN is gone, without a reconnect",
      () =>
        onLan("network-change-replaces-at-once", [
          Connection.watchPhases(box),
          setLanSilent(true),
          Story.Network.wakeup("network-changed"),
          ...routeWithin(700, TAILNET),
          Connection.expectWatchedPhases(box, { all: "connected" }),
        ]),
    );

    it.effect("keeps a session that still answers", () =>
      onLan("network-change-keeps-live-session", [
        Connection.remember(box),
        Story.Host.setProbeBehavior(box, { mode: "ok", delay: "80 millis" }),
        Connection.setEndpoint(box, { httpDelay: "100 millis" }),
        Connection.watchPhases(box),
        Story.Network.wakeup("network-changed"),
        Story.advance("5 seconds"),
        Connection.expectTransport(box, { socketCountUnchanged: true }),
        Connection.expectState(box, { prepared: { httpBaseUrlContains: LAN } }),
      ]),
    );

    it.effect("connects soon after a new network that was not ready at first", () => {
      const remote = Story.Host.define("env-slow-network", {
        label: "Remote",
        httpBaseUrl: "https://slow-network.example.test",
      });
      return Story.make({ name: "network-change-replacement-retries", hosts: [remote] })(
        Story.Client.registerBearer(remote),
        Story.Client.awaitConnected(remote, { minGeneration: 1 }),
        Connection.watchPhases(remote),
        Connection.setEndpoint(remote, { socketSilent: true, httpNetworkError: true }),
        Story.Network.wakeup("network-changed"),
        Story.advance("100 millis"),
        Story.advance("500 millis"),
        Connection.setEndpoint(remote, { socketSilent: false, httpNetworkError: false }),
        Story.advance("500 millis"),
        Story.Client.awaitConnected(remote, { minGeneration: 2 }),
        Connection.expectWatchedPhases(remote, { all: "connected" }),
      );
    });

    it.effect("leaves a closed app's session alone until the app is opened", () =>
      onLan("network-change-in-closed-app", [
        Story.do("the app is left", (state) => state.platform.appState.set("background")),
        Story.Network.wakeup("application-background"),
        Story.advance("31 seconds"),
        setLanSilent(true),
        Connection.remember(box),
        Story.Network.wakeup("network-changed"),
        ...Array.from({ length: 20 }, () => Story.advance("100 millis")),
        Connection.expectTransport(box, { socketCountUnchanged: true }),
        Story.do("the app is opened", (state) => state.platform.appState.set("active")),
        Story.Network.wakeup("application-resumed"),
        ...routeWithin(700, TAILNET),
      ]),
    );

    it.effect("stops waiting for timers when the app is closed during a connect", () =>
      onLan("closed-app-ends-route-waits", [
        setLanSilent(true),
        Story.Host.dropSockets(box),
        Story.Client.awaitPhase(box, "backoff"),
        Story.Client.retryNow(box),
        Connection.stepUntil(box, { step: "50 millis", maxSteps: 4, phase: "connecting" }),
        // The LAN still has its head start, and no timer fires from here on.
        Story.do("the app is left", (state) => state.platform.appState.set("background")),
        Story.Client.awaitConnected(box, { minGeneration: 2 }),
        Connection.expectState(box, { prepared: { httpBaseUrlContains: TAILNET } }),
      ]),
    );
  });

  it.effect("an adopted replacement syncs the shell before its initial config arrives", () => {
    const box = Shell.familyBox("env-resume-adopted-shell");

    return Story.make({ name: "adopted-replacement-shell-sync", hosts: [box] })(
      Shell.open(box),
      Shell.acceptSub(box),
      Shell.push(box, Shell.snapshot(1), Shell.synced()),
      Shell.expectLive(box, { sequence: 1 }),

      Shell.holdConfig(box),
      Story.Host.setProbeBehavior(box, { mode: "silent" }),
      Story.Network.wakeup("application-background"),
      Story.advance("2 minutes"),
      Story.Network.wakeup("application-resumed"),
      Story.advance("1600 millis"),
      // The replacement reached synchronizing before adoption, so this needs the replay.
      Shell.acceptSub(box),
      Shell.push(box, Shell.snapshot(2), Shell.synced()),
      Shell.releaseConfig(box),
      Story.Host.setProbeBehavior(box, { mode: "ok" }),
      Story.Client.awaitConnected(box, { minGeneration: 2 }),
      Shell.expectLive(box, { sequence: 2 }),
    );
  });
});
