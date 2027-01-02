import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { DesktopSshEnvironmentTarget } from "@supaterm/contracts/ipc";
import type { FleetId } from "@supaterm/contracts/fleet";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import { resolveRemotePairingTarget } from "@supaterm/shared/remote";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { bootstrapRemoteBearerSession, fetchRemoteSessionState } from "../authorization/remote.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { deriveWsBaseUrl, normalizeHttpBaseUrl } from "../environment/endpoint.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  type ConnectionCatalogEntry,
  type ConnectionCredential,
  SshConnectionProfile,
  SshConnectionRegistration,
} from "./catalog.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import { mapRemoteEnvironmentError } from "./errors.ts";
import {
  BearerConnectionTarget,
  ConnectionBlockedError,
  SshConnectionTarget,
  type ConnectionAttemptError,
} from "./model.ts";
import * as Persistence from "../platform/persistence.ts";
import * as EnvironmentRegistry from "./registry.ts";
import { orchestrationProtocolCompatibilityError } from "./compatibility.ts";
import {
  advertisedIrohRelayUrls,
  connectionRouteId,
  connectionRoutes,
  credentialAllowsAddress,
  credentialConnectionId,
  fleetConnectionId,
  isFleetRoute,
  isLearned,
  pairingFallbackRoutes,
  routeEntry,
  routesAt,
  sendsTokenInClear,
  sshTargetKey,
  typedAddressRoute,
} from "./routes.ts";
import { leaseRelayOrigin } from "../relay/gateway.ts";
import { FleetClient, type FleetEnrollment, type FleetFallbackReason } from "../fleet/client.ts";
import { computerInvitationError } from "../fleet/requests.ts";
import { reachPairingServer } from "./pairing.ts";
import { msg } from "gt-i18n";
import { detailFromError, translatableDetail } from "../errors/translatable.ts";

export interface PairingConnectionInput {
  readonly pairingUrl?: string;
  readonly host?: string;
  readonly pairingCode?: string;
  /** When set, the pairing must resolve to an existing environment route. */
  readonly expectedEnvironmentId?: EnvironmentId;
}

/**
 * What a fleet invitation did. `single-computer` means the app joined no fleet and reaches only
 * the computer that made the invitation.
 */
export type PairingFleetOutcome =
  | { readonly _tag: "joined"; readonly fleetId: FleetId }
  | { readonly _tag: "single-computer"; readonly reason: FleetFallbackReason };

export interface PairingOutcome {
  readonly environmentId: EnvironmentId;
  /** Absent for a link or code that had nothing to do with a fleet. */
  readonly fleet?: PairingFleetOutcome;
}

export interface EnvironmentReachabilityInput {
  readonly host: string;
  readonly environmentId: EnvironmentId;
  readonly irohRelayUrls?: IrohRelayUrls;
}

export interface SshConnectionInput {
  readonly target: DesktopSshEnvironmentTarget;
  readonly label?: string;
  readonly expectedEnvironmentId?: EnvironmentId;
}

export interface BearerConnectionUpdateInput {
  readonly environmentId: EnvironmentId;
  readonly httpBaseUrl: string;
}

export class ConnectionOnboarding extends Context.Service<
  ConnectionOnboarding,
  {
    /** Pairs with a link or code, and joins the fleet when it is a fleet's app invitation. */
    readonly pair: (
      input: PairingConnectionInput,
    ) => Effect.Effect<
      PairingOutcome,
      ConnectionAttemptError | Persistence.ConnectionPersistenceError
    >;
    /** `pair`, for callers that only open the environment it reached. */
    readonly registerPairing: (
      input: PairingConnectionInput,
    ) => Effect.Effect<
      EnvironmentId,
      ConnectionAttemptError | Persistence.ConnectionPersistenceError
    >;
    readonly registerSsh: (
      input: SshConnectionInput,
    ) => Effect.Effect<
      EnvironmentId,
      ConnectionAttemptError | Persistence.ConnectionPersistenceError
    >;
    readonly updateBearer: (
      input: BearerConnectionUpdateInput,
    ) => Effect.Effect<void, ConnectionAttemptError | Persistence.ConnectionPersistenceError>;
    /** Whether `host` answers this device as `environmentId`. Nothing is sent but the question. */
    readonly reaches: (input: EnvironmentReachabilityInput) => Effect.Effect<boolean>;
  }
