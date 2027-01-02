import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@supaterm/client-runtime/environment";
import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@supaterm/contracts/speech";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { composerTargetKey, useComposerDraftStore } from "../../composerDraftStore";
import { DraftId } from "../../draftId";
import { trackPendingWorkspaceDefault } from "../../lib/newDraftWorkspace";
import { setWorktreeBaseBranch } from "../../worktreeRepositoryChoiceStore";
import type { ChatComposerHandle } from "./ChatComposer";
import { disarmFreshSession, readFreshSessionArm } from "./freshSessionArms";
import { useComposerSend } from "./useComposerSend";
import { hasPendingKeys, usePendingKeys, clearPendingKeysWhere } from "./pendingKeys";

const send = vi.hoisted(() => ({
  events: [] as string[],
  enqueued: [] as unknown[],
  forkError: null as string | null,
}));
vi.mock(import("./useSideChat"), () => ({
  sendSideChatDraftMessage: (async (input: {
    parentRef: { threadId: string };
    targetThreadId: string;
    enqueue: () => Promise<unknown>;
  }) => {
    send.events.push(`fork:${input.parentRef.threadId}->${input.targetThreadId}`);
    if (send.forkError !== null) return { kind: "failed", reason: send.forkError };
    return { kind: "queued", value: await input.enqueue() };
  }) as never,
}));
vi.mock(import("../../chatPanes/paneScope"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePaneThreadNavigation: () => async (target) => {
    send.events.push(`open:${target.kind}`);
  },
}));
vi.mock(import("../../state/threadOutbox"), async (importOriginal) => ({
  ...(await importOriginal()),
  enqueueThreadOutboxTurns: (async (turns: ReadonlyArray<unknown>) => {
    send.events.push("enqueue");
    send.enqueued.push(...turns);
  }) as never,
  enqueueThreadOutboxTurn: (async (turn: unknown) => {
    send.events.push("enqueue");
    send.enqueued.push(turn);
  }) as never,
}));
vi.mock(import("../../state/composerQueue"), async (importOriginal) => ({
  ...(await importOriginal()),
  readCanQueueComposerMessage: () => true,
}));
vi.mock(import("../../hooks/useSettings"), async (importOriginal) => ({
  ...(await importOriginal()),
  useClientSettingsHydrated: () => true,
}));
vi.mock(import("../../state/threadOutboxEditing"), async (importOriginal) => ({
  ...(await importOriginal()),
  captureOutboxAttachments: () => [],
}));

type ComposerSendInput = Parameters<typeof useComposerSend>[0];

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");
const threadRef = scopeThreadRef(environmentId, threadId);
const routeThreadKey = scopedThreadKey(threadRef);
const approvalId = RuntimeRequestId.make("approval");
const prompt = "Use the other approach";

const sendContext: ReturnType<ChatComposerHandle["getSendContext"]> = {
  dismissShownVoiceError: () => {},
  answeringPendingUserInput: false,
  shownPendingApprovalIds: [approvalId],
  prompt,
  images: [],
  files: [],
  terminalContexts: [],
  previewAnnotations: [],
  reviewComments: [],
  referenceContexts: [],
  replyTo: null,
  selectedPromptEffort: null,
  selectedModelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt" },
  multipleModelSelections: null,
  providerAvailable: true,
  selectedProvider: ProviderDriverKind.make("codex"),
  selectedModel: "gpt",
  selectedProviderModels: [],
};
const composer: Pick<
  ChatComposerHandle,
  | "getAttachmentTargetKey"
  | "getSendContext"
  | "hasPendingAttachments"
  | "resetCursorState"
  | "validateProviderInput"
> = {
  getAttachmentTargetKey: () => composerTargetKey(threadRef),
  getSendContext: () => sendContext,
  hasPendingAttachments: () => false,
  resetCursorState: () => {},
  validateProviderInput: () => true,
};

