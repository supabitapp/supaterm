import * as Effect from "effect/Effect";
import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} from "@supaterm/contracts/environment";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClientError from "effect/http/HttpClientError";

import type { PreparedConnection, PreparedHttpAuthorization } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import {
  executeEnvironmentHttpRequest,
  makeEnvironmentHttpApiGroupClient,
  makeEnvironmentHttpApiUrlBuilder,
  RemoteEnvironmentAuthFetchError,
  RemoteEnvironmentAuthTimeoutError,
  type RemoteEnvironmentRequestError,
} from "../rpc/http.ts";
import { msg } from "gt-i18n";
import { translatableMessage } from "../errors/translatable.ts";

export interface EnvironmentHttpAuthHeaders {
  readonly authorization?: string;
}

export function withOrchestrationProtocolHeader(
  headers: EnvironmentHttpAuthHeaders,
): EnvironmentHttpAuthHeaders & {
  readonly [ORCHESTRATION_PROTOCOL_HEADER]: typeof ORCHESTRATION_PROTOCOL_VERSION_TEXT;
} {
  return {
    ...headers,
    [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
  };
}

/**
 * Environments without a bearer credential authenticate with a session cookie,
 * which a cross-origin `fetch` omits unless it opts into credentialed mode. Set
 * per request via `FetchHttpClient.RequestInit`, read from the fiber context.
 */
const withEnvironmentCredentials = <A, E, R>(
  authorization: PreparedHttpAuthorization | null,
  request: Effect.Effect<A, E, R>,
  requestInit: RequestInit | undefined,
): Effect.Effect<A, E, R> =>
  authorization === null
    ? request.pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          ...requestInit,
          credentials: "include",
        }),
      )
    : requestInit === undefined
      ? request
      : request.pipe(Effect.provideService(FetchHttpClient.RequestInit, requestInit));

const environmentAuthHeaders = (
  authorization: PreparedHttpAuthorization | null,
): EnvironmentHttpAuthHeaders =>
  authorization === null ? {} : { authorization: `Bearer ${authorization.token}` };

interface EnvironmentHttpRequestInput<
  Group extends Parameters<typeof makeEnvironmentHttpApiGroupClient>[1],
  A,
  E,
  R,
> {
  readonly url: (urls: ReturnType<typeof makeEnvironmentHttpApiUrlBuilder>[Group]) => string;
  readonly timeoutMs: number;
  readonly group: Group;
  readonly requestInit?: RequestInit;
  readonly request: (input: {
    readonly client: Effect.Success<ReturnType<typeof makeEnvironmentHttpApiGroupClient<Group>>>;
    readonly headers: EnvironmentHttpAuthHeaders;
  }) => Effect.Effect<A, E, R>;
}

const HTTP_ORIGIN_REPORT_TIMEOUT_MS = 5_000;

function isHttpOriginTransportFailure(error: RemoteEnvironmentRequestError): boolean {
  return (
    error._tag === "RemoteEnvironmentAuthTimeoutError" ||
    (error._tag === "RemoteEnvironmentAuthFetchError" &&
      HttpClientError.isHttpClientError(error.cause) &&
      error.cause.reason._tag === "TransportError")
  );
}

/** Asks the supervisor still using `failed`'s origin to check it, so a stale route gets replaced. */
const reportHttpOriginTransportFailure = Effect.fnUntraced(function* (failed: PreparedConnection) {
  const checkForSupervisor = (candidate: EnvironmentSupervisor.EnvironmentSupervisor["Service"]) =>
    candidate.target.environmentId === failed.environmentId &&
    candidate.checkHttpOrigin !== undefined
      ? SubscriptionRef.get(candidate.prepared).pipe(
          Effect.flatMap((current) =>
            Option.isSome(current) && current.value.httpBaseUrl === failed.httpBaseUrl
              ? (candidate.checkHttpOrigin ?? Effect.void)
              : Effect.void,
          ),
        )
      : Effect.void;
  const supervisor = yield* Effect.serviceOption(EnvironmentSupervisor.EnvironmentSupervisor);
  if (Option.isSome(supervisor) && supervisor.value.target.environmentId === failed.environmentId) {
    return yield* checkForSupervisor(supervisor.value);
  }
  const registry = yield* Effect.serviceOption(EnvironmentRegistry.EnvironmentRegistry);
  if (Option.isNone(registry) || typeof registry.value.run !== "function") return;
  yield* Effect.forkDetach(
    registry.value
      .run(
        failed.environmentId,
        EnvironmentSupervisor.EnvironmentSupervisor.pipe(Effect.flatMap(checkForSupervisor)),
      )
      .pipe(Effect.timeoutOption(HTTP_ORIGIN_REPORT_TIMEOUT_MS), Effect.ignore),
    { startImmediately: true },
  );
});

export const executeAuthenticatedEnvironmentHttpRequest = Effect.fn(
  "clientRuntime.state.executeAuthenticatedEnvironmentHttpRequest",
)(function* <Group extends Parameters<typeof makeEnvironmentHttpApiGroupClient>[1], A, E, R>(
  input: EnvironmentHttpRequestInput<Group, A, E, R> & { readonly prepared: PreparedConnection },
): Effect.fn.Return<
  A,
  RemoteEnvironmentRequestError,
  Effect.Services<ReturnType<typeof makeEnvironmentHttpApiGroupClient<Group>>> | R
> {
  const { httpBaseUrl, httpAuthorization } = input.prepared;
  const requestUrl = input.url(makeEnvironmentHttpApiUrlBuilder(httpBaseUrl)[input.group]);
  return yield* Effect.gen(function* () {
    const client = yield* makeEnvironmentHttpApiGroupClient(httpBaseUrl, input.group);
    return yield* executeEnvironmentHttpRequest(
      requestUrl,
      input.timeoutMs,
      withEnvironmentCredentials(
        httpAuthorization,
        input.request({ client, headers: environmentAuthHeaders(httpAuthorization) }),
        input.requestInit,
      ),
    );
  }).pipe(
    Effect.timeoutOrElse({
      duration: input.timeoutMs,
      orElse: () =>
        Effect.fail(
          new RemoteEnvironmentAuthTimeoutError({ requestUrl, timeoutMs: input.timeoutMs }),
        ),
    }),
    Effect.tapError((error) =>
      isHttpOriginTransportFailure(error)
        ? reportHttpOriginTransportFailure(input.prepared)
        : Effect.void,
    ),
  );
});

/** This client's live connection to the supervised environment. */
export const connectedEnvironment = Effect.gen(function* () {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const prepared = yield* SubscriptionRef.get(supervisor.prepared);
  if (Option.isNone(prepared)) {
    return yield* new RemoteEnvironmentAuthFetchError({
      ...translatableMessage(msg("The environment is not connected.")),
      cause: supervisor.target._tag,
    });
  }
  return prepared.value;
});

/** Sends the request with this client's own credentials on the supervised environment. */
export const executeConnectedEnvironmentHttpRequest = Effect.fn(
  "clientRuntime.state.executeConnectedEnvironmentHttpRequest",
)(function* <Group extends Parameters<typeof makeEnvironmentHttpApiGroupClient>[1], A, E, R>(
  input: EnvironmentHttpRequestInput<Group, A, E, R>,
) {
  return yield* executeAuthenticatedEnvironmentHttpRequest({
    ...input,
    prepared: yield* connectedEnvironment,
  });
});
