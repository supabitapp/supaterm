import * as NodeOS from "node:os";
import { isSameOrInsideProjectPath, workspaceRelativeFilePath } from "@supaterm/shared/path";
import type { EnvironmentId, ThreadId, TurnItemId } from "@supaterm/contracts/baseSchemas";
import type { ThreadArtifact } from "@supaterm/contracts/orchestrationV2";
import { filePreviewKind } from "@supaterm/shared/filePreview";
import { extractMarkdownLinkHrefs, resolveMarkdownFileLink } from "@supaterm/shared/markdownLinks";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import {
  htmlRenderFromToolItem,
  sentMessageFromToolItem,
  mayLinkArtifact,
} from "@supaterm/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as VcsProcess from "../vcs/VcsProcess.ts";

interface ProjectFile {
  readonly root: string;
  readonly relativePath: string;
  /** The project's own checkout, when `root` is a worktree that can be removed. */
  readonly mainRoot: string | null;
}
type ListedFile = Extract<ThreadArtifact, { kind: "file" }> & {
  /** Null outside the project. The wire schema drops it. */
  readonly project: ProjectFile | null;
};
export type ListedThreadArtifact = Exclude<ThreadArtifact, { kind: "file" }> | ListedFile;

type Candidate = {
  threadId: ThreadId;
  itemId: TurnItemId;
  updatedAt: string;
  cwd: string | null;
  workspaceRoot: string | null;
  text: string | null;
  toolName: string | null;
  output: string | null;
};

const homeDirectory = NodeOS.homedir();
const decodeOutput = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const dataExport = /\.(?:csv|tsv|jsonl?|ndjson|parquet|txt|rtf|tar|gz|tgz|7z|rar)$/i;

function projectFile(
  path: string,
  cwd: string | null,
  workspaceRoot: string | null,
): ProjectFile | null {
  for (const root of [cwd, workspaceRoot]) {
    const relativePath = workspaceRelativeFilePath(path, root);
    if (root === null || relativePath === null) continue;
    return { root, relativePath, mainRoot: root === workspaceRoot ? null : workspaceRoot };
  }
  return null;
}

function collect(
  row: Candidate,
  attachmentsDir: string,
  add: (artifact: ListedThreadArtifact) => void,
) {
  const { threadId, itemId, updatedAt, toolName } = row;
  let text = row.text;
  if (toolName !== null) {
    const tool = {
      toolName,
      output: row.output === null ? undefined : Option.getOrUndefined(decodeOutput(row.output)),
    };
    const render = htmlRenderFromToolItem(tool);
    if (render) {
      add({
        kind: "render",
        threadId,
        itemId,
        updatedAt,
        attachmentId: render.attachmentId,
        title: render.title,
      });
      return;
    }
    text = sentMessageFromToolItem(tool) ?? null;
  }
  if (!text || !mayLinkArtifact(text)) return;
  for (const href of extractMarkdownLinkHrefs(text)) {
    const position = resolveMarkdownFileLink(
      href,
      row.cwd ?? undefined,
      undefined,
      homeDirectory,
    )?.position;
    if (!position || position.line !== undefined) continue;
    const path = position.path;
    if (isSameOrInsideProjectPath(attachmentsDir, path)) continue;
    const kind = filePreviewKind({ name: path });
    if (
      kind === "unsupported" ||
      kind === "font" ||
      kind === "sqlite" ||
      (kind === "text" && !dataExport.test(path))
    )
      continue;
    add({
      kind: "file",
      threadId,
      itemId,
      updatedAt,
      path,
      project: projectFile(path, row.cwd, row.workspaceRoot),
    });
  }
}

