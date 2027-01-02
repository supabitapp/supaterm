import {
  ClientCapabilities,
  PlatformConnectionSource,
  Persistence,
} from "@supaterm/client-runtime/platform";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  ConnectionBlockedError,
  type ConnectionAttemptError,
  ConnectionTransientError,
  Connectivity,
  mapRemoteEnvironmentError,
  type PlatformConnectionRegistration,
  PrimaryConnectionRegistration,
  PrimaryConnectionTarget,
  Wakeups,
} from "@supaterm/client-runtime/connection";
import { bootstrapRemoteBearerSession } from "@supaterm/client-runtime/authorization";
import { fetchRemoteEnvironmentDescriptor } from "@supaterm/client-runtime/environment";
import { clearIssueCommentDraftsEnvironment } from "@supaterm/client-runtime/state/issues";
import { AuthStandardClientScopes, sessionHasFullAccess } from "@supaterm/contracts/auth";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  type DesktopBridge,
  type DesktopEnvironmentBootstrap,
  type DesktopSshEnvironmentBootstrap,
  type DesktopSshEnvironmentTarget,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
} from "@supaterm/contracts/ipc";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { APP_VERSION } from "../branding";
import { earlyStart, mayStartEarly, requestSessionStateEffect } from "../environments/primary/auth";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import * as PrimaryEnvironmentHttpLayer from "../environments/primary/httpLayer";
import { subscribePageReturn } from "../lib/documentActivity";
import { ipcErrorMessage } from "../lib/ipcError";
import { primaryHttpLayer } from "../lib/runtime";
import {
  readPrimaryEnvironmentTarget,
  type PrimaryEnvironmentTarget,
} from "../environments/primary/target";
import { clearComposerDraftsEnvironment } from "../composerDraftStore";
import { isRelayCompanion } from "../lib/relayCompanion";
import { isLocalEnvironmentDisabled } from "../localEnvironment";
import {
  desktopLocalConnectionId,
  readDesktopBootstrapsResult,
  type DesktopBootstrapsRead,
} from "./desktopLocal";
import * as AppIdentityStorage from "./appIdentity";
import * as ConnectionStorage from "./storage";
import { browserThreadTriageOutboxStore } from "./threadTriageOutboxStore";
import { clientPresentationMetadata } from "./clientMetadata";
import { msg, getMessages } from "gt-react";
import { translatableDetail } from "@supaterm/client-runtime/errors";

function currentNetworkStatus(): "unknown" | "offline" | "online" {
  if (typeof navigator === "undefined") {
    return "unknown";
  }
  return navigator.onLine ? "online" : "offline";
}

const layerConnectivity = Connectivity.layer({
  status: Effect.sync(currentNetworkStatus),
  changes: Stream.callback((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const online = () => Queue.offerUnsafe(queue, "online");
        const offline = () => Queue.offerUnsafe(queue, "offline");
        window.addEventListener("online", online);
        window.addEventListener("offline", offline);
        return { online, offline };
      }),
      ({ online, offline }) =>
        Effect.sync(() => {
          window.removeEventListener("online", online);
          window.removeEventListener("offline", offline);
        }),
    ).pipe(Effect.asVoid),
  ),
});

interface NetworkInformationLike extends EventTarget {
  readonly type?: string;
}

/**
 * `change` also fires for bandwidth and latency estimates on the same network,
 * so only a type change counts.
 */
const networkPathChanges = Stream.callback<"network-changed">((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const connection =
        typeof navigator === "undefined"
          ? undefined
          : (navigator as Navigator & { readonly connection?: NetworkInformationLike }).connection;
      if (connection?.type === undefined) return undefined;
      let previous = connection.type;
      const listener = () => {
        const type = connection.type;
        if (type === undefined || type === previous) return;
        previous = type;
        Queue.offerUnsafe(queue, "network-changed");
      };
      connection.addEventListener("change", listener);
      return { connection, listener };
    }),
    (subscription) =>
      Effect.sync(() =>
        subscription?.connection.removeEventListener("change", subscription.listener),
      ),
  ).pipe(Effect.asVoid),
);

const layerWakeups = Wakeups.layer({
  changes: Stream.mergeAll(
    [
      Stream.callback<"application-active">((queue) =>
        Effect.acquireRelease(
          Effect.sync(() =>
            subscribePageReturn(() => {
              Queue.offerUnsafe(queue, "application-active");
            }),
          ),
          (unsubscribe) => Effect.sync(() => unsubscribe()),
        ).pipe(Effect.asVoid),
      ),
      networkPathChanges,
      Stream.callback<"system-resumed">((queue) =>
        Effect.acquireRelease(
          Effect.sync(() =>
            window.desktopBridge?.onSystemWake(() => {
              Queue.offerUnsafe(queue, "system-resumed");
            }),
          ),
          (unsubscribe) => Effect.sync(() => unsubscribe?.()),
        ).pipe(Effect.asVoid),
      ),
    ],
    { concurrency: "unbounded" },
  ),
});

