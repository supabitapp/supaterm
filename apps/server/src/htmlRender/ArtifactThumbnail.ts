import type { ThreadId, TurnItemId } from "@supaterm/contracts/baseSchemas";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import { htmlRenderFromToolItem } from "@supaterm/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { artifactThumbnailPath } from "../attachmentPaths.ts";
import { resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { HtmlRender } from "./HtmlRender.ts";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export const makeArtifactThumbnailReader = Effect.gen(function* () {
  const backfill = yield* Semaphore.make(1);
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const renderer = yield* HtmlRender;

  const read = (path: string) =>
    fs.readFile(path).pipe(
      Effect.map((bytes) => Buffer.from(bytes).toString("base64")),
      Effect.orElseSucceed(() => null),
    );

  const capture = Effect.fn("ArtifactThumbnail.capture")(function* (path: string, target: string) {
    const cached = yield* read(target);
    if (cached) return cached;
    const image = yield* renderer.captureThumbnail(path);
    if (image) {
      const bytes = Buffer.from(image, "base64");
      yield* Effect.gen(function* () {
        const tmp = yield* fs.makeTempFileScoped({ directory: config.attachmentsDir });
        yield* fs.writeFile(tmp, bytes);
        yield* fs.rename(tmp, target);
        if (!(yield* fs.exists(path))) yield* fs.remove(target, { force: true });
      }).pipe(Effect.scoped, Effect.ignore);
    }
    return image;
  });

  return Effect.fn("ArtifactThumbnail.read")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly itemId: TurnItemId;
      readonly attachmentId: string;
    }) {
      const [item] = yield* sql<{ toolName: string; output: string }>`
      SELECT json_extract(payload_json,'$.toolName') AS toolName, payload_json -> '$.output' AS output
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ${input.threadId} AND turn_item_id = ${input.itemId}
        AND type = 'dynamic_tool' AND status = 'completed' AND inline_work_output = 1
    `.pipe(NodeSqliteClient.readOnly);
      if (
        !item ||
        htmlRenderFromToolItem({
          toolName: item.toolName,
          output: Option.getOrUndefined(decode(item.output)),
        })?.attachmentId !== input.attachmentId
      )
        return null;
      const path = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId: input.attachmentId,
      });
      if (!path?.endsWith(".html")) return null;
      const target = artifactThumbnailPath(path);
      return (yield* read(target)) ?? (yield* backfill.withPermits(1)(capture(path, target)));
    },
    Effect.orElseSucceed(() => null),
  );
});