/** Drops linked files that the project's Git tracks: the diff already shows their edits. */
export const omitTrackedFiles = Effect.fn("ThreadArtifacts.omitTrackedFiles")(function* (
  artifacts: ReadonlyArray<ListedThreadArtifact>,
) {
  const vcs = yield* VcsProcess.VcsProcess;
  const listTracked = (root: string, pathspecs: ReadonlyArray<string>) =>
    vcs
      .run({
        operation: "ThreadArtifacts.omitTrackedFiles",
        command: "git",
        args: [
          "-C",
          root,
          ...VcsProcess.WORKSPACE_GIT_HARDENED_CONFIG_ARGS,
          "ls-files",
          "-z",
          "--",
          ...pathspecs,
        ],
        cwd: root,
        // Spawning inside a folder on a hung mount would block the server, past any timeout.
        spawnCwd: process.cwd(),
        allowNonZeroExit: true,
        timeoutMs: 10_000,
      })
      .pipe(
        Effect.map((result) => (result.exitCode === 0 ? new Set(result.stdout.split("\0")) : null)),
        Effect.orElseSucceed(() => null),
      );
  const files = artifacts.flatMap((item) =>
    item.kind === "file" && item.project ? [{ item, ...item.project }] : [],
  );
  const tracked = new Set<ListedThreadArtifact>();
  yield* Effect.forEach(
    Map.groupBy(files, (file) => file.root),
    Effect.fnUntraced(function* ([root, group]) {
      const pathspecs = group.map((file) => `:(literal)${file.relativePath}`);
      const mainRoot = group[0]!.mainRoot;
      // Git can't answer for a removed worktree, so ask the project's checkout.
      const paths =
        (yield* listTracked(root, pathspecs)) ??
        (mainRoot === null ? null : yield* listTracked(mainRoot, pathspecs));
      for (const file of group) if (paths?.has(file.relativePath)) tracked.add(file.item);
    }),
    { concurrency: 4, discard: true },
  );
  return artifacts.filter((item) => !tracked.has(item));
});

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.Number)));