export function currentClientMetadata() {
  return clientPresentationMetadata({
    appVersion: APP_VERSION,
    hosted: isRelayCompanion(),
    identity: {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints,
    },
    desktopBridge: window.desktopBridge,
  });
}

function sshPreparationError(cause: unknown) {
  const message = ipcErrorMessage(cause);
  if (message.toLowerCase().includes("cancel")) {
    return new ConnectionBlockedError({
      reason: "authentication",
      detail: message,
    });
  }
  return new ConnectionTransientError({
    reason: "remote-unavailable",
    ...translatableDetail(msg`Could not prepare the SSH environment: ${{ message }}`),
  });
}

// IPC keeps running after its waiter is interrupted. A retry can adopt only
// that interrupted waiter's unfinished setup.
const pendingSshSetups = new Map<
  string,
  { readonly promise: Promise<DesktopSshEnvironmentBootstrap>; signal: AbortSignal }
>();

const releaseSshTunnelClaim = (bridge: DesktopBridge, claim: string) =>
  Effect.tryPromise({
    try: () => bridge.releaseSshTunnelClaim(claim),
    catch: sshPreparationError,
  }).pipe(Effect.ignore({ log: "Warn" }));

const sshSetupKey = (target: DesktopSshEnvironmentTarget, claimTunnel: boolean) =>
  `${claimTunnel}:${sshTargetKey(target)}`;

const ensureDesktopSshEnvironment = (
  bridge: DesktopBridge,
  target: DesktopSshEnvironmentTarget,
  claimTunnel: boolean,
) =>
  Effect.tryPromise({
    try: (signal) => {
      const key = sshSetupKey(target, claimTunnel);
      const pending = pendingSshSetups.get(key);
      if (pending?.signal.aborted) {
        pending.signal = signal;
        return pending.promise;
      }
      const setup = {
        promise: bridge.ensureSshEnvironment(target, {
          issuePairingToken: true,
          ...(claimTunnel ? { claimTunnel } : {}),
        }),
        signal,
      };
      pendingSshSetups.set(key, setup);
      const forget = () => {
        if (pendingSshSetups.get(key) === setup) pendingSshSetups.delete(key);
      };
      void setup.promise.then((bootstrap) => {
        forget();
        if (setup.signal.aborted && bootstrap.tunnelClaim !== undefined) {
          return Effect.runPromise(releaseSshTunnelClaim(bridge, bootstrap.tunnelClaim));
        }
      }, forget);
      return setup.promise;
    },
    catch: sshPreparationError,
  });

export const provisionDesktopSshEnvironment = Effect.fn(
  "web.connectionPlatform.ssh.provisionDesktop",
)(function* (
  bridge: DesktopBridge,
  target: DesktopSshEnvironmentTarget,
  expectedEnvironmentId?: EnvironmentId,
  claimTunnel = false,
) {
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const bootstrap = yield* restore(ensureDesktopSshEnvironment(bridge, target, claimTunnel));
      const claim = bootstrap.tunnelClaim;
      const provisioned = yield* restore(
        authenticateDesktopSshEnvironment(bridge, bootstrap, expectedEnvironmentId),
      ).pipe(
        Effect.onExit((exit) =>
          Exit.isFailure(exit) && claim !== undefined
            ? releaseSshTunnelClaim(bridge, claim)
            : Effect.void,
        ),
      );
      if (claim === undefined) return provisioned;
      return {
        ...provisioned,
        finishTunnelClaim: (retain: boolean) =>
          retain ? Effect.void : releaseSshTunnelClaim(bridge, claim),
      };
    }),
  );
});

