import { parseRelayAddress } from "@supaterm/shared/relay/protocol";
import type { ExecutionEnvironmentDescriptor } from "@supaterm/contracts/environment";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  SshConnectionProfile,
} from "./catalog.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import {
  credentialMissingError,
  environmentMismatchError,
  mapRemoteEnvironmentError,
  profileMissingError,
} from "./errors.ts";
import type {
  BearerConnectionTarget,
  ConnectionTarget,
  PreparedConnection,
  PrimaryConnectionTarget,
  SshConnectionTarget,
} from "./model.ts";
import { ConnectionBlockedError, type ConnectionAttemptError } from "./model.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import {
  appendOrchestrationProtocol,
  orchestrationProtocolCompatibilityError,
} from "./compatibility.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { leaseRelayOrigin, resolveRelayOrigin } from "../relay/gateway.ts";
import { deriveWsBaseUrl } from "../environment/endpoint.ts";
import { credentialConnectionId } from "./routes.ts";
import { msg } from "gt-i18n";
import { translatableDetail } from "../errors/translatable.ts";

export class ConnectionResolver extends Context.Service<
  ConnectionResolver,
  {
    readonly prepare: (
      entry: ConnectionCatalogEntry,
    ) => Effect.Effect<PreparedConnection, ConnectionAttemptError>;
    /**
     * Authorizes a socket without the orchestration protocol gate, for hosts
     * too old to connect normally. Only update RPCs may run over it.
     */
    readonly prepareForUpdate: (entry: ConnectionCatalogEntry) => Effect.Effect<
      {
        readonly prepared: PreparedConnection;
        readonly descriptor: ExecutionEnvironmentDescriptor;
      },
      ConnectionAttemptError
    >;
  }
>()("@supaterm/client-runtime/connection/resolver/ConnectionResolver") {}

const isBearerProfile = Schema.is(BearerConnectionProfile);
const isSshProfile = Schema.is(SshConnectionProfile);
const isBearerCredential = Schema.is(BearerConnectionCredential);

function primarySocketUrl(target: PrimaryConnectionTarget): string {
  const url = new URL(target.wsBaseUrl);
  if (url.pathname === "" || url.pathname === "/") {
    url.pathname = "/ws";
  }
  return url.toString();
}

const makePrimaryBroker = Effect.fn("clientRuntime.connection.broker.makePrimary")(function* () {
  const auth = yield* ClientCapabilities.PrimaryEnvironmentAuth;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;

  return Effect.fn("clientRuntime.connection.broker.primary")(function* (
    target: PrimaryConnectionTarget,
  ) {
    const bearerToken = yield* auth.bearerToken;
    if (Option.isNone(bearerToken)) {
      return {
        environmentId: target.environmentId,
        label: target.label,
        httpBaseUrl: target.httpBaseUrl,
        socketUrl: primarySocketUrl(target),
        httpAuthorization: null,
        connectionMethod: "direct",
        target,
      } satisfies PreparedConnection;
    }

    const authorized = yield* remote.authorizeBearer({
      expectedEnvironmentId: target.environmentId,
      httpBaseUrl: target.httpBaseUrl,
      wsBaseUrl: target.wsBaseUrl,
      bearerToken: bearerToken.value,
      connectionMethod: "direct",
    });
    return {
      ...authorized,
      connectionMethod: "direct",
      target,
    } satisfies PreparedConnection;
  });
});