function sendInput(
  onRespondToApproval: ComposerSendInput["onRespondToApproval"],
): ComposerSendInput {
  return {
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef: { current: routeThreadKey },
    draftId: null,
    activeThread: {
      id: threadId,
      environmentId,
      worktreePath: null,
      activeProviderThreadId: null,
    } as never,
    activeThreadKey: routeThreadKey,
    activeThreadBranch: null,
    activeProject: { id: "project", workspaceRoot: "/repo" } as never,
    activeProjectIsScratch: false,
    isServerThread: true,
    isLocalDraftThread: false,
    isGitRepo: true,
    knownIsGitRepo: true,
    phase: "running",
    runtimeMode: "full-access",
    sendEnvMode: "local",
    startFromOrigin: false,
    worktreeRepositories: undefined,
    worktreeBaseRefsSettled: true,
    localCheckoutBranchMismatch: null,
    logicalProjectEnvironments: [],
    providerInstanceEntries: [],
    composerRef: { current: composer as ChatComposerHandle },
    composerDraftTarget: threadRef,
    promptRef: { current: prompt },
    feedbackUploadsInFlightRef: { current: new Set() },
    queuedRunEdit: { isEditing: false, outbox: { isEditing: false } } as never,
    isRevertingCheckpoint: false,
    threadDetailLoading: false,
    activeEnvironmentUnavailable: false,
    sendQueuesBehindSetup: false,
    deferredSteering: false,
    isDraftHeroState: false,
    panelAnimationsActive: false,
    panelAnimationDurationMs: 0,
    freshSessionAvailable: false,
    onBecomeCaptain: undefined,
    onForkLatest: undefined,
    usageLimitsKey: null,
    usageLimitsOffered: false,
    openUsageLimits: () => false,
    clearUsageLimitsFor: () => {},
    needsLoadBalancing: false,
    loadBalancing: { pending: false } as never,
    refreshBeforeSend: () => null,
    readPendingEnvironmentChange: () => null,
    pendingApprovals: [
      {
        requestId: approvalId,
        requestKind: "command",
        createdAt: "2026-10-24T00:00:00.000Z",
        detail: "rm -rf build",
        responseCapability: "live",
      },
    ],
    respondingRequestIds: [],
    activePendingUserInput: null,
    onAdvanceActivePendingUserInput: () => {},
    onRespondToApproval,
    beginWorktreeSetup: () => {},
    captureDraftHeroLayout: () => {},
    setDockedDraftHeroThreadKey: () => {},
    setFeedbackSubmissionsByThreadKey: () => {},
    setThreadError: () => {},
    anchorNewTurn: () => {},
    handleNewThreadInActiveProject: () => {},
    sideChatDisabledReason: null,
    sideChatDraftParentRef: null,
  };
}

async function sendOverApproval(decline: "Success" | "Failure") {
  send.events = [];
  send.enqueued = [];
  let onSend: ReturnType<typeof useComposerSend>["onSend"] | undefined;
  function Probe() {
    const current = useComposerSend(
      sendInput(async (requestId, decision) => {
        send.events.push(`${decision}:${requestId}`);
        return decline === "Success"
          ? AsyncResult.success({ sequence: 1 })
          : AsyncResult.fail(new Error("The provider rejected the decline") as never);
      }),
    );
    useLayoutEffect(() => {
      onSend = current.onSend;
    });
    return null;
  }
  await using _screen = await render(<Probe />);
  await act(async () => {
    await onSend?.(undefined, "steer");
  });
}

async function sendFromSideChatDraft() {
  send.events = [];
  send.enqueued = [];
  const errors: Array<string | null> = [];
  let onSend: ReturnType<typeof useComposerSend>["onSend"] | undefined;
  function Probe() {
    const current = useComposerSend({
      ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
      isServerThread: false,
      isLocalDraftThread: true,
      phase: "ready",
      pendingApprovals: [],
      setThreadError: (_threadId, error) => errors.push(error),
      sideChatDraftParentRef: scopeThreadRef(environmentId, ThreadId.make("parent")),
    });
    useLayoutEffect(() => {
      onSend = current.onSend;
    });
    return null;
  }
  await using _screen = await render(<Probe />);
  await act(async () => {
    await onSend?.();
  });
  return errors;
}