const authenticateDesktopSshEnvironment = Effect.fn(
  "web.connectionPlatform.ssh.authenticateDesktop",
)(function* (
  bridge: DesktopBridge,
  bootstrap: DesktopSshEnvironmentBootstrap,
  expectedEnvironmentId: EnvironmentId | undefined,
) {
  const m = yield* Effect.promise(() => getMessages());
  const pairingToken = bootstrap.pairingToken;
  if (pairingToken === null) {
    return yield* new ConnectionBlockedError({
      reason: "authentication",
      detail: m(msg("The SSH environment did not issue a pairing credential.")),
    });
  }
  const descriptor = yield* Effect.tryPromise({
    try: () => bridge.fetchSshEnvironmentDescriptor(bootstrap.httpBaseUrl),
    catch: sshPreparationError,
  });
  if (expectedEnvironmentId !== undefined && descriptor.environmentId !== expectedEnvironmentId) {
    return yield* new ConnectionBlockedError({
      reason: "configuration",
      detail: m(
        msg`That host reaches ${{ label: descriptor.label }}, a different machine. Add it as its own environment instead.`,
      ),
    });
  }
  const access = yield* Effect.tryPromise({
    try: () => bridge.bootstrapSshBearerSession(bootstrap.httpBaseUrl, pairingToken),
    catch: (cause) => {
      const error = sshPreparationError(cause);
      // A reused remote server on another build can fail to decode the grant
      // the desktop's runner just minted, and answers 500 on every retry.
      if (
        error._tag === "ConnectionBlockedError" ||
        descriptor.serverVersion === APP_VERSION ||
        !error.detail.includes("[ssh_http:500]")
      ) {
        return error;
      }
      return new ConnectionBlockedError({
        reason: "configuration",
        detail: m(
          msg`${{ label: descriptor.label }} runs Supaterm ${{ serverVersion: descriptor.serverVersion }}, but this desktop is ${{ appVersion: APP_VERSION }}, and that server could not accept its pairing. Restart the Supaterm server on ${{ label: descriptor.label }} so it runs ${{ appVersion: APP_VERSION }}, then retry.`,
        ),
      });
    },
  });
  return {
    environmentId: descriptor.environmentId,
    label: descriptor.label,
    bootstrap,
    bearerToken: access.access_token,
  };
});

// The bridge cannot cancel an SSH launch, and launches for one host run one at
// a time, so a retry that gave up waiting joins the launch still running
// instead of queueing another behind it.
const pendingSshReconnects = new Map<string, Promise<DesktopSshEnvironmentBootstrap>>();

const sshTargetKey = (target: DesktopSshEnvironmentTarget) =>
  JSON.stringify([target.alias, target.hostname, target.username, target.port]);

function ensureSshEnvironmentForReconnect(
  bridge: DesktopBridge,
  target: DesktopSshEnvironmentTarget,
): Promise<DesktopSshEnvironmentBootstrap> {
  const key = sshTargetKey(target);
  const pending = pendingSshReconnects.get(key);
  if (pending !== undefined) return pending;
  const launch = bridge.ensureSshEnvironment(target, { issuePairingToken: false }).finally(() => {
    if (pendingSshReconnects.get(key) === launch) pendingSshReconnects.delete(key);
  });
  pendingSshReconnects.set(key, launch);
  return launch;
}

export const disconnectDesktopSshEnvironment = Effect.fn(
  "web.connectionPlatform.ssh.disconnectDesktop",
)(function* (bridge: DesktopBridge, target: DesktopSshEnvironmentTarget) {
  // A disconnect queues behind the running launch and tears its tunnel down,
  // so a later reconnect must start a launch of its own instead of joining it.
  pendingSshReconnects.delete(sshTargetKey(target));
  yield* Effect.tryPromise({
    try: () => bridge.disconnectSshEnvironment(target),
    catch: (cause) =>
      new ConnectionTransientError({
        reason: "remote-unavailable",
        ...translatableDetail(
          msg`Could not disconnect the SSH environment: ${{ cause: ipcErrorMessage(cause) }}`,
        ),
      }),
  });
});

/**
 * Connects a saved SSH environment. A token from an earlier pairing is kept
 * while the host still accepts it with every standard scope, because every
 * pairing adds a session there.
 */
export const prepareDesktopSshEnvironment = Effect.fn("web.connectionPlatform.ssh.prepareDesktop")(
  function* (
    bridge: DesktopBridge,
    input: {
      readonly target: DesktopSshEnvironmentTarget;
      readonly expectedEnvironmentId: EnvironmentId;
      readonly bearerToken?: string;
    },
  ) {
    const bearerToken = input.bearerToken;
    if (bearerToken !== undefined) {
      const bootstrap = yield* Effect.tryPromise({
        try: () => ensureSshEnvironmentForReconnect(bridge, input.target),
        catch: sshPreparationError,
      });
      // Stop without sending the saved token, or pairing, when the forward
      // reaches a different environment.
      const descriptor = yield* Effect.tryPromise({
        try: () => bridge.fetchSshEnvironmentDescriptor(bootstrap.httpBaseUrl),
        catch: sshPreparationError,
      });
      if (descriptor.environmentId !== input.expectedEnvironmentId) {
        return yield* new ConnectionBlockedError({
          reason: "configuration",
          ...translatableDetail(
            msg`That host reaches ${{ label: descriptor.label }}, a different machine. Add it as its own environment instead.`,
          ),
        });
      }
      const session = yield* Effect.tryPromise({
        try: () => bridge.fetchSshSessionState(bootstrap.httpBaseUrl, bearerToken),
        catch: sshPreparationError,
      });
      // Servers never widen a stored grant, so a token from before the standard
      // scopes grew is replaced by pairing again.
      if (sessionHasFullAccess(session)) {
        return { bootstrap, bearerToken };
      }
    }
    const provisioned = yield* provisionDesktopSshEnvironment(
      bridge,
      input.target,
      input.expectedEnvironmentId,
    );
    return { bootstrap: provisioned.bootstrap, bearerToken: provisioned.bearerToken };
  },
);

