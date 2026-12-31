#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date -- Host-side capture script drives git, a server subprocess, and a browser directly.
/**
 * `vp run screenshots:marketing [--skip-build] [--keep] [--out <file.webp>]` regenerates
 * apps/marketing/src/assets/app-desktop.webp; all state lives in a temp dir, never ~/.supaterm.
 * Projection rows skip the event log, so payloads are schema-decoded first and a schema change
 * fails here, not at boot.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

import {
  OrchestrationV2AppThreadJson,
  OrchestrationV2ConversationMessageJson,
  OrchestrationV2ExecutionNodeJson,
  OrchestrationV2RunJson,
  OrchestrationV2RuntimeRequestJson,
  OrchestrationV2TurnItemJson,
} from "@supaterm/contracts/orchestrationV2";
import {
  PullRequestActivity,
  PullRequestChecks,
  PullRequestDetail,
} from "@supaterm/contracts/pullRequest";
import * as Schema from "effect/Schema";
import { chromium, type Page } from "playwright-core";
import sharp from "sharp";

import {
  DONE_COUNT,
  HERO_PULL_REQUEST,
  HERO_THREAD,
  SCENE_MODEL,
  SCENE_PROJECTS,
  SIDEBAR_THREADS,
  type SceneSidebarThread,
} from "./marketing-hero.scene.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
const SERVER_BIN = NodePath.join(REPO_ROOT, "apps/server/src/bin.ts");
const DEFAULT_OUTPUT = NodePath.join(REPO_ROOT, "apps/marketing/src/assets/app-desktop.webp");
const VIEWPORT = { width: 1440, height: 900 };
const MAX_HERO_BYTES = 512 * 1024;

const HERO_IMAGES = HERO_THREAD.turns.flatMap((turn) => turn.images ?? []);
const NOW = Date.now();
const isoMinutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

// Fake repos must not pick up the maintainer's git identity, signing, or hooks.
const GIT_ENV = {
  ...NodeProcess.env,
  GIT_CONFIG_GLOBAL: NodeOS.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Demo",
  GIT_AUTHOR_EMAIL: "demo@example.com",
  GIT_COMMITTER_NAME: "Demo",
  GIT_COMMITTER_EMAIL: "demo@example.com",
};

function git(cwd: string, ...args: ReadonlyArray<string>): string {
  return NodeChildProcess.execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" }).trim();
}

function run(command: string, args: ReadonlyArray<string>, env = NodeProcess.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(command, args, { cwd: REPO_ROOT, env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited ${code}`)),
    );
  });
}

// ── Workspace ────────────────────────────────────────────────────────────────

interface Workspace {
  readonly projectRoots: ReadonlyMap<string, string>;
  readonly heroWorktree: string;
}

async function createWorkspace(root: string): Promise<Workspace> {
  const projectRoots = new Map<string, string>();
  for (const project of SCENE_PROJECTS) {
    const projectRoot = NodePath.join(root, "repos", project.title);
    await NodeFSP.mkdir(projectRoot, { recursive: true });
    git(projectRoot, "init", "-q", "-b", "main");
    await NodeFSP.copyFile(
      NodePath.join(REPO_ROOT, project.icon),
      NodePath.join(projectRoot, `favicon${NodePath.extname(project.icon)}`),
    );
    if (project.title === HERO_THREAD.project) {
      for (const image of HERO_IMAGES) {
        await NodeFSP.copyFile(
          NodePath.join(REPO_ROOT, image),
          NodePath.join(projectRoot, NodePath.basename(image)),
        );
      }
    }
    git(projectRoot, "add", "-A");
    git(projectRoot, "commit", "-q", "-m", "Initial commit");
    if (project.repository) {
      // The app matches a pull request to a project by its remote. Git itself must never fetch it.
      git(projectRoot, "remote", "add", "origin", `https://github.com/${project.repository}.git`);
      git(projectRoot, "config", "protocol.allow", "never");
    }
    projectRoots.set(project.title, projectRoot);
  }

  const heroWorktree = NodePath.join(root, "worktrees", HERO_THREAD.branch);
  const heroRoot = projectRoots.get(HERO_THREAD.project)!;
  git(heroRoot, "worktree", "add", "-q", heroWorktree, "-b", HERO_THREAD.branch);
  return { projectRoots, heroWorktree };
}

// ── Projection rows ──────────────────────────────────────────────────────────

type Row = Record<string, NodeSqlite.SQLInputValue>;

function runIdsFor(threadId: string, ordinal: number) {
  const runId = `run:thread:${threadId}:ordinal:${ordinal}`;
  return { runId, nodeId: `node:run:${encodeURIComponent(runId)}:root` };
}

function encodePayload(schema: Schema.Codec<unknown, unknown>, payload: object): string {
  try {
    Schema.decodeSync(schema)(payload);
  } catch (error) {
    const id = "id" in payload ? String(payload.id) : "payload";
    throw new Error(`${id} no longer matches its contract schema:\n${String(error)}`, {
      cause: error,
    });
  }
  return JSON.stringify(payload);
}

function seed(db: NodeSqlite.DatabaseSync, workspace: Workspace): void {
  const insert = (table: string, row: Row) => {
    const columns = Object.keys(row);
    db.prepare(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    ).run(...Object.values(row));
  };

  const projectIds = new Map<string, string>();
  for (const project of SCENE_PROJECTS) {
    const projectId = NodeCrypto.randomUUID();
    const createdAt = isoMinutesAgo(60 * 24 * 30);
    insert("projection_projects", {
      project_id: projectId,
      title: project.title,
      workspace_root: workspace.projectRoots.get(project.title)!,
      scripts_json: "[]",
      created_at: createdAt,
      updated_at: createdAt,
    });
    projectIds.set(project.title, projectId);
  }

  const insertThread = (input: {
    readonly id: string;
    readonly project: string;
    readonly title: string;
    readonly branch: string;
    readonly worktreePath: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly done?: boolean;
  }) => {
    const payload = {
      createdBy: "user",
      creationSource: "web",
      id: input.id,
      projectId: projectIds.get(input.project)!,
      title: input.title,
      providerInstanceId: SCENE_MODEL.instanceId,
      modelSelection: SCENE_MODEL,
      runtimeMode: "full-access",
      branch: input.branch,
      worktreePath: input.worktreePath,
      pullRequests: [],
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: input.id },
      forkedFrom: null,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
      archivedAt: null,
      doneOverride: input.done ? "done" : null,
      doneAt: input.done ? input.updatedAt : null,
      snoozedUntil: null,
      snoozedAt: null,
      lastVisitedAt: input.updatedAt,
      deletedAt: null,
    };
    insert("orchestration_v2_projection_threads", {
      thread_id: input.id,
      project_id: payload.projectId,
      title: input.title,
      default_provider: SCENE_MODEL.instanceId,
      provider_instance_id: SCENE_MODEL.instanceId,
      runtime_mode: payload.runtimeMode,
      active_provider_thread_id: null,
      created_at: input.createdAt,
      updated_at: input.updatedAt,
      archived_at: null,
      deleted_at: null,
      payload_json: encodePayload(OrchestrationV2AppThreadJson, payload),
    });
  };

  const insertRun = (input: {
    readonly threadId: string;
    readonly ordinal: number;
    readonly runId: string;
    readonly nodeId: string;
    readonly status: "running" | "waiting" | "completed";
    readonly userMessageId: string;
    readonly startedAt: string;
    readonly completedAt: string | null;
  }) => {
    const { runId, nodeId: rootNodeId } = input;
    insert("orchestration_v2_projection_runs", {
      run_id: runId,
      thread_id: input.threadId,
      ordinal: input.ordinal,
      provider: SCENE_MODEL.instanceId,
      provider_instance_id: SCENE_MODEL.instanceId,
      provider_thread_id: null,
      status: input.status,
      requested_at: input.startedAt,
      completed_at: input.completedAt,
      payload_json: encodePayload(OrchestrationV2RunJson, {
        id: runId,
        threadId: input.threadId,
        ordinal: input.ordinal,
        providerInstanceId: SCENE_MODEL.instanceId,
        modelSelection: SCENE_MODEL,
        providerThreadId: null,
        userMessageId: input.userMessageId,
        rootNodeId,
        activeAttemptId: null,
        status: input.status,
        queuePosition: null,
        requestedAt: input.startedAt,
        startedAt: input.startedAt,
        completedAt: input.completedAt,
        checkpointId: null,
        contextHandoffId: null,
      }),
    });
    const nodeStatus = input.status === "completed" ? "completed" : "running";
    insert("orchestration_v2_projection_nodes", {
      node_id: rootNodeId,
      thread_id: input.threadId,
      run_id: runId,
      parent_node_id: null,
      root_node_id: rootNodeId,
      kind: "root_turn",
      status: nodeStatus,
      provider_thread_id: null,
      provider_turn_id: null,
      runtime_request_id: null,
      checkpoint_scope_id: null,
      started_at: input.startedAt,
      completed_at: input.completedAt,
      payload_json: encodePayload(OrchestrationV2ExecutionNodeJson, {
        id: rootNodeId,
        threadId: input.threadId,
        runId,
        parentNodeId: null,
        rootNodeId,
        kind: "root_turn",
        status: nodeStatus,
        countsForRun: true,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId: null,
        startedAt: input.startedAt,
        completedAt: input.completedAt,
      }),
    });
  };

  const insertMessage = (input: {
    readonly id: string;
    readonly threadId: string;
    readonly runId: string;
    readonly nodeId: string;
    readonly role: "user" | "assistant";
    readonly text: string;
    readonly at: string;
  }) => {
    insert("orchestration_v2_projection_messages", {
      message_id: input.id,
      thread_id: input.threadId,
      run_id: input.runId,
      node_id: input.nodeId,
      role: input.role,
      streaming: 0,
      created_at: input.at,
      updated_at: input.at,
      payload_json: encodePayload(OrchestrationV2ConversationMessageJson, {
        createdBy: input.role === "user" ? "user" : "agent",
        creationSource: input.role === "user" ? "web" : "provider",
        id: input.id,
        threadId: input.threadId,
        runId: input.runId,
        nodeId: input.nodeId,
        role: input.role,
        text: input.text,
        attachments: [],
        streaming: false,
        createdAt: input.at,
        updatedAt: input.at,
      }),
    });
  };

  const insertTurnItem = (input: {
    readonly threadId: string;
    readonly runId: string;
    readonly nodeId: string;
    readonly ordinal: number;
    readonly startedAt: string;
    readonly completedAt: string;
    readonly item: { readonly type: string } & Record<string, unknown>;
  }) => {
    const id = `turn-item:${encodeURIComponent(input.runId)}:${input.ordinal}`;
    insert("orchestration_v2_projection_turn_items", {
      turn_item_id: id,
      thread_id: input.threadId,
      run_id: input.runId,
      node_id: input.nodeId,
      provider_thread_id: null,
      provider_turn_id: null,
      parent_item_id: null,
      ordinal: input.ordinal,
      type: input.item.type,
      status: "completed",
      updated_at: input.completedAt,
      payload_json: encodePayload(OrchestrationV2TurnItemJson, {
        id,
        threadId: input.threadId,
        runId: input.runId,
        nodeId: input.nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: input.ordinal,
        status: "completed",
        title: null,
        startedAt: input.startedAt,
        completedAt: input.completedAt,
        updatedAt: input.completedAt,
        ...input.item,
      }),
    });
  };

  const insertUserTurnStart = (input: {
    readonly threadId: string;
    readonly runId: string;
    readonly nodeId: string;
    readonly ordinal: number;
    readonly text: string;
    readonly at: string;
  }) => {
    const { threadId, runId, nodeId, ordinal, text, at } = input;
    const messageId = NodeCrypto.randomUUID();
    insertMessage({ id: messageId, threadId, runId, nodeId, role: "user", text, at });
    insertTurnItem({
      threadId,
      runId,
      nodeId,
      ordinal: ordinal * 1_000_000 + 1,
      startedAt: at,
      completedAt: at,
      item: {
        type: "user_message",
        createdBy: "user",
        creationSource: "web",
        messageId,
        inputIntent: "turn_start",
        text,
        attachments: [],
      },
    });
    return messageId;
  };

  const hero = HERO_THREAD;
  const heroTimes = hero.turns.map((turn) => ({
    startedAt: isoMinutesAgo(turn.startedMinutesAgo),
    completedAt: new Date(
      NOW - turn.startedMinutesAgo * 60_000 + turn.workedSeconds * 1000,
    ).toISOString(),
  }));
  insertThread({
    id: hero.id,
    project: hero.project,
    title: hero.title,
    branch: hero.branch,
    worktreePath: workspace.heroWorktree,
    createdAt: heroTimes[0]!.startedAt,
    updatedAt: heroTimes.at(-1)!.completedAt,
  });
  for (const [index, turn] of hero.turns.entries()) {
    const ordinal = index + 1;
    const { startedAt, completedAt } = heroTimes[index]!;
    const { runId, nodeId } = runIdsFor(hero.id, ordinal);
    const userMessageId = insertUserTurnStart({
      threadId: hero.id,
      runId,
      nodeId,
      ordinal,
      text: turn.prompt,
      at: startedAt,
    });
    insertRun({
      threadId: hero.id,
      ordinal,
      runId,
      nodeId,
      status: "completed",
      userMessageId,
      startedAt,
      completedAt,
    });
    const workAt = new Date(Date.parse(startedAt) + 2_000).toISOString();
    const work = [
      ...turn.commands.map((command) => ({
        type: "command_execution",
        input: command,
        exitCode: 0,
      })),
      ...(turn.images ?? []).map((image) => {
        const path = NodePath.join(workspace.heroWorktree, NodePath.basename(image));
        return {
          type: "dynamic_tool",
          toolName: "Read",
          viewedImagePath: path,
          input: { file_path: path },
        };
      }),
    ];
    for (const [workIndex, item] of work.entries()) {
      insertTurnItem({
        threadId: hero.id,
        runId,
        nodeId,
        ordinal: ordinal * 1_000_000 + 2 + workIndex,
        startedAt: workAt,
        completedAt: workAt,
        item,
      });
    }
    const assistantMessageId = `message:${NodeCrypto.randomUUID()}`;
    insertMessage({
      id: assistantMessageId,
      threadId: hero.id,
      runId,
      nodeId,
      role: "assistant",
      text: turn.reply,
      at: completedAt,
    });
    insertTurnItem({
      threadId: hero.id,
      runId,
      nodeId,
      ordinal: ordinal * 1_000_000 + 100,
      startedAt: completedAt,
      completedAt,
      item: {
        type: "assistant_message",
        messageId: assistantMessageId,
        text: turn.reply,
        streaming: false,
      },
    });
  }

  // Sidebar threads: thread rows, plus a run for the ones shown mid-flight.
  const insertSidebarThread = (thread: SceneSidebarThread, done: boolean) => {
    const id = NodeCrypto.randomUUID();
    const at = isoMinutesAgo(thread.minutesAgo);
    insertThread({
      id,
      project: thread.project,
      title: thread.title,
      branch: "main",
      worktreePath: null,
      createdAt: isoMinutesAgo(thread.minutesAgo + 30),
      updatedAt: at,
      done,
    });
    if (!thread.live) return;
    const { runId, nodeId } = runIdsFor(id, 1);
    const userMessageId = insertUserTurnStart({
      threadId: id,
      runId,
      nodeId,
      ordinal: 1,
      text: thread.title,
      at,
    });
    insertRun({
      threadId: id,
      ordinal: 1,
      runId,
      nodeId,
      status: thread.live === "running" ? "running" : "waiting",
      userMessageId,
      startedAt: at,
      completedAt: null,
    });
    if (thread.live !== "approval") return;
    const requestId = `runtime-request:${NodeCrypto.randomUUID()}`;
    const requestedAt = isoMinutesAgo(Math.max(0, thread.minutesAgo - 20));
    insert("orchestration_v2_projection_runtime_requests", {
      runtime_request_id: requestId,
      thread_id: id,
      node_id: nodeId,
      provider_turn_id: null,
      kind: "command",
      status: "pending",
      created_at: requestedAt,
      resolved_at: null,
      payload_json: encodePayload(OrchestrationV2RuntimeRequestJson, {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: requestedAt,
        resolvedAt: null,
      }),
    });
  };
  for (const thread of SIDEBAR_THREADS) insertSidebarThread(thread, false);
  for (let index = 1; index <= DONE_COUNT; index++) {
    const done = {
      project: hero.project,
      title: `Done ${index}`,
      minutesAgo: (1 + index) * 24 * 60,
    };
    insertSidebarThread(done, true);
  }
}

// ── Server ───────────────────────────────────────────────────────────────────

async function reservePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("No port available."));
      server.close(() => resolve(address.port));
    });
  });
}

/** Resolves with the first match of `pattern` in the child's stdout; rejects on exit or after two minutes. */
function waitForOutput(
  child: NodeChildProcess.ChildProcess,
  label: string,
  pattern: RegExp,
): Promise<RegExpExecArray> {
  return new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(
      () => reject(new Error(`${label} printed nothing matching ${pattern} within two minutes.`)),
      120_000,
    );
    child.stdout!.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = pattern.exec(output);
      if (!match) return;
      clearTimeout(timeout);
      resolve(match);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`${label} exited with ${code} before it was ready.`));
    });
  });
}

