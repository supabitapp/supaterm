import { assert, it } from "@effect/vitest";
import { EventId, MessageId, NodeId, PlanId, ThreadId, TurnItemId } from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import {
  makePersistenceLayers,
  makeThread,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { ensureUnrecordedSchema } from "./Migrations.ts";
import * as OrchestrationEventStore from "./OrchestrationEventStore.ts";
import { planModeRetirementPending } from "./retirePlanMode.ts";

const now = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
const nodeId = NodeId.make("node:plan-mode");
const markdown = "# Ship it\n\nRename the quarterly ledger, then run the suite.";

const plan = (threadId: ThreadId, id: string) =>
  ({
    id: EventId.make(`event:${id}`),
    type: "plan.updated",
    threadId,
    nodeId,
    occurredAt: now,
    payload: {
      id: PlanId.make(id),
      threadId,
      runId: null,
      nodeId,
      status: "active",
      kind: "todo_list",
      steps: [{ id: "step-1", text: "Do it", status: "pending" }],
    },
  }) as const;

/** Stores a todo list and a proposed plan the way a build with plan mode did. */
const storeProposedPlan = Effect.fn(function* (threadId: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const sink = yield* EventSink.EventSinkV2;
  const itemId = TurnItemId.make(`${threadId}:item`);
  const proposedId = `${threadId}:proposed`;
  yield* sink.write({
    events: [
      threadCreatedEvent(`${threadId}:created`, makeThread(threadId, now)),
      turnItemUpdatedEvent(`${threadId}:item`, {
        id: itemId,
        type: "assistant_message",
        threadId,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "completed",
        title: null,
        messageId: MessageId.make("message:unused"),
        text: "",
        streaming: false,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
      }),
      plan(threadId, `${threadId}:tasks`),
      plan(threadId, proposedId),
    ],
  });
  const proposedItem = sql`json_set(
    json_remove(payload_json, '$.messageId', '$.text'),
    '$.type', 'proposed_plan', '$.planId', ${proposedId}, '$.markdown', ${markdown}
  )`;
  const proposedPlan = sql`json_set(
    json_remove(payload_json, '$.steps'), '$.kind', 'proposed_plan', '$.markdown', ${markdown}
  )`;
  yield* sql`UPDATE orchestration_v2_projection_turn_items
    SET type = 'proposed_plan', payload_json = ${proposedItem} WHERE thread_id = ${threadId}`;
  yield* sql`UPDATE orchestration_v2_projection_plans
    SET kind = 'proposed_plan', payload_json = ${proposedPlan} WHERE plan_id = ${proposedId}`;
  yield* sql`UPDATE orchestration_events SET payload_json = ${proposedItem}
    WHERE event_type = 'turn-item.updated' AND stream_id = ${threadId}`;
  yield* sql`UPDATE orchestration_events SET payload_json = ${proposedPlan}
    WHERE event_type = 'plan.updated' AND json_extract(payload_json, '$.id') = ${proposedId}`;
  return itemId;
});

const replayedEventTypes = Effect.gen(function* () {
  const store = yield* OrchestrationEventStore.OrchestrationEventStore;
  const events = yield* store
    .readApplicationEvents({ afterSequence: 0, throughSequence: Number.MAX_SAFE_INTEGER })
    .pipe(Stream.runCollect);
  return Array.from(events, (stored) =>
    "event" in stored && "type" in stored.event ? stored.event.type : "project",
  );
}).pipe(Effect.provide(OrchestrationEventStore.layer));

it.layer(makePersistenceLayers().layerAll)("retirePlanMode", (it) => {
  it.effect("keeps proposed plans as assistant messages and drops what only plan mode read", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      for (const table of ["orchestration_v2_projection_threads", "scheduled_tasks"]) {
        yield* sql.unsafe(`ALTER TABLE ${table} DROP COLUMN interaction_mode`);
        yield* sql.unsafe(`ALTER TABLE ${table} ADD COLUMN interaction_mode TEXT`);
      }
      const threadId = ThreadId.make("thread:plan-mode");
      const itemId = yield* storeProposedPlan(threadId);

      yield* ensureUnrecordedSchema();

      const projection = yield* projections.getThreadProjection(threadId);
      const [message] = projection.messages;
      assert.deepInclude(message, {
        id: MessageId.make(itemId),
        role: "assistant",
        text: markdown,
        streaming: false,
        createdBy: "agent",
        creationSource: "provider",
      });
      assert.deepInclude(projection.turnItems[0], {
        id: itemId,
        type: "assistant_message",
        messageId: message!.id,
        text: markdown,
        streaming: false,
      });
      assert.deepEqual(
        projection.plans.map((plan) => plan.id),
        [PlanId.make(`${threadId}:tasks`)],
      );
      const found = yield* sql<{ readonly message_id: string }>`
        SELECT messages.message_id
        FROM orchestration_v2_message_search AS search
        INNER JOIN orchestration_v2_projection_messages AS messages ON messages.rowid = search.rowid
        WHERE orchestration_v2_message_search MATCH '"quarterly ledger"'
      `;
      assert.deepEqual(found, [{ message_id: message!.id }]);
      assert.deepEqual(yield* replayedEventTypes, [
        "thread.created",
        "turn-item.updated",
        "plan.updated",
        "thread.interaction-mode-updated",
        "thread.interaction-mode-updated",
      ]);
      const [boundary] = yield* sql<{ readonly pruned: number; readonly head: number }>`
        SELECT
          (SELECT last_sequence FROM orchestration_v2_projection_metadata
            WHERE projection_name = 'event-log-pruned-through') AS pruned,
          (SELECT MAX(sequence) FROM orchestration_events WHERE stream_id = ${threadId}) AS head
      `;
      assert.equal(boundary!.pruned, boundary!.head);
      const columns = yield* sql`
        SELECT dflt_value FROM pragma_table_info('orchestration_v2_projection_threads')
        WHERE name = 'interaction_mode'
        UNION ALL
        SELECT dflt_value FROM pragma_table_info('scheduled_tasks') WHERE name = 'interaction_mode'
      `;
      assert.deepEqual(columns, [{ dflt_value: "'default'" }, { dflt_value: "'default'" }]);
      assert.isFalse(yield* planModeRetirementPending);

      const afterDowngrade = ThreadId.make("thread:after-downgrade");
      yield* storeProposedPlan(afterDowngrade);
      yield* ensureUnrecordedSchema();
      const reopened = yield* projections.getThreadProjection(afterDowngrade);
      assert.deepEqual(
        reopened.turnItems.map((item) => item.type),
        ["assistant_message"],
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM orchestration_v2_projection_plans WHERE kind = 'proposed_plan'`,
        0,
      );
    }),
  );
});
