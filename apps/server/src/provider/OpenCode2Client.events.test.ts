import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe } from "vite-plus/test";

import * as OpenCode2Client from "@supaterm/provider-opencode/server/v2/OpenCode2Client";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const layerServing = (events: ReadonlyArray<unknown>) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(events.map((event) => `data: ${encodeJson(event)}\n\n`).join(""), {
            headers: { "content-type": "text/event-stream" },
          }),
        ),
      ),
    ),
  );

const connect = Effect.gen(function* () {
  const opencode = yield* OpenCode2Client.OpenCode2Client;
  return yield* opencode.connect({ baseUrl: "http://127.0.0.1:4096", password: "secret" });
});

describe("OpenCode2Client events", () => {
  it.effect(
    "keeps an execution's end and start it cannot decode, and skips other unknown events",
    () =>
      Effect.gen(function* () {
        const { events } = yield* connect.pipe(
          Effect.provide(
            OpenCode2Client.layer.pipe(
              Layer.provide(
                layerServing([
                  {
                    id: "evt_1",
                    created: 1,
                    type: "session.hologram.projected",
                    data: { sessionID: "ses_x" },
                  },
                  {
                    id: "evt_0",
                    created: 1,
                    type: "session.execution.started",
                    data: { sessionID: "ses_x", lane: 7 },
                    durable: "not-an-envelope",
                  },
                  {
                    id: "evt_2",
                    created: 1,
                    type: "session.execution.interrupted",
                    data: { sessionID: "ses_x", reason: "budget" },
                    durable: { aggregateID: "ses_x", seq: 1, version: 1 },
                  },
                ]),
              ),
            ),
          ),
        );
        const received = yield* (yield* events).pipe(Stream.runCollect);
        assert.deepStrictEqual<unknown>(received, [
          { type: "unreadable.execution.started", sessionID: "ses_x" },
          {
            type: "unreadable.execution.ended",
            executionType: "session.execution.interrupted",
            sessionID: "ses_x",
            eventID: "evt_2",
          },
        ]);
      }),
  );

  // Recorded from OpenCode 2.6.7. 2.1 dropped the `recent` field both events used to carry.
  it.effect("reads the compaction events OpenCode 2.1 and later send", () =>
    Effect.gen(function* () {
      const { events } = yield* connect.pipe(
        Effect.provide(
          OpenCode2Client.layer.pipe(
            Layer.provide(
              layerServing([
                {
                  id: "evt_2a2ffdce0002414F4gudCQ4vYG",
                  created: 1798031006944,
                  type: "session.compaction.started",
                  location: { directory: "/work" },
                  data: { sessionID: "ses_x", reason: "manual", inputID: "msg_x" },
                  durable: { aggregateID: "ses_x", seq: 71, version: 1 },
                },
                {
                  id: "evt_2a2ffdce90026b2McThpR15kIk",
                  created: 1798031006953,
                  type: "session.compaction.ended",
                  location: { directory: "/work" },
                  data: {
                    sessionID: "ses_x",
                    reason: "manual",
                    model: { id: "lab", providerID: "lab", variant: "default" },
                    text: "## Objective",
                    tokens: { input: 1000, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
                    cost: 0,
                  },
                  durable: { aggregateID: "ses_x", seq: 73, version: 1 },
                },
              ]),
            ),
          ),
        ),
      );
      const received = yield* (yield* events).pipe(Stream.runCollect);
      assert.deepStrictEqual(
        received.map((event) => event.type),
        ["session.compaction.started", "session.compaction.ended"],
      );
    }),
  );
});