>()("@supaterm/client-runtime/connection/onboarding/ConnectionOnboarding") {}

const resolvePairingTarget = Effect.fn("clientRuntime.connection.onboarding.resolvePairingTarget")(
  function* (input: PairingConnectionInput) {
    return yield* Effect.try({
      try: () => resolveRemotePairingTarget(input),
      catch: (cause) =>
        new ConnectionBlockedError({
          reason: "configuration",
          ...(cause instanceof Error
            ? detailFromError(cause)
            : translatableDetail(msg("The pairing details are invalid."))),
        }),
    });
  },
);

/**
 * Re-pairing an address the user already paired keeps that route's id, so the
 * routes learned through it stay attached and share the new credential.
 */
function pairingConnectionId(
  entry: ConnectionCatalogEntry | undefined,
  environmentId: EnvironmentId,
  httpBaseUrl: string,
): string {
  const paired =
    entry === undefined
      ? undefined
      : routesAt(entry, httpBaseUrl).find(
          (route) => route.target._tag === "BearerConnectionTarget" && !isLearned(route),
        );
  return paired === undefined
    ? `bearer:${environmentId}:${new URL(httpBaseUrl).origin}`
    : connectionRouteId(paired.target);
}

const reachPairingTarget = Effect.fn("clientRuntime.connection.onboarding.reachPairingTarget")(
  function* (
    input: PairingConnectionInput,
    entries: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
  ) {
    const target = yield* resolvePairingTarget(input);
    if (target.fleet?.kind === "computer") return yield* computerInvitationError();
    if (
      input.expectedEnvironmentId !== undefined &&
      target.environmentId !== undefined &&
      input.expectedEnvironmentId !== target.environmentId
    ) {
      return yield* new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(msg("This pairing link belongs to a different environment.")),
      });
    }
    const expected = input.expectedEnvironmentId ?? target.environmentId;
    const reached = yield* reachPairingServer({
      httpBaseUrl: target.httpBaseUrl,
      irohRelayUrls: target.irohRelayUrls,
      expectedEnvironmentId: expected,
      fallback: pairingFallbackRoutes(entries, target.httpBaseUrl, expected),
      routes: target.routes ?? [],
    });
    return { target, reached };
  },
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
);

export const preparePairingRegistration = Effect.fn(
  "clientRuntime.connection.onboarding.preparePairingRegistration",
)(
  function* (
    input: PairingConnectionInput,
    entries: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
    alreadyReached?: Effect.Success<ReturnType<typeof reachPairingTarget>>,
  ) {
    const presentation = yield* ClientCapabilities.ClientPresentation;
    const { target, reached } = alreadyReached ?? (yield* reachPairingTarget(input, entries));
    const { descriptor } = reached;
    const registrationHttpBaseUrl =
      reached.source === "hint" ? reached.httpBaseUrl : target.httpBaseUrl;
    const connectionId = pairingConnectionId(
      entries.get(descriptor.environmentId),
      descriptor.environmentId,
      registrationHttpBaseUrl,
    );
    // The host just answered, so its descriptor outranks the hint the link was made with.
    const irohRelayUrls =
      advertisedIrohRelayUrls(registrationHttpBaseUrl, descriptor) ??
      (registrationHttpBaseUrl === target.httpBaseUrl ? target.irohRelayUrls : undefined);
    const route = {
      target: new BearerConnectionTarget({
        environmentId: descriptor.environmentId,
        label: descriptor.label,
        connectionId,
      }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId: descriptor.environmentId,
        label: descriptor.label,
        httpBaseUrl: registrationHttpBaseUrl,
        wsBaseUrl: deriveWsBaseUrl(registrationHttpBaseUrl),
        ...(irohRelayUrls === undefined ? {} : { iroh: { relayUrls: irohRelayUrls } }),
      }),
    };
    // A link may claim any saved environment's id. Only a saved route proves the identity, so
    // any other address must already be known; adding one goes through Add route instead.
    const knownAddressOnly =
      input.expectedEnvironmentId === undefined && reached.source !== "saved";
    // The registry checks again under its lease; this early check keeps a refused code unspent.
    const registry = yield* Effect.serviceOption(EnvironmentRegistry.EnvironmentRegistry);
    if (knownAddressOnly && Option.isSome(registry)) {
      yield* registry.value.assertKnownAddress({ ...route, profile: Option.some(route.profile) });
    }
    const compatibilityError = orchestrationProtocolCompatibilityError(descriptor);
    // An outdated server is still saved so it can be updated from this client.
    if (compatibilityError !== null && compatibilityError.serverUpdateRequired !== true) {
      return yield* compatibilityError;
    }
    const access = yield* bootstrapRemoteBearerSession({
      httpBaseUrl: reached.httpBaseUrl,
      credential: target.credential,
      clientMetadata: presentation.metadata,
    }).pipe(Effect.mapError(mapRemoteEnvironmentError));

    const registration = new BearerConnectionRegistration({
      ...route,
      credential: new BearerConnectionCredential({
        token: access.access_token,
      }),
    });
    return { registration, reachedHttpBaseUrl: reached.httpBaseUrl, knownAddressOnly };
  },
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
);