/** Starts the server and resolves with the pairing URL it prints once startup has finished. */
function startServer(
  root: string,
  home: string,
  port: number,
): {
  readonly server: NodeChildProcess.ChildProcess;
  readonly pairingUrl: Promise<string>;
} {
  // An inherited dev URL would make the server redirect to that origin instead of serving the build.
  const env = { ...NodeProcess.env };
  delete env.VITE_DEV_SERVER_URL;
  // The shot must not depend on anyone's GitHub login.
  env.GH_CONFIG_DIR = NodePath.join(root, "gh");
  for (const name of ["GH_TOKEN", "GITHUB_TOKEN"]) delete env[name];
  // Run outside the repo so per-directory tool shims (mise, asdf) resolve
  // provider CLIs the way they would for a normal install.
  const server = NodeChildProcess.spawn(
    NodeProcess.execPath,
    [
      SERVER_BIN,
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--base-dir",
      home,
      "--no-browser",
      "--log-level",
      "error",
    ],
    { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] },
  );
  const pairingUrl = waitForOutput(server, "Server", /Pairing URL: (\S+)/).then(
    (match) => match[1]!,
  );
  return { server, pairingUrl };
}

/** Builds the web client the server serves, with no origin from a developer's `.env`. */
function buildWebClient(): Promise<void> {
  return run("vp", ["run", "--filter", "@supaterm/web", "build"], {
    ...NodeProcess.env,
    VITE_HTTP_URL: "",
    VITE_WS_URL: "",
    VITE_DEV_SERVER_URL: "",
    SUPATERM_WEB_SOURCEMAP: "0",
  });
}

