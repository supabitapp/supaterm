import {
  CommandId,
  ComposerContextId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@supaterm/contracts";
import { isThreadWorking } from "@supaterm/client-runtime/state/thread-inbox";
import { describe, expect, it } from "vite-plus/test";

import {
  isPendingThreadCreationVisible,
  pendingThreadCreationMessage,
  pendingThreadCreationShell,
  resolvePendingThreadCreation,
  withLaunchingThreads,
  type PendingThreadCreation,
} from "./pending-thread-creation";
import type { QueuedThreadMessage } from "./thread-outbox-model";

const creation: QueuedThreadMessage = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("thread-1"),
  messageId: MessageId.make("message-1"),
  commandId: CommandId.make("command-1"),
  text: "Fix the flaky login test",
  attachments: [
    {
      id: "draft-image",
      type: "image",
      name: "screen.png",
      mimeType: "image/png",
      sizeBytes: 10,
      previewUri: "data:image/png;base64,AAAA",
    },
  ],
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
  runtimeMode: "full-access",
  creation: {
    projectId: ProjectId.make("project-1"),
    workspaceMode: "worktree",
    branch: "main",
    worktreePath: null,
  },
  createdAt: "2026-08-24T12:00:00.000Z",
};

describe("resolvePendingThreadCreation", () => {
  const threadKey = `${creation.environmentId}:${creation.threadId}`;
  const pending: PendingThreadCreation = { message: creation, outcome: null };
  const prompt = { id: creation.messageId };

  it("keeps setup visible through the prompt echo and shell cleanup until detail has a turn", () => {
    let previous = resolvePendingThreadCreation({
      threadKey,
      pending,
      previous: null,
      detail: null,
    });
    expect(previous).toBe(pending);

    previous = resolvePendingThreadCreation({
      threadKey,
      pending,
      previous,
      detail: { messages: [], runs: [] },
    });
    expect(previous).toBe(pending);

    previous = resolvePendingThreadCreation({
      threadKey,
      pending,
      previous,
      detail: { messages: [prompt], runs: [] },
    });
    expect(previous).toBe(pending);

    previous = resolvePendingThreadCreation({
      threadKey,
      pending: null,
      previous,
      detail: { messages: [prompt], runs: [] },
    });
    expect(previous).toBe(pending);

    expect(
      resolvePendingThreadCreation({
        threadKey,
        pending: null,
        previous,
        detail: {
          messages: [prompt],
          runs: [{ status: "running" }],
        },
      }),
    ).toBeNull();
  });

  it("keeps the prompt until both the turn and its message have arrived", () => {
    expect(
      resolvePendingThreadCreation({
        threadKey,
        pending,
        previous: null,
        detail: { messages: [], runs: [{ status: "running" }] },
      }),
    ).toBe(pending);
  });

  it.each(["error", "stopped", "interrupted"])("ends setup when startup is %s", (status) => {
    expect(
      resolvePendingThreadCreation({
        threadKey,
        pending: null,
        previous: pending,
        detail: { messages: [prompt], latestTurn: null, session: { status } },
      }),
    ).toBeNull();
  });

  it("preserves rejected task recovery", () => {
    const failed: PendingThreadCreation = {
      message: creation,
      outcome: { kind: "failed", message: creation, reason: "Checkout failed" },
    };
    expect(
      resolvePendingThreadCreation({
        threadKey,
        pending: failed,
        previous: pending,
        detail: { messages: [], runs: [] },
      }),
    ).toBe(failed);
  });

  it("does not carry setup into another thread or invent it for existing threads", () => {
    expect(
      resolvePendingThreadCreation({
        threadKey: "another-thread",
        pending: null,
        previous: pending,
        detail: null,
      }),
    ).toBeNull();
    expect(
      resolvePendingThreadCreation({
        threadKey,
        pending: null,
        previous: null,
        detail: null,
      }),
    ).toBeNull();
  });
});