const isBearerCredential = Schema.is(BearerConnectionCredential);

/**
 * Routes keep the credential they were paired with, so re-pairing after a revoke
 * would fix only the link's address. A reached route the server now rejects takes
 * the new credential; the check only goes to an address already holding the old
 * one. Runs before `register`, whose restarted supervisor reads credentials.
 */
const refreshReachedRouteCredential = Effect.fn(
  "clientRuntime.connection.onboarding.refreshReachedRouteCredential",
)(
  function* (registration: BearerConnectionRegistration, reachedHttpBaseUrl: string) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
    const entry = (yield* SubscriptionRef.get(registry.entries)).get(
      registration.target.environmentId,
    );
    if (entry === undefined) return;
    const reachedRoute = routesAt(entry, reachedHttpBaseUrl).find(
      (route) => route.target._tag === "BearerConnectionTarget",
    );
    // The route borrows another route's credential; checking it here must not
    // carry that credential somewhere a connect would refuse to send it.
    if (reachedRoute === undefined || sendsTokenInClear(connectionRoutes(entry), reachedRoute))
      return;
    const connectionId = credentialConnectionId(connectionRouteId(reachedRoute.target));
    if (connectionId === registration.target.connectionId) return;
    const current = Option.getOrUndefined(yield* credentials.get(connectionId));
    if (current !== undefined && isBearerCredential(current)) {
      const session = yield* fetchRemoteSessionState({
        httpBaseUrl: reachedHttpBaseUrl,
        bearerToken: current.token,
      });
      if (session.authenticated) return;
    }
    yield* credentials.put(connectionId, registration.credential);
  },
  Effect.catch((error) =>
    Effect.logWarning("Could not refresh the credential of the reached route.", { error }),
  ),
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
);

/**
 * Saves the computer that let this app into its fleet, switched on. One the user already paired
 * by hand keeps its own access, and takes the new session only where its host refuses the old one.
 */