async function stopServer(server: NodeChildProcess.ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = new Promise((resolve) => server.once("exit", resolve));
  server.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))]);
  if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
}

function issuePairingCredential(home: string): string {
  const output = NodeChildProcess.execFileSync(
    NodeProcess.execPath,
    [SERVER_BIN, "auth", "pairing", "create", "--base-dir", home, "--json"],
    { cwd: REPO_ROOT, encoding: "utf8", env: { ...NodeProcess.env, NO_COLOR: "1" } },
  );
  const parsed = JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1)) as {
    credential?: unknown;
  };
  if (typeof parsed.credential !== "string")
    throw new Error("Pairing command returned no credential.");
  return parsed.credential;
}

// ── Capture ──────────────────────────────────────────────────────────────────

function installChromium(): Promise<void> {
  const require = NodeModule.createRequire(import.meta.url);
  const cli = NodePath.join(
    NodePath.dirname(require.resolve("playwright-core/package.json")),
    "cli.js",
  );
  return run(NodeProcess.execPath, [cli, "install", "--only-shell", "chromium"]);
}

/** Answers the pull request panel from the scene, in place of the server asking GitHub. */
async function answerPullRequest(page: Page, workspaceRoot: string): Promise<void> {
  const pr = HERO_PULL_REQUEST;
  const url = `https://github.com/${pr.repository}/pull/${pr.number}`;
  const updatedAt = isoMinutesAgo(pr.updatedDaysAgo * 24 * 60);
  const actor = async ({ avatarUrl, ...rest }: typeof pr.author) => {
    const avatar = await NodeFSP.readFile(NodePath.join(REPO_ROOT, avatarUrl), "base64");
    return { ...rest, avatarUrl: `data:image/png;base64,${avatar}` };
  };
  const author = await actor(pr.author);
  const checks = Array.from({ length: pr.successfulChecks }, (_, index) => ({
    name: `Check ${index + 1}`,
    status: "success",
    description: null,
    url: null,
  }));
  const comments = await Promise.all(
    pr.reviews.map(async (review, index) => ({
      id: `review-${index}`,
      kind: "review",
      author: await actor(review.author),
      body: review.body,
      createdAt: updatedAt,
      url: null,
      path: null,
      reviewState: review.state,
    })),
  );
  const detail = (projectId: string) => ({
    provider: "github",
    capabilities: {
      diff: true,
      comment: true,
      actions: ["revert"],
      mergeMethods: ["squash"],
      search: true,
      review: {
        inlineComment: true,
        rangeComment: true,
        reply: true,
        resolve: true,
        verdicts: ["comment", "approve", "request-changes"],
      },
      reviewers: { request: true, listCandidates: true },
      artifacts: true,
      labels: true,
    },
    viewerPermissions: {
      actions: [],
      comment: true,
      resolve: false,
      verdicts: [],
      requestReviewers: false,
    },
    projectId,
    projectTitle: HERO_THREAD.project,
    workspaceRoot,
    repository: pr.repository,
    number: pr.number,
    title: pr.title,
    body: pr.body,
    url,
    author,
    state: "merged",
    isDraft: false,
    mergeability: "unknown",
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    headBranch: pr.headBranch,
    baseBranch: "main",
    createdAt: updatedAt,
    updatedAt,
    mergedAt: updatedAt,
    closedAt: updatedAt,
    reviewers: [],
    labels: pr.labels.map((name) => ({ name, color: "e6e6e6" })),
    checks,
    mergeCapabilities: { merge: false, squash: true, rebase: false },
    reviewDecision: "approved",
  });
  const activity = {
    author,
    reviewers: comments.map((comment) => comment.author),
    comments,
    commentCount: comments.length,
    commentsTruncated: false,
    reviewThreads: [],
    commits: [],
  };
  encodePayload(PullRequestDetail, detail("project"));
  encodePayload(PullRequestActivity, activity);
  encodePayload(PullRequestChecks, { state: "merged", checks });
  const answers: Readonly<Record<string, (projectId: string) => unknown>> = {
    "pullRequests.detail": detail,
    "pullRequests.activity": () => activity,
    "pullRequests.checks": () => ({ state: "merged", checks }),
    "pullRequests.stack": () => null,
  };
  await page.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const request = JSON.parse(String(message)) as {
        readonly id: number;
        readonly tag?: string;
        readonly payload: { readonly projectId: string };
      };
      const answer = request.tag === undefined ? undefined : answers[request.tag];
      if (!answer) return server.send(message);
      const exit = { _tag: "Success", value: answer(request.payload.projectId) };
      socket.send(JSON.stringify({ _tag: "Exit", requestId: request.id, exit }));
    });
  });
}