const readBearer = Effect.fnUntraced(function* (
  entry: Pick<ConnectionCatalogEntry, "profile"> & { readonly target: BearerConnectionTarget },
  credentials: ConnectionCredentialStore.ConnectionCredentialStore["Service"],
) {
  const target = entry.target;
  const profile = yield* Effect.fromOption(entry.profile, () =>
    profileMissingError(target.connectionId),
  );
  if (!isBearerProfile(profile)) {
    return yield* new ConnectionBlockedError({
      reason: "configuration",
      ...translatableDetail(
        msg`Connection profile ${{ connectionId: target.connectionId }} is not a bearer connection.`,
      ),
    });
  }
  if (profile.environmentId !== target.environmentId) {
    return yield* environmentMismatchError({
      expected: target.environmentId,
      actual: profile.environmentId,
    });
  }
  const credential = yield* credentials.get(credentialConnectionId(target.connectionId)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(credentialMissingError(target.connectionId)),
        onSome: Effect.succeed,
      }),
    ),
  );
  if (!isBearerCredential(credential)) {
    return yield* credentialMissingError(target.connectionId);
  }
  return { profile, credential };
});

export const prepareBackgroundHttp = Effect.fn("ConnectionResolver.prepareBackgroundHttp")(
  function* (
    entry: Pick<ConnectionCatalogEntry, "profile"> & { readonly target: BearerConnectionTarget },
  ) {
    const { target } = entry;
    const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
    const { profile, credential } = yield* readBearer(entry, credentials);
    const connectionMethod = parseRelayAddress(profile.httpBaseUrl) ? "relay" : "direct";
    const { origin } = yield* leaseRelayOrigin(profile.httpBaseUrl, profile.iroh);
    const descriptor = yield* fetchRemoteEnvironmentDescriptor({
      httpBaseUrl: origin,
      timeoutMs: connectionMethod === "relay" ? 8000 : 2500,
      hedge: false,
    }).pipe(Effect.mapError((error) => mapRemoteEnvironmentError(error, connectionMethod)));
    if (descriptor.environmentId !== target.environmentId) {
      return yield* environmentMismatchError({
        expected: target.environmentId,
        actual: descriptor.environmentId,
      });
    }
    const incompatible = orchestrationProtocolCompatibilityError(descriptor);
    if (incompatible) return yield* incompatible;
    return {
      environmentId: target.environmentId,
      label: target.label,
      target,
      descriptor,
      connectionMethod,
      httpBaseUrl: origin,
      httpAuthorization: { _tag: "Bearer", token: credential.token },
      socketUrl: profile.wsBaseUrl,
    } satisfies PreparedConnection;
  },
);

const makeBearerBroker = Effect.fn("clientRuntime.connection.broker.makeBearer")(function* () {
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;

  return Effect.fn("clientRuntime.connection.broker.bearer")(function* (
    entry: ConnectionCatalogEntry & { readonly target: BearerConnectionTarget },
  ) {
    const { target } = entry;
    const { profile, credential } = yield* readBearer(entry, credentials);
    const connectionMethod = parseRelayAddress(profile.httpBaseUrl) ? "relay" : "direct";
    const httpBaseUrl = yield* resolveRelayOrigin(profile.httpBaseUrl, profile.iroh);
    const authorized = yield* remote.authorizeBearer({
      expectedEnvironmentId: target.environmentId,
      httpBaseUrl,
      wsBaseUrl:
        httpBaseUrl === profile.httpBaseUrl ? profile.wsBaseUrl : deriveWsBaseUrl(httpBaseUrl),
      bearerToken: credential.token,
      connectionMethod,
    });
    return {
      ...authorized,
      connectionMethod,
      target,
    } satisfies PreparedConnection;
  });
});