const saveInviter = Effect.fn("clientRuntime.connection.onboarding.saveInviter")(function* (
  enrollment: FleetEnrollment,
  { target, reached }: Effect.Success<ReturnType<typeof reachPairingTarget>>,
) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const { environmentId, enrollmentId } = enrollment.host;
  const { descriptor, httpBaseUrl } = reached;
  const credential =
    enrollment.token === undefined
      ? undefined
      : new BearerConnectionCredential({ token: enrollment.token });
  const saved = (yield* SubscriptionRef.get(registry.entries)).get(environmentId);
  const manual =
    saved === undefined ? undefined : connectionRoutes(saved).find((route) => !isFleetRoute(route));
  if (saved !== undefined && manual !== undefined) {
    const route = routesAt(saved, httpBaseUrl).find(
      ({ target }) => target._tag === "BearerConnectionTarget",
    );
    const profile = route === undefined ? undefined : Option.getOrUndefined(route.profile);
    if (credential !== undefined && profile?._tag === "BearerConnectionProfile") {
      const connectionId = profile.connectionId;
      yield* refreshReachedRouteCredential(
        new BearerConnectionRegistration({
          target: new BearerConnectionTarget({
            environmentId,
            label: saved.target.label,
            connectionId: fleetConnectionId(enrollmentId),
          }),
          profile: new BearerConnectionProfile({ ...profile, connectionId }),
          credential,
        }),
        httpBaseUrl,
      );
    }
  } else {
    const connectionId = fleetConnectionId(enrollmentId);
    if (credential !== undefined) yield* credentials.put(connectionId, credential);
    const irohRelayUrls =
      advertisedIrohRelayUrls(httpBaseUrl, descriptor) ??
      (httpBaseUrl === target.httpBaseUrl ? target.irohRelayUrls : undefined);
    yield* registry.placeFleetComputer({
      environmentId,
      fleetId: enrollment.fleetId,
      enrollmentId,
      pairedInClear: enrollment.pairedInClear,
      pairedAt: { httpBaseUrl, label: descriptor.label, irohRelayUrls },
    });
  }
  yield* registry.setCompatibility(environmentId, null);
  yield* registry
    .setEnabled(environmentId, true)
    .pipe(Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }));
  yield* registry.retryNow(environmentId);
});

const pairConnection = Effect.fn("clientRuntime.connection.onboarding.pairConnection")(function* (
  input: PairingConnectionInput,
) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const entries = yield* SubscriptionRef.get(registry.entries);
  const target = yield* reachPairingTarget(input, entries);
  const { credential, fleet } = target.target;
  const fleets = Option.getOrUndefined(yield* Effect.serviceOption(FleetClient));
  const use =
    fleets === undefined
      ? ({ _tag: "Ordinary" } as const)
      : yield* fleets.readInvitation(target.reached, {
          credential,
          fleetId: fleet?.fleetId,
          typed: (input.pairingUrl?.trim() ?? "") === "",
        });
  let fallback = use._tag === "Ordinary" ? use.fallback : undefined;
  if (fleets !== undefined && use._tag === "Fleet") {
    const compatibilityError = orchestrationProtocolCompatibilityError(target.reached.descriptor);
    if (compatibilityError !== null && compatibilityError.serverUpdateRequired !== true) {
      return yield* compatibilityError;
    }
    const enrollment = yield* fleets.enroll(target.reached, { credential, fleetId: use.fleetId });
    if (enrollment !== null) {
      yield* saveInviter(enrollment, target);
      return {
        environmentId: enrollment.host.environmentId,
        fleet: { _tag: "joined", fleetId: use.fleetId },
      } satisfies PairingOutcome;
    }
    fallback = "app-key-unavailable";
  }
  const environmentId = yield* registerSingleComputer(input, entries, target);
  return {
    environmentId,
    ...(fallback === undefined ? {} : { fleet: { _tag: "single-computer", reason: fallback } }),
  } satisfies PairingOutcome;
});

const registerSingleComputer = Effect.fn(
  "clientRuntime.connection.onboarding.registerSingleComputer",
)(function* (...prepare: Parameters<typeof preparePairingRegistration>) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const { registration, reachedHttpBaseUrl, knownAddressOnly } = yield* preparePairingRegistration(
    ...prepare,
  );
  yield* refreshReachedRouteCredential(registration, reachedHttpBaseUrl);
  if (!(yield* registry.register(registration, { knownAddressOnly }))) {
    return registration.target.environmentId;
  }
  yield* registry.setCompatibility(registration.target.environmentId, null);
  yield* registry
    .setEnabled(registration.target.environmentId, true)
    .pipe(Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }));
  return registration.target.environmentId;
});

const REACHABILITY_TIMEOUT_MS = 6_000;