const PRIMARY_SESSION_CHECK_TIMEOUT = Duration.seconds(3);

export const resolveDesktopPrimaryBearerToken = Effect.fn(
  "web.connectionPlatform.primaryAuth.bearerToken",
)(function* () {
  // Replaces a token the server no longer accepts. The attempt itself reports a server that is down,
  // and building the client dies when the desktop app has no address for its server yet.
  if (typeof window !== "undefined" && window.desktopBridge !== undefined) {
    if (earlyStart.environmentId !== null) yield* Effect.promise(() => earlyStart.accepted.promise);
    yield* requestSessionStateEffect.pipe(
      Effect.provide(primaryHttpLayer),
      Effect.timeoutOption(PRIMARY_SESSION_CHECK_TIMEOUT),
      Effect.catchCause(() => Effect.void),
    );
  }
  const token = yield* Effect.tryPromise({
    try: () => readDesktopPrimaryBearerToken(),
    catch: (cause) =>
      new ConnectionTransientError({
        reason: "remote-unavailable",
        ...translatableDetail(
          msg`Could not load the desktop primary credential: ${{ cause: ipcErrorMessage(cause) }}`,
        ),
      }),
  });
  return Option.fromNullishOr(token);
});

const layerCapabilities = Layer.effectContext(
  Effect.sync(() => {
    const presentation = ClientCapabilities.ClientPresentation.of({
      metadata: currentClientMetadata(),
    });
    const primaryAuth = ClientCapabilities.PrimaryEnvironmentAuth.of({
      bearerToken: resolveDesktopPrimaryBearerToken(),
    });
    const ssh = ClientCapabilities.SshEnvironmentGateway.of({
      provision: Effect.fn("web.connectionPlatform.ssh.provision")(
        function* (target, expectedEnvironmentId) {
          const m = yield* Effect.promise(() => getMessages());
          const bridge = window.desktopBridge;
          if (bridge === undefined) {
            return yield* new ConnectionBlockedError({
              reason: "unsupported",
              detail: m(msg("SSH environments are only available in the desktop app.")),
            });
          }
          return yield* provisionDesktopSshEnvironment(bridge, target, expectedEnvironmentId, true);
        },
      ),
      prepare: Effect.fn("web.connectionPlatform.ssh.prepare")(function* (input) {
        const m = yield* Effect.promise(() => getMessages());
        const bridge = window.desktopBridge;
        if (bridge === undefined) {
          return yield* new ConnectionBlockedError({
            reason: "unsupported",
            detail: m(msg("SSH environments are only available in the desktop app.")),
          });
        }
        return yield* prepareDesktopSshEnvironment(bridge, input);
      }),
      disconnect: Effect.fn("web.connectionPlatform.ssh.disconnect")(function* (target) {
        const bridge = window.desktopBridge;
        if (bridge === undefined) {
          return;
        }
        pendingSshSetups.delete(sshSetupKey(target, false));
        pendingSshSetups.delete(sshSetupKey(target, true));
        yield* disconnectDesktopSshEnvironment(bridge, target);
      }),
    });

    return Context.make(ClientCapabilities.PrimaryEnvironmentAuth, primaryAuth).pipe(
      Context.add(ClientCapabilities.ClientPresentation, presentation),
      Context.add(ClientCapabilities.SshEnvironmentGateway, ssh),
    );
  }),
);

const loadPrimaryConnectionRegistration = Effect.fn(
  "web.connectionPlatform.loadPrimaryConnectionRegistration",
)(function* (resolved: PrimaryEnvironmentTarget) {
  const descriptor = yield* fetchRemoteEnvironmentDescriptor({
    httpBaseUrl: resolved.target.httpBaseUrl,
  }).pipe(
    Effect.provide(PrimaryEnvironmentHttpLayer.layer),
    Effect.mapError(mapRemoteEnvironmentError),
  );
  return new PrimaryConnectionRegistration({
    target: new PrimaryConnectionTarget({
      environmentId: descriptor.environmentId,
      label: descriptor.label,
      httpBaseUrl: resolved.target.httpBaseUrl,
      wsBaseUrl: resolved.target.wsBaseUrl,
    }),
  });
});