export function makeThreadArtifacts(sql: SqlClient.SqlClient) {
  const read = Effect.fn("ProjectionStore.listThreadArtifacts")(function* (
    threadId: ThreadId,
    attachmentsDir: string,
  ) {
    const chunks: ListedThreadArtifact[][] = [];
    let bytes = 1;
    const files = new Map<string, ListedFile>();
    const append = (item: ListedThreadArtifact) => {
      const size = Buffer.byteLength(JSON.stringify({ ...item, project: undefined })) + 1;
      if (size + 1 > 64 * 1024) return;
      if (!chunks.length || bytes + size > 64 * 1024) {
        chunks.push([]);
        bytes = 1;
      }
      chunks[chunks.length - 1]!.push(item);
      bytes += size;
    };
    const add = (item: ListedThreadArtifact) => {
      if (item.kind !== "file") return append(item);
      const prior = files.get(item.path);
      if (
        !prior ||
        item.updatedAt > prior.updatedAt ||
        (item.updatedAt === prior.updatedAt && item.itemId > prior.itemId)
      )
        files.set(item.path, item);
    };
    const keys = yield* sql<{
      id: number | null;
      bytes: number;
      remoteId: ThreadId | null;
      environmentId: EnvironmentId | null;
      label: string | null;
    }>`
      WITH RECURSIVE family(id, fork) AS (
        SELECT thread_id, NULL FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId} AND deleted_at IS NULL
        UNION
        SELECT child.thread_id, NULL FROM family f
        JOIN orchestration_v2_projection_subagents s ON s.thread_id = f.id
        JOIN orchestration_v2_projection_threads child ON child.thread_id = s.child_thread_id
        LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = s.run_id
        WHERE f.fork IS NULL AND child.deleted_at IS NULL AND r.status IS NOT 'rolled_back'
        UNION
        SELECT json_extract(t.payload_json,'$.forkedFrom.threadId'), t.thread_id FROM family f
        JOIN orchestration_v2_projection_threads t ON t.thread_id = f.id
        WHERE json_extract(t.payload_json,'$.forkedFrom.type') = 'run'
          AND json_extract(t.payload_json,'$.lineage.sideChat') IS NOT 1
      ), inherited(fork, run_id) AS MATERIALIZED (
        SELECT f.fork, ids.value FROM family f
        JOIN orchestration_v2_projection_threads t ON t.thread_id = f.fork
        CROSS JOIN json_each(t.fork_run_ids_json) ids
        WHERE f.fork IS NOT NULL
      )
      SELECT DISTINCT i.rowid AS id, octet_length(i.payload_json) AS bytes,
        NULL AS remoteId, NULL AS environmentId, NULL AS label
      FROM family f CROSS JOIN orchestration_v2_projection_turn_items i INDEXED BY thread_artifacts_idx ON i.thread_id = f.id
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = i.run_id
      LEFT JOIN orchestration_v2_projection_threads fork ON fork.thread_id = f.fork
      WHERE i.status = 'completed' AND (
        (i.type = 'dynamic_tool' AND i.inline_work_output = 1) OR
        CASE WHEN i.type = 'assistant_message' THEN instr(i.payload_json, '](') ELSE 0 END > 0
      ) AND CASE WHEN f.fork IS NULL THEN r.status IS NOT 'rolled_back'
        WHEN i.run_id IS NULL THEN (SELECT json_extract(payload_json,'$.historyOrigin') FROM orchestration_v2_projection_threads WHERE thread_id=f.id) = 'v1_import'
        WHEN fork.fork_run_ids_json IS NOT NULL THEN EXISTS (
          SELECT 1 FROM inherited WHERE inherited.fork = f.fork AND inherited.run_id = i.run_id
        )
        ELSE r.ordinal <= (SELECT ordinal FROM orchestration_v2_projection_runs
          WHERE run_id = json_extract(fork.payload_json,'$.forkedFrom.runId'))
          AND NOT COALESCE(r.status = 'rolled_back' AND julianday(r.completed_at) < julianday(fork.created_at), 0)
        END
      UNION ALL
      SELECT NULL, 0, json_extract(s.payload_json,'$.remoteChild.threadId'),
        json_extract(s.payload_json,'$.remoteChild.environmentId'), json_extract(s.payload_json,'$.remoteChild.label')
      FROM family f CROSS JOIN orchestration_v2_projection_subagents s ON s.thread_id = f.id
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = s.run_id
      WHERE f.fork IS NULL AND s.child_thread_id IS NULL AND r.status IS NOT 'rolled_back'
        AND json_type(s.payload_json,'$.remoteChild') = 'object'
    `;
    for (let start = 0; start < keys.length;) {
      const ids: number[] = [];
      let size = 0;
      while (start < keys.length && ids.length < 512 && size < 4 * 1024 * 1024) {
        const key = keys[start++]!;
        if (key.id !== null) {
          ids.push(key.id);
          size += key.bytes;
        } else if (key.remoteId && key.environmentId) {
          add({
            kind: "remote",
            threadId: key.remoteId,
            environmentId: key.environmentId,
            label: key.label ?? key.environmentId,
          });
        }
      }
      if (!ids.length) continue;
      const rows = yield* sql<Candidate>`
        SELECT i.thread_id AS threadId, i.turn_item_id AS itemId, i.updated_at AS updatedAt,
          COALESCE(json_extract(t.payload_json, '$.worktreePath'), p.workspace_root) AS cwd,
          p.workspace_root AS workspaceRoot,
          json_extract(i.payload_json,'$.text') AS text, json_extract(i.payload_json,'$.toolName') AS toolName,
          CASE WHEN i.type = 'dynamic_tool' THEN i.payload_json -> '$.output' END AS output
        FROM orchestration_v2_projection_turn_items i
        JOIN orchestration_v2_projection_threads t ON t.thread_id = i.thread_id
        LEFT JOIN projection_projects p ON p.project_id = t.project_id
        WHERE i.rowid IN (SELECT value FROM json_each(${encodeIds(ids)}))
      `;
      for (const row of rows) collect(row, attachmentsDir, add);
    }
    for (const file of files.values()) append(file);
    return chunks;
  });
  return (threadId: ThreadId, attachmentsDir: string) =>
    Stream.unwrap(
      sql.withTransaction(read(threadId, attachmentsDir)).pipe(
        NodeSqliteClient.readOnly,
        Effect.map((chunks) => Stream.fromIterable(chunks, { chunkSize: 1 })),
      ),
    );
}
