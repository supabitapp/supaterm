import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  ORCHESTRATION_PROTOCOL_VERSION,
  type ExecutionEnvironmentDescriptor,
} from "@supaterm/contracts/environment";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import type { ServerSelfUpdateInput, ServerSelfUpdateResult } from "@supaterm/contracts/server";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { makeWsRpcProtocolClient, PING_TIMEOUT } from "../rpc/protocol.ts";
import {
  isLegacyUpdateHandoffLoss,
  localizeServerSelfUpdateError,
  resolveServerUpdateProgressResult,
  withDesktopRestart,
} from "../state/server.ts";
import * as ConnectionResolver from "./resolver.ts";
import * as EnvironmentRegistry from "./registry.ts";
import { connectionRoutes, routeEntry, routeHttpBaseUrl, usableRoutes } from "./routes.ts";

// A v1 host restarting into v2 runs migrations before its descriptor answers again.
const OUTDATED_HOST_RESTART_TIMEOUT = Duration.minutes(4);
const SOCKET_OPEN_TIMEOUT = "15 seconds";

export class OutdatedHostUpdateError extends Schema.TaggedError<OutdatedHostUpdateError>()(
  "OutdatedHostUpdateError",
  {
    environmentId: Schema.String,
    message: Schema.String,
  },
) {}

export type OutdatedHostUpdateStage = "downloading" | "installing" | "resuming";

const reachOutdatedHost = Effect.fn("clientRuntime.connection.reachOutdatedHost")(function* (
  environmentId: EnvironmentId,
) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const resolver = yield* ConnectionResolver.ConnectionResolver;
  const entry = (yield* SubscriptionRef.get(registry.entries)).get(environmentId);
  if (entry === undefined) {
    return yield* new EnvironmentRegistry.EnvironmentNotRegisteredError({ environmentId });
  }
  const { prepared, descriptor } = yield* Effect.firstSuccessOf(
    usableRoutes(entry).map((route) => resolver.prepareForUpdate(routeEntry(entry, route))),
  );
  return { entry, prepared, descriptor };
});

// The normal session cannot read config from a host behind the protocol gate.
export const describeOutdatedHost = (environmentId: EnvironmentId) =>
  reachOutdatedHost(environmentId).pipe(Effect.map(({ descriptor }) => descriptor));

/**
 * The normal session refuses to open against such a host, so this opens a bare
 * socket and calls only the self-update RPCs, whose wire shape has not changed
 * across protocol versions.
 */
export const updateOutdatedHost = (
  environmentId: EnvironmentId,
  input: ServerSelfUpdateInput,
  onStage: (stage: OutdatedHostUpdateStage) => Effect.Effect<void>,
) =>
  withDesktopRestart(input, (request) =>
    updateOutdatedHostAttempt(environmentId, request, onStage),
  );

