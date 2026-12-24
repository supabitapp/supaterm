import { ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  type ProjectScriptTrigger,
  type WorktreeLayoutCommandKind,
  TaskFolderError,
} from "@supaterm/contracts/workspaceFolders";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

interface ApprovalInput {
  readonly projectId: ProjectId;
  readonly kind: WorktreeLayoutCommandKind | ProjectScriptTrigger;
  readonly command: string;
}

export class LayoutCommandApprovals extends Context.Service<
  LayoutCommandApprovals,
  {
    readonly isApproved: (input: ApprovalInput) => Effect.Effect<boolean, TaskFolderError>;
    /** As `isApproved`, telling a command whose text changed from one nobody approved yet. */
    readonly describe: (
      input: ApprovalInput,
    ) => Effect.Effect<{ readonly approved: boolean; readonly changed: boolean }, TaskFolderError>;
  }
>()("supaterm/workspace/LayoutCommandApprovals") {}

export const failed = (cause: unknown) =>
  new TaskFolderError({
    operation: "approve",
    detail: "Could not read the approvals of this project's own commands.",
    cause,
  });

export const commandHash = (digest: Digest.Digest["Service"], command: string) =>
  digest
    .digest(Digest.sha256, new TextEncoder().encode(command))
    .pipe(Effect.map(Hex.encode), Effect.mapError(failed));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;

  const findHash = SqlSchema.findOneOption({
    Request: Schema.Struct({ projectId: ProjectId, kind: Schema.String }),
    Result: Schema.Struct({ commandHash: Schema.String }),
    execute: ({ projectId, kind }) => sql`
      SELECT command_hash AS "commandHash" FROM layout_command_approvals
      WHERE project_id = ${projectId} AND kind = ${kind}
    `,
  });

  const describe: LayoutCommandApprovals["Service"]["describe"] = Effect.fn(
    "LayoutCommandApprovals.describe",
  )(function* (input) {
    const stored = yield* findHash(input).pipe(Effect.mapError(failed));
    if (stored._tag === "None") return { approved: false, changed: false };
    const approved = stored.value.commandHash === (yield* commandHash(digest, input.command));
    return { approved, changed: !approved };
  });

  return LayoutCommandApprovals.of({
    describe,
    isApproved: Effect.fn("LayoutCommandApprovals.isApproved")(function* (input) {
      return (yield* describe(input)).approved;
    }),
  });
});

export const layer = Layer.effect(LayoutCommandApprovals, make);