/**
 * The desktop's own server while it still starts, so its saved threads can show before it
 * answers. The ID comes from the file the server reads it from, and every connect checks it.
 * None after an update, whose start may migrate the database behind the boot screen, and none
 * beside other machines, whose connections decide which project the home page opens.
 */
const loadStartingPrimaryRegistration = Effect.fn(
  "web.connectionPlatform.loadStartingPrimaryRegistration",
)(
  function* () {
    if (!mayStartEarly()) return undefined;
    const topology = readDesktopBootstrapsResult();
    if (topology._tag === "Failure" || topology.secondaries.length > 0) return undefined;
    const bootstrap = topology.primary;
    // The desktop hands out this token once its server is ready.
    if (
      !bootstrap?.httpBaseUrl ||
      bootstrap.bootstrapToken !== undefined ||
      bootstrap.runningDistro
    ) {
      return undefined;
    }
    const resolved = readPrimaryEnvironmentTarget(bootstrap);
    if (resolved === null) return undefined;
    const targets = yield* Persistence.ConnectionTargetStore;
    if ((yield* targets.list).length > 0) return undefined;
    const hostId = yield* Effect.promise(
      async () => (await window.desktopBridge?.getHostEnvironmentId?.().catch(() => null)) ?? null,
    );
    if (hostId === null) return undefined;
    const environmentId = EnvironmentId.make(hostId);
    const cache = yield* Persistence.EnvironmentCacheStore;
    const saved = Option.getOrUndefined(yield* cache.loadServerConfig(environmentId));
    if (saved === undefined || saved.environment.serverVersion !== APP_VERSION) return undefined;
    earlyStart.environmentId = environmentId;
    return {
      signature: `primary|${resolved.target.httpBaseUrl}|${resolved.target.wsBaseUrl}`,
      registration: new PrimaryConnectionRegistration({
        target: new PrimaryConnectionTarget({
          environmentId,
          label: saved.environment.label,
          ...resolved.target,
        }),
      }),
    } satisfies CachedPlatformRegistration;
  },
  Effect.orElseSucceed(() => undefined),
);

const loadSecondaryConnectionRegistration = Effect.fn(
  "web.connectionPlatform.loadSecondaryConnectionRegistration",
)(function* (entry: DesktopEnvironmentBootstrap) {
  const m = yield* Effect.promise(() => getMessages());
  if (
    entry.httpBaseUrl === null ||
    entry.wsBaseUrl === null ||
    entry.bootstrapToken === undefined
  ) {
    return yield* new ConnectionTransientError({
      reason: "endpoint-unavailable",
      detail: m(msg`Desktop-local backend ${{ id: entry.id }} is not ready yet.`),
    });
  }
  const httpBaseUrl = entry.httpBaseUrl;
  const wsBaseUrl = entry.wsBaseUrl;
  const descriptor = yield* fetchRemoteEnvironmentDescriptor({ httpBaseUrl }).pipe(
    Effect.mapError(mapRemoteEnvironmentError),
  );
  const issuedAtEpochMs = yield* Clock.currentTimeMillis;
  const access = yield* bootstrapRemoteBearerSession({
    httpBaseUrl,
    credential: entry.bootstrapToken,
    scopes: AuthStandardClientScopes,
    clientMetadata: currentClientMetadata(),
  }).pipe(Effect.mapError(mapRemoteEnvironmentError));
  // Keep the desktop pool's stable backend id in the connection id. The
  // descriptor environment id still scopes projects and RPC state, while the
  // backend id lets desktop-only operations (notably the WSL folder picker)
  // route back to the instance that owns the environment.
  const connectionId = desktopLocalConnectionId(entry.id);
  const label = entry.label || descriptor.label;
  return {
    registration: new BearerConnectionRegistration({
      target: new BearerConnectionTarget({
        environmentId: descriptor.environmentId,
        label,
        connectionId,
      }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId: descriptor.environmentId,
        label,
        httpBaseUrl,
        wsBaseUrl,
      }),
      credential: new BearerConnectionCredential({ token: access.access_token }),
    }),
    expiresAtEpochMs: secondaryBearerExpiresAtEpochMs(issuedAtEpochMs, access.expires_in),
    refreshAtEpochMs: secondaryBearerRefreshAtEpochMs(issuedAtEpochMs, access.expires_in),
  };
});

