import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  PlanId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Layer from "effect/Layer";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import {
  makeThread,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import { makePersistenceLayers } from "../../testkit/PersistenceLayers.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { runMigrations } from "./Migrations.ts";
import * as OrchestrationEventStore from "./OrchestrationEventStore.ts";
import { retireProposedPlans } from "./retirePlanMode.ts";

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

const previousDatabase = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* runMigrations({ toMigrationInclusive: 160 });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE orchestration_v2_projection_threads DROP COLUMN interaction_mode`;
    yield* sql`ALTER TABLE orchestration_v2_projection_threads ADD COLUMN interaction_mode TEXT NOT NULL DEFAULT 'default'`;
  }),
).pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })));

const previousBuild = makePersistenceLayers(previousDatabase).layerAll;

it.layer(previousBuild)("retirePlanMode", (it) => {
  it.effect("keeps proposed plans as assistant messages and drops what only plan mode read", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("thread:plan-mode");
      const itemId = yield* storeProposedPlan(threadId);

      yield* runMigrations();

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
      assert.isEmpty(columns);
      assert.deepEqual(yield* runMigrations(), []);

      const revised = "Publish the annual report";
      yield* sql`INSERT INTO orchestration_v2_projection_plans
        (plan_id, thread_id, node_id, kind, status, payload_json)
        VALUES (${`${threadId}:proposed`}, ${threadId}, ${nodeId}, 'proposed_plan', 'active', '{}')`;
      yield* sql`UPDATE orchestration_v2_projection_turn_items
        SET type = 'proposed_plan', payload_json = json_set(
          json_remove(payload_json, '$.messageId', '$.text'),
          '$.type', 'proposed_plan', '$.markdown', ${revised}
        ) WHERE turn_item_id = ${itemId}`;
      yield* sql.withTransaction(retireProposedPlans);
      const reopened = yield* projections.getThreadProjection(threadId);
      assert.deepEqual(
        reopened.messages.map(({ id, text }) => ({ id, text })),
        [{ id: message!.id, text: revised }],
      );
      assert.isEmpty(
        yield* sql`SELECT 1 FROM orchestration_v2_message_search
        WHERE orchestration_v2_message_search MATCH '"quarterly ledger"'`,
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM orchestration_v2_message_search
        WHERE orchestration_v2_message_search MATCH '"annual report"'`,
        1,
      );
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

it.effect("rolls back earlier conversions when an unrelated message owns the plan ID", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const first = yield* storeProposedPlan(ThreadId.make("thread:first"));
    const second = yield* storeProposedPlan(ThreadId.make("thread:second"));
    yield* sql`INSERT INTO orchestration_v2_projection_messages
      (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
      VALUES (${second}, 'thread:first', 'user', 0, '2026-12-01', '2026-12-01', '{"text":"original"}')`;

    const failure = yield* Effect.flip(runMigrations());

    assert.equal(failure._tag, "MigrationError");
    assert.deepEqual(
      yield* sql`SELECT message_id, json_extract(payload_json, '$.text') AS text
        FROM orchestration_v2_projection_messages`,
      [{ message_id: second, text: "original" }],
    );
    assert.deepEqual(
      yield* sql`SELECT turn_item_id FROM orchestration_v2_projection_turn_items
        WHERE type = 'proposed_plan' ORDER BY rowid`,
      [{ turn_item_id: first }, { turn_item_id: second }],
    );
    assert.deepEqual(yield* sql`SELECT MAX(migration_id) AS id FROM effect_sql_migrations`, [
      { id: 160 },
    ]);
    yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id = ${second}`;
    yield* runMigrations();
    assert.isEmpty(
      yield* sql`SELECT 1 FROM orchestration_v2_projection_plans WHERE kind = 'proposed_plan'`,
    );
    assert.deepEqual(yield* runMigrations(), []);
  }).pipe(Effect.provide(previousBuild)),
);
