import type {
  AuthAccessSnapshot,
  AuthAccessStreamEvent,
  AuthAccessStreamSnapshotEvent,
  AuthCreatePairingCredentialInput,
  AuthRevokeClientSessionInput,
  AuthRevokePairingLinkInput,
} from "@supaterm/contracts/auth";
import { canFallBackToPairingLink } from "@supaterm/contracts/environmentHttp";
import { RelayPreparationError } from "@supaterm/contracts/relay";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { PreparedConnection } from "../connection/model.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { subscribe } from "../rpc/client.ts";
import {
  connectedEnvironment,
  executeAuthenticatedEnvironmentHttpRequest,
  executeConnectedEnvironmentHttpRequest,
} from "./environmentHttpAuth.ts";
import { createEnvironmentCommand, createEnvironmentSubscriptionAtomFamily } from "./runtime.ts";

const ACCESS_REQUEST_TIMEOUT_MS = 8_000;
// The host may first bring its relay up, then publish the words where a new device looks them up.
const PAIRING_WORDS_TIMEOUT_MS = 45_000;

const isRelayPreparationError = Schema.is(RelayPreparationError);

export const fetchEnvironmentPairingWords = Effect.fn(
  "clientRuntime.state.fetchEnvironmentPairingWords",
)(
  function* (input: {
    readonly prepared: PreparedConnection;
    readonly payload: AuthCreatePairingCredentialInput;
  }) {
    const query = { customLookup: "1" } as const;
    const answer = yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared: input.prepared,
      group: "relay",
      url: (urls) => urls.pairingWords({ query }),
      timeoutMs: PAIRING_WORDS_TIMEOUT_MS,
      request: ({ client, headers }) =>
        client
          .pairingWords({ headers, payload: input.payload, query })
          .pipe(Effect.catchTags({ RelayPreparationError: (error) => Effect.succeed(error) })),
    });
    return isRelayPreparationError(answer) ? yield* answer : answer;
  },
  Effect.catchIf(canFallBackToPairingLink, () => Effect.succeed(null)),
  Effect.catchTags({
    RemoteEnvironmentAuthUndeclaredStatusError: (error) =>
      error.status === 404 ? Effect.succeed(null) : Effect.fail(error),
  }),
);

export const EMPTY_AUTH_ACCESS_SNAPSHOT: AuthAccessSnapshot = {
  pairingLinks: [],
  clientSessions: [],
};

function upsertByKey<A>(
  values: ReadonlyArray<A>,
  next: A,
  key: (value: A) => string,
): ReadonlyArray<A> {
  const nextKey = key(next);
  return [...values.filter((value) => key(value) !== nextKey), next];
}

export function applyAuthAccessStreamEvent(
  current: AuthAccessSnapshot,
  event: AuthAccessStreamEvent,
): AuthAccessSnapshot {
  switch (event.type) {
    case "snapshot":
      return event.payload;
    case "pairingLinkUpserted":
      return {
        ...current,
        pairingLinks: upsertByKey(current.pairingLinks, event.payload, (value) => value.id),
      };
    case "pairingLinkRemoved":
      return {
        ...current,
        pairingLinks: current.pairingLinks.filter((value) => value.id !== event.payload.id),
      };
    case "clientUpserted":
      return {
        ...current,
        clientSessions: upsertByKey(
          current.clientSessions,
          event.payload,
          (value) => value.sessionId,
        ),
      };
    case "clientRemoved":
      return {
        ...current,
        clientSessions: current.clientSessions.filter(
          (value) => value.sessionId !== event.payload.sessionId,
        ),
      };
  }
}

function projectAuthAccessSnapshot(
  current: AuthAccessSnapshot,
  event: AuthAccessStreamEvent,
): readonly [AuthAccessSnapshot, ReadonlyArray<AuthAccessStreamEvent>] {
  const snapshot = applyAuthAccessStreamEvent(current, event);
  const projected: AuthAccessStreamSnapshotEvent = {
    version: 1,
    revision: event.revision,
    type: "snapshot",
    payload: snapshot,
  };
  return [snapshot, [projected]];
}

/**
 * Asks for the access snapshot again and returns the one held until the answer arrives. Every
 * other snapshot from then on was read after this call.
 */
export function rereadAuthAccess<E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<AuthAccessStreamEvent, E>>,
): AuthAccessSnapshot | null {
  registry.refresh(atom);
  const event = AsyncResult.getOrElse(registry.get(atom), () => null);
  return event?.type === "snapshot" ? event.payload : null;
}

type AccessTarget = { readonly environmentId: EnvironmentId; readonly input: null };

/**
 * One access list per host, for a client that watches them all and another reader that cannot
 * wait. On each new socket the list waits for `beforeWatched` or for a reader. It waits in the
 * stream because a socket can be swapped in beside a live one, with the list still mounted.
 */