// Poll cadence for the desktop bootstrap topology. There is no change event on
// the bridge, so the renderer polls; successful registrations are cached by a
// signature of their endpoint until bearer credentials approach expiry.
const PLATFORM_POLL_INTERVAL = "3 seconds";
const SECONDARY_BEARER_REFRESH_SKEW_MS = 5_000;

function secondaryBearerExpiresAtEpochMs(
  issuedAtEpochMs: number,
  expiresInSeconds: number,
): number {
  return issuedAtEpochMs + Math.max(0, expiresInSeconds * 1_000);
}

function secondaryBearerRefreshAtEpochMs(
  issuedAtEpochMs: number,
  expiresInSeconds: number,
): number {
  return Math.max(
    issuedAtEpochMs,
    secondaryBearerExpiresAtEpochMs(issuedAtEpochMs, expiresInSeconds) -
      SECONDARY_BEARER_REFRESH_SKEW_MS,
  );
}

interface CachedPlatformRegistration {
  readonly signature: string;
  readonly registration: PlatformConnectionRegistration;
  readonly expiresAtEpochMs?: number;
  readonly refreshAtEpochMs?: number;
  readonly bootstrapToken?: string;
}

export type PrimaryEnvironmentTargetRead =
  | {
      readonly _tag: "Success";
      readonly target: PrimaryEnvironmentTarget | null;
    }
  | {
      readonly _tag: "Failure";
      readonly cause: unknown;
    };

function readPrimaryEnvironmentTargetResult(
  topologyRead: DesktopBootstrapsRead,
): PrimaryEnvironmentTargetRead {
  if (topologyRead._tag === "Failure") return topologyRead;
  try {
    return { _tag: "Success", target: readPrimaryEnvironmentTarget(topologyRead.primary) };
  } catch (cause) {
    return { _tag: "Failure", cause };
  }
}

function primaryRegistrationToRetainAfterTopologyRead(
  previous: ReadonlyMap<string, CachedPlatformRegistration>,
  topologyRead: PrimaryEnvironmentTargetRead,
): CachedPlatformRegistration | undefined {
  return topologyRead._tag === "Failure" ? previous.get(PRIMARY_LOCAL_ENVIRONMENT_ID) : undefined;
}

export function canReuseCachedPlatformRegistration(
  cached: CachedPlatformRegistration,
  signature: string,
  nowEpochMs: number,
): boolean {
  return (
    cached.signature === signature &&
    (cached.refreshAtEpochMs === undefined || nowEpochMs < cached.refreshAtEpochMs)
  );
}

export function canRetainCachedPlatformRegistrationAfterRefreshFailure(
  cached: CachedPlatformRegistration,
  signature: string,
  nowEpochMs: number,
): boolean {
  return (
    cached.signature === signature &&
    cached.expiresAtEpochMs !== undefined &&
    nowEpochMs < cached.expiresAtEpochMs
  );
}

const REJECTED_BOOTSTRAP_RETRY_INITIAL_MS = 60_000;
const REJECTED_BOOTSTRAP_RETRY_MAX_MS = 30 * 60_000;

export interface RejectedSecondaryBootstrap {
  readonly signature: string;
  readonly retryAtEpochMs: number;
  readonly delayMs: number;
}

/**
 * A rejected bootstrap token usually stays rejected, so the poll backs off on that exact
 * signature. It still retries on a capped backoff: a backend restarting on the same port seeds a
 * fresh grant for the same token, and nothing in the topology says it restarted.
 */
export function isRejectedSecondaryBootstrap(
  rejected: RejectedSecondaryBootstrap | undefined,
  signature: string,
  nowEpochMs: number,
): rejected is RejectedSecondaryBootstrap {
  return (
    rejected !== undefined &&
    rejected.signature === signature &&
    nowEpochMs < rejected.retryAtEpochMs
  );
}

export function nextRejectedSecondaryBootstrap(
  previous: RejectedSecondaryBootstrap | undefined,
  signature: string,
  nowEpochMs: number,
): RejectedSecondaryBootstrap {
  const delayMs =
    previous?.signature === signature
      ? Math.min(previous.delayMs * 2, REJECTED_BOOTSTRAP_RETRY_MAX_MS)
      : REJECTED_BOOTSTRAP_RETRY_INITIAL_MS;
  return { signature, retryAtEpochMs: nowEpochMs + delayMs, delayMs };
}

function isRejectedBootstrapCredentialError(error: ConnectionAttemptError): boolean {
  return error._tag === "ConnectionBlockedError" && error.reason === "authentication";
}