describe("useComposerSend from a side chat draft", () => {
  it("forks the parent first, then sends the message to the side chat it opens", async () => {
    send.forkError = null;
    await sendFromSideChatDraft();

    expect(send.events).toEqual([`fork:parent->${threadId}`, "enqueue", "open:server"]);
    expect(send.enqueued).toMatchObject([{ input: { threadId, message: { text: prompt } } }]);
    expect(send.enqueued[0]).not.toHaveProperty("input.bootstrap");
  });

  it("keeps the draft when the fork fails", async () => {
    send.forkError = "Thread parent has no worktree yet.";
    const errors = await sendFromSideChatDraft();

    expect(send.events).toEqual([`fork:parent->${threadId}`]);
    expect(errors).toContain("Thread parent has no worktree yet.");
  });
});

describe("useComposerSend with /clear", () => {
  it("arms a fresh session that only the next message carries", async () => {
    send.events = [];
    send.enqueued = [];
    disarmFreshSession(routeThreadKey);
    const promptRef = { current: "/clear" };
    let onSend: ReturnType<typeof useComposerSend>["onSend"] | undefined;
    function Probe() {
      const current = useComposerSend({
        ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
        pendingApprovals: [],
        promptRef,
        freshSessionAvailable: true,
      });
      useLayoutEffect(() => {
        onSend = current.onSend;
      });
      return null;
    }
    await using _screen = await render(<Probe />);

    await act(async () => {
      await onSend?.();
    });
    expect(send.events).toEqual([]);
    expect(readFreshSessionArm(routeThreadKey)).toBeDefined();

    promptRef.current = prompt;
    await act(async () => {
      await onSend?.(undefined, "steer");
    });
    promptRef.current = prompt;
    await act(async () => {
      await onSend?.(undefined, "steer");
    });

    expect(send.enqueued).toMatchObject([
      { input: { message: { text: prompt }, dispatchMode: "queue", freshContext: true } },
      { input: { message: { text: prompt }, dispatchMode: "steer" } },
    ]);
    expect(send.enqueued[1]).not.toHaveProperty("input.freshContext");
    expect(readFreshSessionArm(routeThreadKey)).toBeUndefined();
  });
});

it("keeps the draft with a pending key when a preview annotation requests Send", async () => {
  send.events = [];
  send.enqueued = [];
  let onSend: ReturnType<typeof useComposerSend>["onSend"] | undefined;
  function Probe() {
    const [, setKeys] = usePendingKeys(routeThreadKey, routeThreadKey);
    const current = useComposerSend({
      ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
      pendingApprovals: [],
    });
    useLayoutEffect(() => {
      onSend = current.onSend;
      if (!hasPendingKeys(routeThreadKey)) {
        setKeys(() => [{ id: 1, name: "KEY", text: "KEY=test", value: "test" }]);
      }
    });
    return null;
  }
  try {
    await using _screen = await render(<Probe />);
    await act(async () => {
      await onSend?.(undefined, "auto", "foreground", {
        annotation: {
          id: "note",
          pageTitle: null,
          pageUrl: "https://example.test/",
          comment: "Review",
          elements: [],
          regions: [],
          strokes: [],
          styleChanges: [],
          screenshot: null,
          createdAt: "2026-10-24T00:00:00.000Z",
        },
        image: null,
      });
    });
    expect(send.enqueued).toEqual([]);
    expect(hasPendingKeys(routeThreadKey)).toBe(true);
  } finally {
    clearPendingKeysWhere((draft) => draft === routeThreadKey);
  }
});

describe("useComposerSend with /fork", () => {
  it("forks the thread instead of sending", async () => {
    send.events = [];
    send.enqueued = [];
    const promptRef = { current: "/fork" };
    let forks = 0;
    let onSend: ReturnType<typeof useComposerSend>["onSend"] | undefined;
    function Probe() {
      const current = useComposerSend({
        ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
        pendingApprovals: [],
        promptRef,
        onForkLatest: async (consumeCommand) => {
          if (consumeCommand()) forks += 1;
        },
      });
      useLayoutEffect(() => {
        onSend = current.onSend;
      });
      return null;
    }
    await using _screen = await render(<Probe />);

    await act(async () => {
      await onSend?.();
    });

    expect(forks).toBe(1);
    expect(send.events).toEqual([]);
    expect(send.enqueued).toEqual([]);
    expect(promptRef.current).toBe("");
  });
});

