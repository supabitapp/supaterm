import {
  AuthSessionId,
  type MilestoneEvent as MilestoneEventValue,
  MilestoneEvent,
  ProjectId,
  ThreadId,
} from "@supaterm/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { McpSchema, type McpServer } from "effect/ai";

import * as SessionStore from "../auth/SessionStore.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as MilestoneHub from "./MilestoneHub.ts";

const MAX_EVENTS = 1_000;
const DEFAULT_EVENTS = 100;

const Parameters = Schema.Struct({
  projectIds: Schema.optional(Schema.Array(ProjectId)),
  threadIds: Schema.optional(Schema.Array(ThreadId)),
  includeSubagentChildren: Schema.optional(
    Schema.Boolean.annotate({ description: "Also subagent threads." }),
  ),
});

const DESCRIPTIONS: Record<MilestoneEventValue["type"], string> = {
  "thread.run_settled": "A thread's turn ended: completed, failed, interrupted or cancelled.",
  "thread.needs_input": "An agent waits on a person to answer a question or approve an action.",
  "thread.input_resolved": "A question or approval an agent waited on was answered, or lapsed.",
  "thread.guest_request": "A guest on a shared thread asked for something.",
  "thread.guest_request_resolved": "A guest's request was sent, dismissed, or its link closed.",
  "pr.watch_wake": "A watched pull request changed and woke its thread.",
};

export const make = Effect.gen(function* () {
  const hub = yield* MilestoneHub.MilestoneHub;
  const sessions = yield* Effect.serviceOption(SessionStore.SessionStore);
  const untilRevoked = Effect.fnUntraced(function* <A>(items: Stream.Stream<A>) {
    const scope = yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext);
    const sessionId = Option.getOrUndefined(scope)?.client?.sessionId;
    if (sessionId === undefined || Option.isNone(sessions)) return items;
    const revoked = sessions.value.awaitInvalidation(AuthSessionId.make(sessionId)).pipe(
      Effect.ignore,
      Effect.andThen(
        Effect.fail(
          new McpSchema.Forbidden({
            message: "Access revoked",
            data: { reason: "Access revoked" },
          }),
        ),
      ),
    );
    return items.pipe(Stream.interruptWhen(revoked));
  });
  const digest = yield* Digest.Digest;
  const occurrence = ({ event }: MilestoneHub.PositionedMilestone) =>
    Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(event.id)), (hash) => ({
      eventId: `evt_${Base64Url.encode(hash).slice(0, 22)}`,
      timestamp: event.occurredAt,
      data: event,
    }));
  return MilestoneEvent.members.map((payload) => {
    const type = payload.fields.type.literal;
    const filterOf = (args: typeof Parameters.Type) => ({ ...args, types: [type] });
    return {
      name: type,
      description: DESCRIPTIONS[type],
      parameters: Parameters,
      payload,
      poll: (args, request) =>
        hub
          .read({
            cursor: request.cursor,
            maxAgeMs: request.maxAgeMs,
            filter: filterOf(args),
            limit: Math.min(request.maxEvents ?? DEFAULT_EVENTS, MAX_EVENTS),
          })
          .pipe(
            Effect.flatMap((page) =>
              Effect.map(Effect.forEach(page.events, occurrence), (events) => ({
                ...page,
                events,
              })),
            ),
          ),
      stream: Effect.fn("MilestoneEvents.stream")(function* (
        args: typeof Parameters.Type,
        request: McpServer.EventStreamRequest,
      ) {
        const { cursor, truncated, items } = yield* hub.follow({
          cursor: request.cursor,
          maxAgeMs: request.maxAgeMs,
          filter: filterOf(args),
        });
        return {
          cursor,
          truncated,
          items: yield* untilRevoked(
            items.pipe(
              Stream.mapEffect(
                (item): Effect.Effect<McpServer.EventStreamItem<MilestoneEventValue>> =>
                  item._tag === "Milestone"
                    ? Effect.map(occurrence(item), (event) => ({
                        _tag: "Event" as const,
                        cursor: item.cursor,
                        ...event,
                      }))
                    : Effect.succeed(item),
              ),
            ),
          ),
        };
      }),
    } satisfies McpServer.EventOptions<typeof Parameters, typeof payload, never>;
  });
});