export function secondaryRegistrationsToRetainAfterTopologyRead(
  previous: ReadonlyMap<string, CachedPlatformRegistration>,
  topologyRead: DesktopBootstrapsRead,
  nowEpochMs: number,
): ReadonlyMap<string, CachedPlatformRegistration> {
  if (topologyRead._tag === "Success") {
    return new Map();
  }
  return new Map(
    [...previous].filter(
      ([, cached]) => cached.expiresAtEpochMs !== undefined && nowEpochMs < cached.expiresAtEpochMs,
    ),
  );
}

const layerPlatformConnectionSource = Layer.effect(
  PlatformConnectionSource.PlatformConnectionSource,
  Effect.gen(function* () {
    if (isRelayCompanion() || isLocalEnvironmentDisabled()) {
      return PlatformConnectionSource.PlatformConnectionSource.of({
        registrations: Stream.empty,
      });
    }
    const starting = yield* loadStartingPrimaryRegistration();
    // Kept like a discovered one: dropping a platform environment clears its drafts.
    const cacheRef = yield* Ref.make(
      new Map<string, CachedPlatformRegistration>(
        starting === undefined ? [] : [[PRIMARY_LOCAL_ENVIRONMENT_ID, starting]],
      ),
    );
    const rejectedRef = yield* Ref.make(new Map<string, RejectedSecondaryBootstrap>());

    const buildPlatformRegistrations = Effect.gen(function* () {
      const previous = yield* Ref.get(cacheRef);
      const nowEpochMs = yield* Clock.currentTimeMillis;
      const next = new Map<string, CachedPlatformRegistration>();
      const registrations: Array<PlatformConnectionRegistration> = [];

      const topologyRead = readDesktopBootstrapsResult();
      const primaryTopologyRead = readPrimaryEnvironmentTargetResult(topologyRead);
      const retainedPrimary = primaryRegistrationToRetainAfterTopologyRead(
        previous,
        primaryTopologyRead,
      );
      if (retainedPrimary !== undefined) {
        next.set(PRIMARY_LOCAL_ENVIRONMENT_ID, retainedPrimary);
        registrations.push(retainedPrimary.registration);
      }

      if (primaryTopologyRead._tag === "Failure") {
        yield* Effect.logWarning("Could not read the primary environment topology.", {
          cause: primaryTopologyRead.cause,
        });
      } else if (primaryTopologyRead.target !== null) {
        const primaryTarget = primaryTopologyRead.target;
        const signature = `primary|${primaryTarget.target.httpBaseUrl}|${primaryTarget.target.wsBaseUrl}`;
        const cached = previous.get(PRIMARY_LOCAL_ENVIRONMENT_ID);
        if (
          cached !== undefined &&
          canReuseCachedPlatformRegistration(cached, signature, nowEpochMs)
        ) {
          next.set(PRIMARY_LOCAL_ENVIRONMENT_ID, cached);
          registrations.push(cached.registration);
        } else {
          const built = yield* loadPrimaryConnectionRegistration(primaryTarget).pipe(
            Effect.tapError((error) =>
              Effect.logWarning("Could not discover the primary environment.", { error }),
            ),
            Effect.option,
          );
          if (Option.isSome(built)) {
            const cacheEntry = { signature, registration: built.value };
            next.set(PRIMARY_LOCAL_ENVIRONMENT_ID, cacheEntry);
            registrations.push(built.value);
          }
        }
      }

      for (const [id, cached] of secondaryRegistrationsToRetainAfterTopologyRead(
        previous,
        topologyRead,
        nowEpochMs,
      )) {
        next.set(id, cached);
        registrations.push(cached.registration);
      }

      if (topologyRead._tag === "Failure") {
        yield* Effect.logWarning("Could not read the desktop-local backend topology.", {
          cause: topologyRead.cause,
        });
      } else {
        const rejected = yield* Ref.get(rejectedRef);
        const nextRejected = new Map<string, RejectedSecondaryBootstrap>();
        for (const bootstrap of topologyRead.secondaries) {
          // The cached bearer belongs to the endpoint, not to the bootstrap
          // token it was exchanged for: a new token must not drop a live
          // session (its removal also clears the environment's drafts). The
          // token only decides whether a rejected exchange is retried.
          const endpointSignature = `${bootstrap.httpBaseUrl}|${bootstrap.wsBaseUrl}`;
          const signature = `${endpointSignature}|${bootstrap.bootstrapToken ?? ""}`;
          const cached = previous.get(bootstrap.id);
          // A new token from the desktop means something changed (rotation, a
          // restarted backend): exchange it rather than reusing a bearer that
          // may be dead. The old bearer stays registered if that exchange fails.
          if (
            cached !== undefined &&
            cached.bootstrapToken === bootstrap.bootstrapToken &&
            canReuseCachedPlatformRegistration(cached, endpointSignature, nowEpochMs)
          ) {
            next.set(bootstrap.id, cached);
            registrations.push(cached.registration);
            continue;
          }
          const previouslyRejected = rejected.get(bootstrap.id);
          if (isRejectedSecondaryBootstrap(previouslyRejected, signature, nowEpochMs)) {
            nextRejected.set(bootstrap.id, previouslyRejected);
            if (
              cached !== undefined &&
              canRetainCachedPlatformRegistrationAfterRefreshFailure(
                cached,
                endpointSignature,
                nowEpochMs,
              )
            ) {
              next.set(bootstrap.id, cached);
              registrations.push(cached.registration);
            }
            continue;
          }
          const built = yield* loadSecondaryConnectionRegistration(bootstrap).pipe(
            Effect.tapError((error) =>
              Effect.logWarning("Could not connect a desktop-local backend.", {
                id: bootstrap.id,
                error,
              }),
            ),
            Effect.tapError((error) =>
              isRejectedBootstrapCredentialError(error)
                ? // Back off from when the rejection arrived; the exchanges in
                  // this poll can take longer than the first backoff step.
                  Clock.currentTimeMillis.pipe(
                    Effect.map((rejectedAtEpochMs) =>
                      nextRejected.set(
                        bootstrap.id,
                        nextRejectedSecondaryBootstrap(
                          previouslyRejected,
                          signature,
                          rejectedAtEpochMs,
                        ),
                      ),
                    ),
                  )
                : Effect.void,
            ),
            Effect.option,
          );
          if (Option.isSome(built)) {
            const cacheEntry = {
              signature: endpointSignature,
              ...(bootstrap.bootstrapToken === undefined
                ? {}
                : { bootstrapToken: bootstrap.bootstrapToken }),
              ...built.value,
            };
            next.set(bootstrap.id, cacheEntry);
            registrations.push(built.value.registration);
          } else if (
            cached !== undefined &&
            canRetainCachedPlatformRegistrationAfterRefreshFailure(
              cached,
              endpointSignature,
              nowEpochMs,
            )
          ) {
            next.set(bootstrap.id, cached);
            registrations.push(cached.registration);
          }
        }
        yield* Ref.set(rejectedRef, nextRejected);
      }

      yield* Ref.set(cacheRef, next);
      return registrations as ReadonlyArray<PlatformConnectionRegistration>;
    }).pipe(Effect.provide(FetchHttpClient.layer));

    return PlatformConnectionSource.PlatformConnectionSource.of({
      registrations: Stream.tick(PLATFORM_POLL_INTERVAL).pipe(
        Stream.mapEffect(() => buildPlatformRegistrations),
      ),
    });
  }),
);