describe("useComposerSend during worktree setup", () => {
  it.each([
    [false, "queue"],
    [true, "steer"],
  ] as const)(
    "sends a typed steer with deferredSteering %s as %s",
    async (deferredSteering, dispatchMode) => {
      send.events = [];
      send.enqueued = [];
      let composerSend: ReturnType<typeof useComposerSend> | undefined;
      function Probe() {
        const current = useComposerSend({
          ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
          phase: "connecting",
          pendingApprovals: [],
          promptRef: { current: prompt },
          sendQueuesBehindSetup: true,
          deferredSteering,
        });
        useLayoutEffect(() => {
          composerSend = current;
        });
        return null;
      }
      await using _screen = await render(<Probe />);
      await act(async () => {
        await composerSend?.onSend(undefined, "steer");
      });

      expect(send.enqueued).toMatchObject([{ input: { message: { text: prompt }, dispatchMode } }]);
    },
  );
});

describe("useComposerSend in a plain folder that tracks repositories", () => {
  it.each([
    ["", "HEAD"],
    ["develop", "develop"],
  ])(
    "launches a new worktree from base %j as %s without a project ref lookup",
    async (chosenBase, baseBranch) => {
      send.events = [];
      send.enqueued = [];
      const project = { id: ProjectId.make("project"), environmentId, workspaceRoot: "/repo" };
      setWorktreeBaseBranch(project, chosenBase);
      const repositories = [{ path: "/repo/api" }, { path: "/repo/web" }];
      let onSend: ReturnType<typeof useComposerSend>["onSend"] | undefined;
      function Probe() {
        const current = useComposerSend({
          ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
          activeProject: project as never,
          isServerThread: false,
          isLocalDraftThread: true,
          isGitRepo: false,
          knownIsGitRepo: false,
          phase: "ready",
          sendEnvMode: "worktree",
          worktreeRepositories: repositories,
          pendingApprovals: [],
        });
        useLayoutEffect(() => {
          onSend = current.onSend;
        });
        return null;
      }
      await using _screen = await render(<Probe />);
      await act(async () => {
        await onSend?.();
      });

      expect(send.enqueued).toMatchObject([
        {
          input: {
            bootstrap: {
              prepareWorktree: { projectCwd: "/repo", baseBranch, repositories },
              runSetupScript: true,
            },
          },
        },
      ]);
      expect(send.enqueued[0]).not.toHaveProperty("pendingWorktree");
    },
  );
});

describe("useComposerSend before the machine connects", () => {
  it.each([false, true])(
    "marks the workspace as provisional unless the user picked it: picked=%s",
    async (picked) => {
      send.enqueued = [];
      const draftId = DraftId.make(`provisional-draft-${picked}`);
      const project = {
        id: ProjectId.make("starting-project"),
        environmentId,
        workspaceRoot: "/repo",
      };
      const projectRef = scopeProjectRef(environmentId, project.id);
      const workspace = { envMode: "local" as const, startFromOrigin: false };
      const store = useComposerDraftStore.getState();
      store.setProjectDraftThreadId(projectRef, draftId, { threadId, ...workspace });
      trackPendingWorkspaceDefault(
        draftId,
        projectRef,
        workspace,
        new Promise(() => {}),
        () => true,
      );
      if (picked)
        store.setDraftThreadContext(draftId, { envMode: "local", workspaceExplicit: true });
      let onSend: ReturnType<typeof useComposerSend>["onSend"] | undefined;
      function Probe() {
        const current = useComposerSend({
          ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
          draftId,
          activeProject: project as never,
          isServerThread: false,
          isLocalDraftThread: true,
          activeEnvironmentUnavailable: true,
          phase: "ready",
          pendingApprovals: [],
          promptRef: { current: prompt },
        });
        useLayoutEffect(() => {
          onSend = current.onSend;
        });
        return null;
      }
      await using _screen = await render(<Probe />);
      await act(async () => {
        await onSend?.();
      });

      expect(send.enqueued).toMatchObject([{ input: { message: { text: prompt } } }]);
      const turn = send.enqueued[0] as { provisionalWorkspace?: unknown };
      expect(turn.provisionalWorkspace).toEqual(picked ? undefined : { projectCwd: "/repo" });
    },
  );
});