const makeSshBroker = Effect.fn("clientRuntime.connection.broker.makeSsh")(function* () {
  const profiles = yield* ConnectionProfileStore.ConnectionProfileStore;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const ssh = yield* ClientCapabilities.SshEnvironmentGateway;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;

  return Effect.fn("clientRuntime.connection.broker.ssh")(function* (
    entry: ConnectionCatalogEntry & { readonly target: SshConnectionTarget },
  ) {
    const target = entry.target;
    const profile = yield* Effect.fromOption(entry.profile, () =>
      profileMissingError(target.connectionId),
    );
    if (!isSshProfile(profile)) {
      return yield* new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(
          msg`Connection profile ${{ connectionId: target.connectionId }} is not an SSH connection.`,
        ),
      });
    }
    if (profile.environmentId !== target.environmentId) {
      return yield* environmentMismatchError({
        expected: target.environmentId,
        actual: profile.environmentId,
      });
    }
    // Each pairing adds a session on the host, so connects reuse the saved token.
    const saved = Option.getOrUndefined(yield* credentials.get(target.connectionId));
    const savedToken = saved !== undefined && isBearerCredential(saved) ? saved.token : undefined;
    const prepared = yield* ssh.prepare({
      connectionId: target.connectionId,
      expectedEnvironmentId: target.environmentId,
      target: profile.target,
      ...(savedToken === undefined ? {} : { bearerToken: savedToken }),
    });
    if (prepared.bearerToken !== savedToken) {
      yield* credentials.put(
        target.connectionId,
        new BearerConnectionCredential({ token: prepared.bearerToken }),
      );
    }
    const preparedProfile = new SshConnectionProfile({
      connectionId: profile.connectionId,
      environmentId: profile.environmentId,
      label: profile.label,
      target: prepared.bootstrap.target,
    });
    yield* profiles.put(preparedProfile);
    const authorized = yield* remote.authorizeBearer({
      expectedEnvironmentId: target.environmentId,
      httpBaseUrl: prepared.bootstrap.httpBaseUrl,
      wsBaseUrl: prepared.bootstrap.wsBaseUrl,
      bearerToken: prepared.bearerToken,
      connectionMethod: "ssh",
    });
    return {
      ...authorized,
      connectionMethod: "ssh",
      target,
    } satisfies PreparedConnection;
  });
});

/** @public */
export const make = Effect.gen(function* () {
  const primary = yield* makePrimaryBroker();
  const bearer = yield* makeBearerBroker();
  const ssh = yield* makeSshBroker();
  const httpClient = yield* HttpClient.HttpClient;

  const authorize = Effect.fn("clientRuntime.connection.broker.authorize")(function* (
    entry: ConnectionCatalogEntry,
  ) {
    const target: ConnectionTarget = entry.target;
    yield* Effect.annotateCurrentSpan({
      "connection.environment.id": target.environmentId,
      "connection.target.kind": target._tag,
    });
    const authorized: PreparedConnection & {
      readonly descriptor?: ExecutionEnvironmentDescriptor;
    } = yield* (() => {
      switch (target._tag) {
        case "PrimaryConnectionTarget":
          return primary(target);
        case "BearerConnectionTarget":
          return bearer({ ...entry, target });
        case "SshConnectionTarget":
          return ssh({ ...entry, target });
      }
    })();
    const { descriptor: authorizedDescriptor, ...prepared } = authorized;
    const descriptor =
      authorizedDescriptor ??
      (yield* fetchRemoteEnvironmentDescriptor({
        httpBaseUrl: prepared.httpBaseUrl,
      }).pipe(
        Effect.mapError((error) => mapRemoteEnvironmentError(error, prepared.connectionMethod)),
        Effect.provideService(HttpClient.HttpClient, httpClient),
      ));
    if (descriptor.environmentId !== target.environmentId) {
      return yield* environmentMismatchError({
        expected: target.environmentId,
        actual: descriptor.environmentId,
      });
    }
    return { prepared, descriptor };
  });

  const prepare = Effect.fn("clientRuntime.connection.broker.prepare")(function* (
    entry: ConnectionCatalogEntry,
  ) {
    const { prepared, descriptor } = yield* authorize(entry);
    const compatibilityError = orchestrationProtocolCompatibilityError(descriptor);
    if (compatibilityError !== null) {
      return yield* compatibilityError;
    }
    return {
      ...prepared,
      descriptor,
      socketUrl: appendOrchestrationProtocol(prepared.socketUrl),
    };
  });

  return ConnectionResolver.of({ prepare, prepareForUpdate: authorize });
});

export const layer = Layer.effect(ConnectionResolver, make);