const layerEnvironmentOwnedDataCleanup = Layer.succeed(
  Persistence.EnvironmentOwnedDataCleanup,
  Persistence.EnvironmentOwnedDataCleanup.of({
    clear: Effect.fn("Persistence.EnvironmentOwnedDataCleanup.clear")(function (environmentId) {
      return Effect.promise(async () => {
        const { clearThreadOutboxEnvironment } = await import("../state/threadOutbox");
        await clearThreadOutboxEnvironment(environmentId);
        clearComposerDraftsEnvironment(environmentId);
        clearIssueCommentDraftsEnvironment(appAtomRegistry, environmentId);
      }).pipe(
        Effect.andThen(
          Effect.ignore(browserThreadTriageOutboxStore.clearEnvironment(environmentId)),
        ),
      );
    }),
  }),
);

const layerStoredPlatformConnectionSource = layerPlatformConnectionSource.pipe(
  Layer.provideMerge(ConnectionStorage.layer),
);

type ConnectionPlatformLayerSource =
  | typeof AppIdentityStorage.layer
  | typeof layerConnectivity
  | typeof layerWakeups
  | typeof layerCapabilities
  | typeof layerStoredPlatformConnectionSource
  | typeof layerEnvironmentOwnedDataCleanup;

export const layer: Layer.Layer<
  Layer.Success<ConnectionPlatformLayerSource>,
  Layer.Error<ConnectionPlatformLayerSource>,
  Layer.Services<ConnectionPlatformLayerSource>
> = Layer.mergeAll(
  AppIdentityStorage.layer,
  layerConnectivity,
  layerWakeups,
  layerCapabilities,
  layerStoredPlatformConnectionSource,
  layerEnvironmentOwnedDataCleanup,
);
