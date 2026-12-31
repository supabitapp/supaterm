import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as Fleet from "./Fleet.ts";

// A session answer is a credential.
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