const reachesEnvironment = Effect.fn("clientRuntime.connection.onboarding.reachesEnvironment")(
  function* (input: EnvironmentReachabilityInput) {
    const httpBaseUrl = yield* Effect.try({
      try: () => normalizeHttpBaseUrl(input.host),
      catch: () =>
        new ConnectionBlockedError({
          reason: "configuration",
          ...translatableDetail(msg("The environment URL is invalid.")),
        }),
    });
    const { origin } = yield* leaseRelayOrigin(
      httpBaseUrl,
      input.irohRelayUrls && { relayUrls: input.irohRelayUrls },
    );
    const descriptor = yield* fetchRemoteEnvironmentDescriptor({ httpBaseUrl: origin });
    return descriptor.environmentId === input.environmentId;
  },
  Effect.scoped,
  Effect.timeout(REACHABILITY_TIMEOUT_MS),
  Effect.orElseSucceed(() => false),
);

const isBearerProfile = Schema.is(BearerConnectionProfile);

const updateBearerConnection = Effect.fn(
  "clientRuntime.connection.onboarding.updateBearerConnection",
)(function* (input: BearerConnectionUpdateInput) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const saved = (yield* SubscriptionRef.get(registry.entries)).get(input.environmentId);
  const route = saved === undefined ? undefined : typedAddressRoute(saved);
  const entry = saved === undefined || route === undefined ? undefined : routeEntry(saved, route);
  const credential =
    entry?.target._tag === "BearerConnectionTarget"
      ? yield* credentials.get(entry.target.connectionId)
      : Option.none();
  const registration = yield* prepareBearerConnectionUpdate({
    input,
    entry: Option.fromUndefinedOr(entry),
    credential,
  });
  yield* registry.register(registration);
});

export const prepareBearerConnectionUpdate = Effect.fn(
  "clientRuntime.connection.onboarding.prepareBearerConnectionUpdate",
)(function* (options: {
  readonly input: BearerConnectionUpdateInput;
  readonly entry: Option.Option<ConnectionCatalogEntry>;
  readonly credential: Option.Option<ConnectionCredential>;
}) {
  const entry = Option.getOrNull(options.entry);
  if (
    entry === undefined ||
    entry === null ||
    entry.target._tag !== "BearerConnectionTarget" ||
    Option.isNone(entry.profile) ||
    !isBearerProfile(entry.profile.value)
  ) {
    return yield* new ConnectionBlockedError({
      reason: "configuration",
      ...translatableDetail(msg("Only saved bearer environments can be edited.")),
    });
  }

  const credential = options.credential;
  if (Option.isNone(credential) || !isBearerCredential(credential.value)) {
    return yield* new ConnectionBlockedError({
      reason: "authentication",
      ...translatableDetail(msg("The saved bearer credential is unavailable.")),
    });
  }

  // The server names itself, so a new address keeps the saved name.
  const label = entry.target.label;
  const httpBaseUrl = yield* Effect.try({
    try: () => normalizeHttpBaseUrl(options.input.httpBaseUrl),
    catch: (cause) =>
      new ConnectionBlockedError({
        reason: "configuration",
        ...(cause instanceof Error
          ? detailFromError(cause)
          : translatableDetail(msg("The environment URL is invalid."))),
      }),
  });
  if (!credentialAllowsAddress({ target: entry.target, profile: entry.profile }, httpBaseUrl)) {
    return yield* new ConnectionBlockedError({
      reason: "configuration",
      ...translatableDetail(
        msg(
          "This route's token was paired over an encrypted connection and can't move to this address. Pair again at the new address.",
        ),
      ),
    });
  }
  const connectionId = entry.target.connectionId;
  const { iroh } = entry.profile.value;
  const sameAddress = httpBaseUrl === entry.profile.value.httpBaseUrl;
  return new BearerConnectionRegistration({
    target: new BearerConnectionTarget({
      environmentId: options.input.environmentId,
      label,
      connectionId,
    }),
    profile: new BearerConnectionProfile({
      connectionId,
      environmentId: options.input.environmentId,
      label,
      httpBaseUrl,
      wsBaseUrl: deriveWsBaseUrl(httpBaseUrl),
      ...(iroh !== undefined && sameAddress ? { iroh } : {}),
    }),
    credential: credential.value,
  });
});