async function capture(page: Page, pairingUrl: string): Promise<Buffer> {
  await page.addInitScript(
    `localStorage.setItem("supaterm:client-settings:v1", '{"sidebarThreadGrouping":"project"}')`,
  );
  await page.goto(pairingUrl);
  await page.getByRole("button", { name: HERO_THREAD.title }).click();
  await page.getByText(HERO_THREAD.turns.at(-1)!.prompt, { exact: true }).waitFor();

  await page.keyboard.press("ControlOrMeta+d");
  await page.getByRole("button", { name: /^Diff scope:/ }).waitFor();
  await page.getByRole("link", { name: `#${HERO_THREAD.pullRequest}` }).click();
  await page.getByText(/successful checks?$/).waitFor();
  // Opening the panel narrows the chat, but the timeline keeps the turn rail it
  // measured for the wide layout until the window resizes, so nudge the window.
  // Each size must reach a frame, or the two resizes cancel out unobserved.
  // A string because scripts compile without DOM types; this runs in the page.
  const nextFrames = () =>
    page.evaluate(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
  await page.setViewportSize({ ...VIEWPORT, width: VIEWPORT.width + 1 });
  await nextFrames();
  await page.setViewportSize(VIEWPORT);
  await nextFrames();
  await page.addStyleTag({
    content: `
      :root { --surface-grain: none; }
      [data-slot="toast-viewport"] { display: none !important; }
    `,
  });
  const dismissSetup = page.getByRole("button", { name: /^Dismiss .+ setup$/ });
  if ((await dismissSetup.count()) > 0) {
    await dismissSetup.click();
    await dismissSetup.waitFor({ state: "detached" });
  }
  // Park the pointer on the empty header so no row shows a hover state.
  await page.mouse.move(700, 25);
  await page.waitForTimeout(500);
  await page.evaluate("document.fonts.ready");
  // Avatars below the fold load lazily, so waiting for every image would never end.
  await page.waitForFunction(
    "[...document.images].every((image) => image.complete || image.getBoundingClientRect().top > innerHeight)",
  );
  for (const image of HERO_IMAGES) {
    const preview = page.getByRole("button", {
      name: `Preview ${NodePath.basename(image)}`,
      exact: true,
    });
    const bounds = await preview.boundingBox();
    if (
      !bounds ||
      bounds.y < 0 ||
      bounds.y + bounds.height > VIEWPORT.height ||
      bounds.x < 0 ||
      bounds.x + bounds.width > VIEWPORT.width
    ) {
      throw new Error(`Thumbnail outside the hero capture: ${image}`);
    }
  }
  return await page.screenshot({ type: "png" });
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const { values } = NodeUtil.parseArgs({
    options: {
      "skip-build": { type: "boolean", default: false },
      keep: { type: "boolean", default: false },
      out: { type: "string", default: DEFAULT_OUTPUT },
    },
  });

  if (!values["skip-build"]) await buildWebClient();
  await installChromium();

  const root = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "supaterm-marketing-hero-")),
  );
  const home = NodePath.join(root, "home");
  const workspace = await createWorkspace(root);
  const port = await reservePort();
  const { server, pairingUrl } = startServer(root, home, port);
  const browser = await chromium
    .launch({ args: ["--font-render-hinting=none"] })
    .catch(async (error: unknown) => {
      await stopServer(server);
      throw error;
    });
  try {
    const startupPairingUrl = await pairingUrl;

    // Seeding after startup keeps the live runs away from startup recovery,
    // which would otherwise end them as interrupted.
    const db = new NodeSqlite.DatabaseSync(NodePath.join(home, "userdata", "statev2.sqlite"), {
      timeout: 5_000,
    });
    db.exec("BEGIN");
    seed(db, workspace);
    db.exec("COMMIT");
    db.close();

    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 2,
      colorScheme: "dark",
    });
    const page = await context.newPage();
    await answerPullRequest(page, workspace.projectRoots.get(HERO_THREAD.project)!);
    const png = await capture(page, startupPairingUrl).catch(async (error) => {
      const failurePath = NodePath.join(NodeOS.tmpdir(), "supaterm-marketing-hero-failure.png");
      await page
        .screenshot({ path: failurePath })
        .then(() => NodeProcess.stderr.write(`Capture failed; the page is in ${failurePath}\n`))
        .catch(() => {});
      throw error;
    });
    // The full-quality PNG outlives the temp directory for PR before/after evidence.
    const pngPath = NodePath.join(NodeOS.tmpdir(), "supaterm-marketing-hero.png");
    await NodeFSP.writeFile(pngPath, png);
    const webp = await sharp(png).webp({ lossless: true, effort: 6 }).toBuffer();
    if (webp.length > MAX_HERO_BYTES) {
      throw new Error(
        `Hero is ${webp.length} bytes, over the ${MAX_HERO_BYTES} byte budget. Check the capture for surface grain.`,
      );
    }
    await NodeFSP.writeFile(values.out, webp);
    NodeProcess.stdout.write(
      `Wrote ${NodePath.relative(REPO_ROOT, values.out)} (PNG: ${pngPath})\n`,
    );

    if (values.keep) {
      await browser.close();
      const environmentId = (
        await NodeFSP.readFile(NodePath.join(home, "userdata", "environment-id"), "utf8")
      ).trim();
      NodeProcess.stdout.write(
        `Server left running at http://127.0.0.1:${port}/${environmentId}/${HERO_THREAD.id}\n` +
          `Pair a browser with http://127.0.0.1:${port}/pair#token=${issuePairingCredential(home)}\n` +
          `State is in ${root}. Press Ctrl-C to stop.\n`,
      );
      // Ctrl-C reaches the whole foreground process group, server included.
      await new Promise<never>(() => {});
    }
  } finally {
    await browser.close();
    await stopServer(server);
    if (!values.keep) await NodeFSP.rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

await main();
