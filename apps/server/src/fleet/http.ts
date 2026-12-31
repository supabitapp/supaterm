import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthEnvironmentScope,
} from "@supaterm/contracts/auth";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { annotateEnvironmentRequest, requireEnvironmentScope } from "../auth/http.ts";
import * as Fleet from "./Fleet.ts";

// Session answers and invitations are credentials.
const noStore = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(
    HttpServerResponse.setHeaders(response, { "cache-control": "no-store", pragma: "no-cache" }),
  ),
);

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "fleet",
  Effect.fnUntraced(function* (handlers) {
    const fleet = yield* Fleet.Fleet;
    return handlers
      .handle("challenge", () => fleet.challenge.pipe(Effect.map((challenge) => ({ challenge }))))
      .handle("join", ({ payload }) =>
        fleet.acceptJoin(payload).pipe(Effect.map((changes) => ({ changes }))),
      )
      .handle("sync", ({ payload }) =>
        fleet.acceptSync(payload).pipe(Effect.map((changes) => ({ changes }))),
      )
      .handle("session", ({ payload }) =>
        noStore.pipe(Effect.andThen(fleet.acceptSession(payload))),
      )
      .handle("link", ({ payload }) => noStore.pipe(Effect.andThen(fleet.acceptLink(payload))));
  }),
);

const callerFor = (endpoint: string, scope: AuthEnvironmentScope) =>
  annotateEnvironmentRequest(endpoint).pipe(
    Effect.andThen(requireEnvironmentScope(scope)),
    Effect.map((session): Fleet.FleetCaller => ({ scopes: [...session.scopes] })),
  );

export const layerAccess = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "fleetAccess",
  Effect.fnUntraced(function* (handlers) {
    const fleet = yield* Fleet.Fleet;
    return handlers
      .handle("state", ({ endpoint }) =>
        callerFor(endpoint.identifier, AuthAccessReadScope).pipe(Effect.andThen(fleet.view)),
      )
      .handle("invite", ({ endpoint }) =>
        callerFor(endpoint.identifier, AuthAccessWriteScope).pipe(
          Effect.tap(() => noStore),
          Effect.flatMap(fleet.invite),
        ),
      )
      .handle("join", ({ endpoint, payload }) =>
        callerFor(endpoint.identifier, AuthAccessWriteScope).pipe(
          Effect.flatMap((caller) => fleet.join(payload.invitationUrl, caller)),
        ),
      )
      .handle("remove", ({ endpoint, payload }) =>
        callerFor(endpoint.identifier, AuthAccessWriteScope).pipe(
          Effect.andThen(fleet.remove(payload.key)),
        ),
      )
      .handle("leave", ({ endpoint }) =>
        callerFor(endpoint.identifier, AuthAccessWriteScope).pipe(Effect.andThen(fleet.leave)),
      );
  }),
);
