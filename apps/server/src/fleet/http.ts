import { AuthStandardClientScopes } from "@supaterm/contracts/auth";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import type { FleetCommand, FleetCommandResult, FleetError } from "@supaterm/contracts/fleet";
import * as Effect from "effect/Effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import type { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import { requireEnvironmentScope } from "../auth/http.ts";
import { deriveAuthClientMetadata } from "../auth/utils.ts";
import * as FleetAccess from "./FleetAccess.ts";
import * as FleetCommands from "./FleetCommands.ts";

const noStore = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(
    HttpServerResponse.setHeaders(response, { "cache-control": "no-store", pragma: "no-cache" }),
  ),
);

const runFleetCommand = Effect.fn("fleet.runCommand")(function* (
  commands: FleetCommands.FleetCommands["Service"],
  command: FleetCommand,
  callerSessionId: AuthSessionId,
): Effect.fn.Return<FleetCommandResult, FleetError> {
  switch (command.type) {
    case "show":
      return { snapshot: yield* commands.show };
    case "create":
      return { snapshot: yield* commands.create };
    case "invite": {
      const invitation = yield* commands.invite(command, callerSessionId);
      return { snapshot: yield* commands.show, invitation };
    }
    case "preview": {
      const preview = yield* commands.preview(command.invitation);
      return { snapshot: yield* commands.show, preview };
    }
    case "join":
      return { snapshot: yield* commands.join(command.invitation) };
    case "leave": {
      const { delivered } = yield* commands.leave;
      return { snapshot: yield* commands.show, delivered };
    }
    case "forget":
      return { snapshot: yield* commands.forget };
    case "remove":
      return { snapshot: yield* commands.remove(command.enrollmentId) };
    case "allow":
      return { snapshot: yield* commands.allow(command.enrollmentId) };
  }
});

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "fleet",
  Effect.fnUntraced(function* (handlers) {
    const access = yield* FleetAccess.FleetAccess;
    const auth = yield* EnvironmentAuth;
    const commands = yield* FleetCommands.FleetCommands;
    const clientOf = Effect.fnUntraced(function* (
      presented: Parameters<typeof deriveAuthClientMetadata>[0]["presented"],
    ) {
      yield* noStore;
      const request = yield* HttpServerRequest.HttpServerRequest;
      return deriveAuthClientMetadata({
        request,
        ...(presented === undefined ? {} : { presented }),
      });
    });
    return handlers
      .handle("challenge", ({ payload }) => access.challenge(payload))
      .handle("invitation", ({ payload }) => access.preview(payload.credential))
      .handle(
        "enroll",
        Effect.fn("environment.fleet.enroll")(function* ({ payload }) {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const browser =
            payload.subject.kind === "app" && request.headers.cookie !== undefined
              ? yield* auth
                  .authenticateHttpRequest(request)
                  .pipe(Effect.orElseSucceed(() => undefined))
              : undefined;
          return yield* access.enroll(payload, yield* clientOf(payload.client), browser);
        }),
      )
      .handle("session", ({ payload }) =>
        clientOf(payload.client).pipe(
          Effect.flatMap((client) => access.issue("app", payload, client)),
        ),
      )
      .handle("peer", ({ payload }) =>
        clientOf(payload.client).pipe(
          Effect.flatMap((client) => access.issue("computer", payload, client)),
        ),
      )
      .handle("sync", ({ payload }) => access.sync(payload))
      .handle(
        "manage",
        Effect.fn("environment.fleet.manage")(function* ({ payload }) {
          yield* noStore;
          for (const scope of AuthStandardClientScopes) yield* requireEnvironmentScope(scope);
          const session = yield* requireEnvironmentScope(AuthStandardClientScopes[0]);
          return yield* runFleetCommand(commands, payload, session.sessionId);
        }),
      );
  }),
);