describe("useComposerSend over a pending approval", () => {
  it("declines the shown approval before the message enters the outbox", async () => {
    await sendOverApproval("Success");

    expect(send.events).toEqual([`decline:${approvalId}`, "enqueue"]);
    expect(send.enqueued).toMatchObject([
      { input: { threadId, message: { text: prompt }, dispatchMode: "steer" } },
    ]);
  });

  it("keeps the message out of the outbox when the decline fails", async () => {
    await sendOverApproval("Failure");

    expect(send.events).toEqual([`decline:${approvalId}`]);
  });
});

describe("useComposerSend /side", () => {
  it("hands the draft's image to the side chat instead of refusing it", async () => {
    const image = {
      type: "image" as const,
      id: "image-1",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 1,
      previewUrl: "blob:shot",
      file: new File([new Uint8Array([1])], "shot.png", { type: "image/png" }),
    };
    const onSideChat = vi.fn(async () => true);
    const sideChatComposer = {
      ...composer,
      getSendContext: () => ({ ...sendContext, prompt: "/side what is this?", images: [image] }),
    };
    let onSend: ReturnType<typeof useComposerSend>["onSend"] | undefined;
    function Probe() {
      const current = useComposerSend({
        ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
        pendingApprovals: [],
        composerRef: { current: sideChatComposer as ChatComposerHandle },
        promptRef: { current: "/side what is this?" },
        onSideChat,
      });
      useLayoutEffect(() => {
        onSend = current.onSend;
      });
      return null;
    }
    await using _screen = await render(<Probe />);
    await act(async () => {
      await onSend?.();
    });

    expect(onSideChat).toHaveBeenCalledExactlyOnceWith(
      "what is this?",
      expect.objectContaining({
        from: threadRef,
        text: "what is this?",
        attachments: [image],
        context: expect.objectContaining({
          records: [expect.objectContaining({ kind: "image", attachmentId: "image-1" })],
        }),
      }),
    );
  });
});

it("opens a new worktree thread with queued audio before the transcript is ready", async () => {
  send.events = [];
  send.enqueued = [];
  let composerSend: ReturnType<typeof useComposerSend> | undefined;
  const draftId = DraftId.make("voice-draft");
  function Probe({ worktree }: { worktree: boolean }) {
    const current = useComposerSend({
      ...sendInput(async () => AsyncResult.success({ sequence: 1 })),
      draftId,
      composerDraftTarget: draftId,
      composerRef: {
        current: {
          ...composer,
          getAttachmentTargetKey: () => composerTargetKey(draftId),
        } as ChatComposerHandle,
      },
      activeThreadBranch: "main",
      isServerThread: false,
      isLocalDraftThread: true,
      phase: "ready",
      sendEnvMode: worktree ? "worktree" : "local",
      startFromOrigin: true,
      pendingApprovals: [],
      promptRef: { current: "" },
    });
    useLayoutEffect(() => {
      composerSend = current;
    });
    return null;
  }
  await using screen = await render(<Probe worktree={false} />);
  const deliver = composerSend?.prepareVoiceSend("auto");
  if (!deliver) throw new Error("Missing voice delivery");
  await act(async () => await screen.rerender(<Probe worktree />));
  const audio = new Blob(["voice sample"]);
  await act(async () => {
    await deliver({
      audio,
      durationMs: 1,
      locale: "en-US",
      grantId: "grant",
      destination: { kind: "device" },
      transcription: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      cleanup: null,
    });
  });
  expect(send.events).toEqual(["enqueue", "open:server"]);
  expect(send.enqueued).toMatchObject([
    {
      voice: { audio },
      input: {
        message: { text: "" },
        bootstrap: { prepareWorktree: { baseBranch: "main", startFromOrigin: true } },
      },
    },
  ]);
});