const provisionSshRegistration = Effect.fn(
  "clientRuntime.connection.onboarding.prepareSshRegistration",
)(function* (input: SshConnectionInput) {
  const gateway = yield* ClientCapabilities.SshEnvironmentGateway;
  const provisioned = yield* gateway.provision(input.target, input.expectedEnvironmentId);
  const connectionId = `ssh:${provisioned.environmentId}:${sshTargetKey(provisioned.bootstrap.target)}`;
  const label = input.label?.trim() || provisioned.label || provisioned.bootstrap.target.alias;

  const registration = new SshConnectionRegistration({
    target: new SshConnectionTarget({
      environmentId: provisioned.environmentId,
      label,
      connectionId,
    }),
    profile: new SshConnectionProfile({
      connectionId,
      environmentId: provisioned.environmentId,
      label,
      target: provisioned.bootstrap.target,
    }),
    credential: new BearerConnectionCredential({ token: provisioned.bearerToken }),
  });
  return {
    registration,
    finishTunnelClaim: provisioned.finishTunnelClaim,
    sshTunnelClaim: provisioned.bootstrap.tunnelClaim,
  };
});

const registerSshConnection = Effect.fn(
  "clientRuntime.connection.onboarding.registerSshConnection",
)(function* (input: SshConnectionInput) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const { registration, finishTunnelClaim, sshTunnelClaim } = yield* restore(
        provisionSshRegistration(input),
      );
      const { environmentId } = registration.target;
      // Once the write starts, its outcome must decide whether the tunnel is retained.
      const registered = yield* Effect.gen(function* () {
        if (
          input.expectedEnvironmentId !== undefined &&
          environmentId !== input.expectedEnvironmentId
        ) {
          return yield* new ConnectionBlockedError({
            reason: "configuration",
            ...translatableDetail(msg("The SSH target belongs to a different environment.")),
          });
        }
        return yield* registry.register(registration, {
          knownAddressOnly: input.expectedEnvironmentId === undefined,
          ...(sshTunnelClaim === undefined ? {} : { sshTunnelClaim }),
        });
      }).pipe(
        Effect.onExit(
          (exit) => finishTunnelClaim?.(Exit.isSuccess(exit) && exit.value) ?? Effect.void,
        ),
      );
      if (registered) {
        yield* registry.setCompatibility(environmentId, null);
        yield* registry
          .setEnabled(environmentId, true)
          .pipe(Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }));
      }
      return environmentId;
    }),
  );
});

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const httpClient = yield* HttpClient.HttpClient;
  const ssh = yield* ClientCapabilities.SshEnvironmentGateway;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const fleets = yield* Effect.serviceOption(FleetClient);

  const pair: ConnectionOnboarding["Service"]["pair"] = Effect.fnUntraced(
    function* (input) {
      return yield* pairConnection(input);
    },
    Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
    Effect.provideService(ClientCapabilities.ClientPresentation, presentation),
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.provideService(ConnectionCredentialStore.ConnectionCredentialStore, credentials),
    (effect) =>
      Option.isSome(fleets) ? Effect.provideService(effect, FleetClient, fleets.value) : effect,
  );

  // Provisioning retains the delegated onboarding operation spans.
  return ConnectionOnboarding.of({
    pair,
    registerPairing: Effect.fnUntraced(function* (input) {
      return (yield* pair(input)).environmentId;
    }),
    registerSsh: Effect.fnUntraced(
      function* (input) {
        return yield* registerSshConnection(input);
      },
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ClientCapabilities.SshEnvironmentGateway, ssh),
    ),
    updateBearer: Effect.fnUntraced(
      function* (input) {
        return yield* updateBearerConnection(input);
      },
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ConnectionCredentialStore.ConnectionCredentialStore, credentials),
    ),
    reaches: Effect.fnUntraced(
      function* (input) {
        return yield* reachesEnvironment(input);
      },
      Effect.provideService(HttpClient.HttpClient, httpClient),
    ),
  });
});

export const layer = Layer.effect(ConnectionOnboarding, make);