const updateOutdatedHostAttempt = Effect.fn("clientRuntime.connection.updateOutdatedHost")(
  function* (
    environmentId: EnvironmentId,
    input: ServerSelfUpdateInput,
    onStage: (stage: OutdatedHostUpdateStage) => Effect.Effect<void>,
  ) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const webSocketConstructor = yield* Socket.WebSocketConstructor;
    const httpClient = yield* HttpClient.HttpClient;
    const { entry, prepared, descriptor } = yield* reachOutdatedHost(environmentId);
    // An attempt started during the update can still report the old version, so drop it too.
    const clearBlock = registry.setCompatibility(environmentId, null, { restart: true });

    if (isCompatibleDescriptor(descriptor)) {
      yield* clearBlock;
      return { targetVersion: descriptor.serverVersion };
    }

    const capabilities = descriptor.capabilities;
    if (
      capabilities.serverSelfUpdate === undefined ||
      (capabilities.serverSelfUpdate === "desktop-managed" &&
        capabilities.desktopAppUpdate !== true)
    ) {
      return yield* new OutdatedHostUpdateError({
        environmentId,
        message: `Update Supaterm on ${descriptor.label} manually; it cannot update itself.`,
      });
    }

    const result = yield* Effect.scoped(
      Effect.gen(function* () {
        const protocolContext = yield* Layer.build(
          Layer.effect(
            RpcClient.Protocol,
            RpcClient.makeProtocolSocket({
              pingTimeout: PING_TIMEOUT,
              retryTransientErrors: false,
              retryPolicy: Schedule.recurs(0),
            }),
          ).pipe(
            Layer.provide(
              Layer.mergeAll(
                Socket.layerWebSocket(prepared.socketUrl, {
                  openTimeout: SOCKET_OPEN_TIMEOUT,
                  ...(prepared.socketHeaders ? { headers: prepared.socketHeaders } : {}),
                }).pipe(
                  Layer.provide(Layer.succeed(Socket.WebSocketConstructor, webSocketConstructor)),
                ),
                RpcSerialization.layerJson,
              ),
            ),
          ),
        );
        const client = yield* makeWsRpcProtocolClient.pipe(Effect.provide(protocolContext));

        let updateResult: ServerSelfUpdateResult;
        if (capabilities.serverSelfUpdateProgress === true) {
          const terminal = yield* Ref.make(Option.none<ServerSelfUpdateResult>());
          let receivedProgress = false;
          const streamExit = yield* client[WS_METHODS.serverUpdateServerWithProgress](input).pipe(
            Stream.runForEach((event) =>
              event.type === "complete"
                ? Ref.set(terminal, Option.some(event.result))
                : Effect.sync(() => {
                    receivedProgress = true;
                  }).pipe(Effect.andThen(onStage(event.stage))),
            ),
            Effect.exit,
          );
          const selfUpdateMethod = capabilities.serverSelfUpdate;
          // Desktop preparation needs its terminal commit token.
          const accepted =
            receivedProgress && selfUpdateMethod === "boot-service"
              ? { targetVersion: input.targetVersion, method: selfUpdateMethod }
              : undefined;
          updateResult = yield* resolveServerUpdateProgressResult(
            input.targetVersion,
            yield* Ref.get(terminal),
            streamExit,
            accepted,
          );
        } else {
          updateResult = yield* client[WS_METHODS.serverUpdateServer](input).pipe(
            // Older servers can drop the socket before acknowledging the restart.
            Effect.catchCauseIf(
              (cause) =>
                capabilities.serverSelfUpdate === "boot-service" &&
                isLegacyUpdateHandoffLoss(cause),
              () =>
                Effect.succeed({
                  targetVersion: input.targetVersion,
                  method: "boot-service",
                } satisfies ServerSelfUpdateResult),
            ),
          );
        }

        const commitToken = updateResult.desktopRestartToken ?? updateResult.desktopUpdateToken;
        if (updateResult.method === "desktop-app" && commitToken !== undefined) {
          // The commit relaunches the desktop app, so a dropped socket is success.
          yield* client[WS_METHODS.serverCommitDesktopUpdate]({
            requestId: commitToken,
          }).pipe(
            Effect.catchCauseIf(
              (cause) => isLegacyUpdateHandoffLoss(cause),
              () => Effect.void,
            ),
          );
        }
        return updateResult;
      }),
    ).pipe(Effect.mapError(localizeServerSelfUpdateError));

    if (result.upToDate) return result;
    if (result.desktopRestartToken === undefined) yield* onStage("resuming");
    const pollUrls = [
      prepared.httpBaseUrl,
      ...connectionRoutes(entry).flatMap((route) => routeHttpBaseUrl(route) ?? []),
    ].filter((url, index, all) => all.indexOf(url) === index);
    const resumed = yield* Effect.firstSuccessOf(
      pollUrls.map((httpBaseUrl) =>
        fetchRemoteEnvironmentDescriptor({ httpBaseUrl }).pipe(
          Effect.filterOrFail(
            (descriptor) =>
              descriptor.environmentId === environmentId &&
              (result.desktopRestartToken !== undefined || isCompatibleDescriptor(descriptor)),
            () => "not-ready" as const,
          ),
        ),
      ),
    ).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.option,
      Effect.repeat({
        schedule: Schedule.spaced(Duration.seconds(1)),
        until: Option.isSome,
      }),
      Effect.timeoutOption(OUTDATED_HOST_RESTART_TIMEOUT),
      Effect.map(Option.flatten),
    );
    if (Option.isNone(resumed)) {
      return yield* new OutdatedHostUpdateError({
        environmentId,
        message: `${descriptor.label} did not come back on a compatible Supaterm version.`,
      });
    }

    if (result.desktopRestartToken !== undefined) return result;
    yield* clearBlock;
    return { ...result, targetVersion: resumed.value.serverVersion };
  },
);

function isCompatibleDescriptor(descriptor: ExecutionEnvironmentDescriptor): boolean {
  return descriptor.orchestrationProtocolVersion === ORCHESTRATION_PROTOCOL_VERSION;
}
