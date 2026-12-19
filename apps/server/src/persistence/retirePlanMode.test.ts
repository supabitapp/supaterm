import { assert, it } from "@effect/vitest";
import { EventId, MessageId, NodeId, PlanId, ThreadId, TurnItemId } from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  makePersistenceLayers,
  makeThread,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { ensureUnrecordedSchema } from "./Migrations.ts";
import { planModeRetirementPending } from "./retirePlanMode.ts";

const now = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
const threadId = ThreadId.make("thread:plan-mode");
const nodeId = NodeId.make("node:plan-mode");
const markdown = "# Ship it\n\nRename the quarterly ledger, then run the suite.";

const plan = (id: string) =>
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

it.layer(makePersistenceLayers().layerAll)("retirePlanMode", (it) => {
  it.effect("keeps proposed plans as assistant messages and drops what only plan mode read", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      for (const table of ["orchestration_v2_projection_threads", "scheduled_tasks"]) {
        yield* sql.unsafe(`ALTER TABLE ${table} DROP COLUMN interaction_mode`);
        yield* sql.unsafe(`ALTER TABLE ${table} ADD COLUMN interaction_mode TEXT`);
      }
      yield* sink.write({
        events: [
          threadCreatedEvent("event:created", makeThread(threadId, now)),
          turnItemUpdatedEvent("event:plan-item", {
            id: TurnItemId.make("item:plan"),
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
          plan("plan:tasks"),
          plan("plan:proposed"),
        ],
      });
      // The previous build stored these shapes; this one can no longer write them.
      const proposedItem = sql`json_set(
        json_remove(payload_json, '$.messageId', '$.text'),
        '$.type', 'proposed_plan', '$.planId', 'plan:proposed', '$.markdown', ${markdown}
      )`;
      const proposedPlan = sql`json_set(
        json_remove(payload_json, '$.steps'), '$.kind', 'proposed_plan', '$.markdown', ${markdown}
      )`;
      yield* sql`UPDATE orchestration_v2_projection_turn_items
        SET type = 'proposed_plan', payload_json = ${proposedItem}`;
      yield* sql`UPDATE orchestration_v2_projection_plans
        SET kind = 'proposed_plan', payload_json = ${proposedPlan}
        WHERE plan_id = 'plan:proposed'`;
      yield* sql`UPDATE orchestration_events SET payload_json = ${proposedItem}
        WHERE event_type = 'turn-item.updated'`;
      yield* sql`UPDATE orchestration_events SET payload_json = ${proposedPlan}
        WHERE event_type = 'plan.updated' AND json_extract(payload_json, '$.id') = 'plan:proposed'`;

      yield* ensureUnrecordedSchema();

      const projection = yield* projections.getThreadProjection(threadId);
      const [message] = projection.messages;
      assert.deepInclude(message, {
        role: "assistant",
        text: markdown,
        streaming: false,
        createdBy: "agent",
        creationSource: "provider",
      });
      assert.deepInclude(projection.turnItems[0], {
        id: TurnItemId.make("item:plan"),
        type: "assistant_message",
        messageId: message!.id,
        text: markdown,
        streaming: false,
      });
      assert.deepEqual(
        projection.plans.map((plan) => plan.id),
        [PlanId.make("plan:tasks")],
      );
      const found = yield* sql<{ readonly message_id: string }>`
        SELECT messages.message_id
        FROM orchestration_v2_message_search AS search
        INNER JOIN orchestration_v2_projection_messages AS messages ON messages.rowid = search.rowid
        WHERE orchestration_v2_message_search MATCH '"quarterly ledger"'
      `;
      assert.deepEqual(found, [{ message_id: message!.id }]);
      const events = yield* sql<{ readonly event_type: string; readonly plan_id: string | null }>`
        SELECT event_type, json_extract(payload_json, '$.id') AS plan_id
        FROM orchestration_events ORDER BY sequence
      `;
      assert.deepEqual(events, [
        { event_type: "thread.created", plan_id: threadId },
        { event_type: "plan.updated", plan_id: "plan:tasks" },
      ]);
      const columns = yield* sql`
        SELECT dflt_value FROM pragma_table_info('orchestration_v2_projection_threads')
        WHERE name = 'interaction_mode'
        UNION ALL
        SELECT dflt_value FROM pragma_table_info('scheduled_tasks') WHERE name = 'interaction_mode'
      `;
      assert.deepEqual(columns, [{ dflt_value: "'default'" }, { dflt_value: "'default'" }]);
      assert.isFalse(yield* planModeRetirementPending);
    }),
  );
});