function createWatchedAccessAtoms<A>(
  createList: (
    beforeSubscribe: (environmentId: EnvironmentId) => Effect.Effect<void>,
    idleTtlMs: number,
  ) => (target: AccessTarget) => Atom.Atom<A>,
  beforeWatched: Effect.Effect<void>,
) {
  // Lasts while a wait or a reader holds it.
  const readLatch = Atom.family((_environmentId: EnvironmentId) => Latch.makeUnsafe());
  const watched = createList(
    (environmentId) => Effect.raceFirst(beforeWatched, readLatch(environmentId).await),
    // Everyone lets go of a host that disconnects. Kept, its old list would show until the wait
    // ends, and ask again about a device that was answered meanwhile.
    0,
  );
  // Apart from the list, so that an update of the list does not close the latch.
  const reading = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const latch = readLatch(environmentId);
      latch.openUnsafe();
      get.addFinalizer(() => latch.closeUnsafe());
    }),
  );
  const read = Atom.family((environmentId: EnvironmentId) => {
    const list = watched({ environmentId, input: null });
    return Atom.readable(
      (get) => {
        get(reading(environmentId));
        return get(list);
      },
      (refresh) => refresh(list),
    );
  });
  return { watched, read: ({ environmentId }: AccessTarget) => read(environmentId) };
}

/** Access management runs on the chosen environment with this client's own session there. */
export function createAuthEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
  options?: {
    /** What `watchedAccessChanges` waits for on each new socket. */
    readonly beforeWatchedAccess?: Effect.Effect<void>;
  },
) {
  const createList = (
    beforeSubscribe: (environmentId: EnvironmentId) => Effect.Effect<void>,
    idleTtlMs?: number,
  ) =>
    createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:server:auth-access-changes",
      ...(idleTtlMs === undefined ? {} : { idleTtlMs }),
      subscribe: (_input: null, environmentId) =>
        subscribeDynamic(WS_METHODS.subscribeAuthAccess, () =>
          beforeSubscribe(environmentId).pipe(Effect.as({})),
        ).pipe(Stream.mapAccum(() => EMPTY_AUTH_ACCESS_SNAPSHOT, projectAuthAccessSnapshot)),
    });
  const beforeWatched = options?.beforeWatchedAccess;
  const access =
    beforeWatched === undefined ? undefined : createWatchedAccessAtoms(createList, beforeWatched);
  const accessChanges = access?.read ?? createList(() => Effect.void);
  return {
    createPairingCredential: createEnvironmentCommand(runtime, {
      label: "environment-data:server:auth-create-pairing-credential",
      execute: (input: AuthCreatePairingCredentialInput) =>
        executeConnectedEnvironmentHttpRequest({
          group: "auth",
          url: (urls) => urls.pairingCredential(),
          timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) => client.pairingCredential({ headers, payload: input }),
        }),
    }),
    createPairingWords: createEnvironmentCommand(runtime, {
      label: "environment-data:server:relay-create-pairing-words",
      execute: (payload: AuthCreatePairingCredentialInput) =>
        connectedEnvironment.pipe(
          Effect.flatMap((prepared) => fetchEnvironmentPairingWords({ prepared, payload })),
        ),
    }),
    revokePairingLink: createEnvironmentCommand(runtime, {
      label: "environment-data:server:auth-revoke-pairing-link",
      execute: (input: AuthRevokePairingLinkInput) =>
        executeConnectedEnvironmentHttpRequest({
          group: "auth",
          url: (urls) => urls.revokePairingLink(),
          timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) => client.revokePairingLink({ headers, payload: input }),
        }),
    }),
    revokeClient: createEnvironmentCommand(runtime, {
      label: "environment-data:server:auth-revoke-client",
      execute: (input: AuthRevokeClientSessionInput) =>
        executeConnectedEnvironmentHttpRequest({
          group: "auth",
          url: (urls) => urls.revokeClient(),
          timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) => client.revokeClient({ headers, payload: input }),
        }),
    }),
    revokeOtherClients: createEnvironmentCommand(runtime, {
      label: "environment-data:server:auth-revoke-other-clients",
      execute: (_input: null) =>
        executeConnectedEnvironmentHttpRequest({
          group: "auth",
          url: (urls) => urls.revokeOtherClients(),
          timeoutMs: ACCESS_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) => client.revokeOtherClients({ headers }),
        }).pipe(Effect.map((result) => result.revokedCount)),
    }),
    accessChanges: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:server:auth-access-changes",
      subscribe: (_input: null) =>
        subscribe(WS_METHODS.subscribeAuthAccess, {}).pipe(
          Stream.mapAccum(() => EMPTY_AUTH_ACCESS_SNAPSHOT, projectAuthAccessSnapshot),
        ),
    }),
  };
}
