import type {
  TaskFolderError,
  WorkspaceApproveLayoutCommandsInput,
  WorkspaceLayoutCommandsResult,
} from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as TaskFolders from "./TaskFolders.ts";
import { commandHash, failed } from "./LayoutCommandApprovals.ts";

export class LayoutCommandApprovalWrites extends Context.Service<
  LayoutCommandApprovalWrites,
  {
    readonly set: (
      input: WorkspaceApproveLayoutCommandsInput,
    ) => Effect.Effect<WorkspaceLayoutCommandsResult, TaskFolderError>;
  }
>()("supaterm/workspace/LayoutCommandApprovalWrites") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const folders = yield* TaskFolders.TaskFolders;

  const set: LayoutCommandApprovalWrites["Service"]["set"] = Effect.fn(
    "LayoutCommandApprovalWrites.set",
  )(
    function* ({ projectId, approvals }) {
      for (const { kind, command } of approvals) {
        if (command === null) {
          yield* sql`
            DELETE FROM layout_command_approvals WHERE project_id = ${projectId} AND kind = ${kind}
          `;
        } else {
          const hash = yield* commandHash(digest, command);
          const approvedAt = DateTime.formatIso(yield* DateTime.now);
          yield* sql`
            INSERT INTO layout_command_approvals (project_id, kind, command_hash, approved_at)
            VALUES (${projectId}, ${kind}, ${hash}, ${approvedAt})
            ON CONFLICT (project_id, kind) DO UPDATE SET
              command_hash = excluded.command_hash,
              approved_at = excluded.approved_at
          `;
        }
      }
    },
    (write, { projectId }) =>
      sql.withTransaction(write).pipe(
        Effect.mapError((cause) => (cause._tag === "TaskFolderError" ? cause : failed(cause))),
        Effect.andThen(folders.layoutCommands(projectId)),
      ),
  );
  return LayoutCommandApprovalWrites.of({ set });
});

export const layer = Layer.effect(LayoutCommandApprovalWrites, make);
