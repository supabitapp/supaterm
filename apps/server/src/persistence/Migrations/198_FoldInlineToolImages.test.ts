import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("198_FoldInlineToolImages", (it) => {
  it.effect("folds image output again and keeps other inline output", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 196 });
      const image = { content: [{ type: "image", mimeType: "image/png", data: "AAAA" }] };
      const rows: ReadonlyArray<readonly [string, object, number, number]> = [
        ["old-image", { toolName: "preview", output: image }, 0, 0],
        ["new-image", { toolName: "preview", output: image }, 1, 0],
        ["viewed", { toolName: "view_image", viewedImagePath: "/a.png", output: image }, 1, 1],
        ["html", { toolName: "x", output: { ...image, htmlRender: {} } }, 1, 1],
        ["mcp-app", { toolName: "x", output: { ...image, supatermMcpApp: {} } }, 1, 1],
        ["delegate", { toolName: "mcp__supaterm__delegate_task", output: image }, 1, 1],
        ["send", { toolName: "mcp__supaterm__send_to_user", output: image }, 1, 1],
        ["sent", { toolName: "execute", output: '{"sentMessage":"Hi"}' }, 1, 1],
        ["plain", { toolName: "mcp__docs__search", output: "ok" }, 0, 0],
      ];
      for (const [id, payload, inline] of rows) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_turn_items (
            turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json,
            inline_work_output
          ) VALUES (
            ${id}, 'thread-1', 0, 'dynamic_tool', 'completed', '2026-12-31T00:00:00.000Z',
            ${JSON.stringify({ type: "dynamic_tool", ...payload })}, ${inline}
          )
        `;
      }

      yield* runMigrations({ toMigrationInclusive: 198 });
      const flagged = yield* sql<{ readonly turn_item_id: string; readonly inline: number }>`
        SELECT turn_item_id, inline_work_output AS inline
        FROM orchestration_v2_projection_turn_items
      `;
      assert.deepStrictEqual(
        new Map(flagged.map((row) => [row.turn_item_id, row.inline])),
        new Map(rows.map(([id, , , inline]) => [id, inline])),
      );
    }),
  );
});