describe("pendingThreadCreationShell", () => {
  it("shapes a queued creation as the thread shell the screen renders before creation", () => {
    expect(pendingThreadCreationShell(creation)).toMatchObject({
      environmentId: creation.environmentId,
      id: creation.threadId,
      projectId: creation.creation!.projectId,
      title: "Fix the flaky login test",
      modelSelection: creation.modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "main",
      worktreePath: null,
      latestRun: null,
      runtime: null,
      latestUserMessageAt: creation.createdAt,
    });
  });

  it("keeps a local task's explicit worktree path", () => {
    expect(
      pendingThreadCreationShell({
        ...creation,
        creation: {
          ...creation.creation!,
          workspaceMode: "local",
          worktreePath: "/repo/.worktrees/feature",
        },
      })?.worktreePath,
    ).toBe("/repo/.worktrees/feature");
  });

  it("returns null for a follow-up message or a creation without a model", () => {
    expect(pendingThreadCreationShell({ ...creation, creation: undefined })).toBeNull();
    expect(pendingThreadCreationShell({ ...creation, modelSelection: undefined })).toBeNull();
  });
});

describe("isPendingThreadCreationVisible", () => {
  const creationMessageId = String(creation.messageId);

  it("stands in before any detail has loaded", () => {
    expect(isPendingThreadCreationVisible({ creationMessageId, loadedMessageIds: null })).toBe(
      true,
    );
  });

  it("keeps standing in while the created thread has no messages yet", () => {
    expect(isPendingThreadCreationVisible({ creationMessageId, loadedMessageIds: [] })).toBe(true);
  });

  it("keeps standing in when the thread holds only unrelated messages", () => {
    expect(
      isPendingThreadCreationVisible({ creationMessageId, loadedMessageIds: ["someone-else"] }),
    ).toBe(true);
  });

  it("stands down once the delivered prompt lands under the same id", () => {
    expect(
      isPendingThreadCreationVisible({
        creationMessageId,
        loadedMessageIds: ["someone-else", creationMessageId],
      }),
    ).toBe(false);
  });
});

describe("pendingThreadCreationMessage", () => {
  it("keeps inline context available while the thread is being created", () => {
    const record = {
      version: 1 as const,
      kind: "mention" as const,
      contextId: ComposerContextId.make("setup-file"),
      label: "Checkout.tsx",
      path: "src/Checkout.tsx",
    };
    const context = { version: 1 as const, records: [record] };
    const text = "[Checkout.tsx](supaterm-context://v1/mention/setup-file)";
    const message = pendingThreadCreationMessage({ ...creation, text, context });
    expect(message.text).toBe(text);
    expect(message.context).toEqual(context);
  });

  it("renders the queued prompt as the first user message", () => {
    expect(pendingThreadCreationMessage(creation)).toEqual({
      id: creation.messageId,
      role: "user",
      text: creation.text,
      runId: null,
      streaming: false,
      createdAt: creation.createdAt,
      updatedAt: creation.createdAt,
    });
  });

  it("omits the queued attachments rather than passing local draft ids to the feed", () => {
    expect(pendingThreadCreationMessage(creation)).not.toHaveProperty("attachments");
  });
});

describe("withLaunchingThreads", () => {
  it("reads as working from Send until the thread's first run arrives", () => {
    const launch = (threads: Parameters<typeof withLaunchingThreads>[0]["threads"]) =>
      withLaunchingThreads({ threads, launches: [creation] });
    // Before the shell arrives, and after the server commits the thread without its run.
    const created = { ...pendingThreadCreationShell(creation)!, title: "Server title" };
    for (const threads of [launch([]), launch([created])]) {
      expect(threads).toHaveLength(1);
      expect(isThreadWorking(threads[0]!)).toBe(true);
    }
    expect(launch([created])[0]!.title).toBe("Server title");

    const started = {
      ...created,
      latestRun: {
        runId: RunId.make("run-1"),
        status: "completed" as const,
        requestedAt: null,
        startedAt: null,
        completedAt: null,
        assistantMessageId: null,
      },
    };
    expect(launch([started])[0]).toBe(started);
  });

  it("keeps an attachment-only task's unsent title while it launches", () => {
    const [launching] = withLaunchingThreads({
      threads: [],
      launches: [{ ...creation, text: "" }],
    });
    expect(launching!.title).toBe("1 attachment");
  });
});
