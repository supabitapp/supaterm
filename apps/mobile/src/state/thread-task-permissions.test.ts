import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { OrchestrationV2ThreadProjection } from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerConfig } from "@supaterm/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import {
  v2Now,
  v2Projection,
} from "../../../../packages/client-runtime/src/state/orchestrationV2TestFixtures";
import type { DraftComposerImageAttachment } from "../lib/composerImages";
import type { PendingThreadRequests } from "@supaterm/client-runtime/state/thread-requests";
import { sendApprovalFeedback } from "@supaterm/client-runtime/state/thread-requests";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  grantedEnvironments: new Set<string>(),
  permissionsPending: false,
  connectionState: "connected",
  draft: {
    text: "Keep my draft",
    attachments: [] as DraftComposerImageAttachment[],
    modelSelection: undefined as ModelSelection | undefined,
  },
  serverConfig: null as ServerConfig | null,
  projection: null as OrchestrationV2ThreadProjection | null,
  pendingRequests: { approvals: [], userInputs: [] } as PendingThreadRequests,
  enqueue: vi.fn(async () => undefined),
  editQueuedRun: vi.fn(),
  freshPending: false,
  setFreshPending: vi.fn(),
  clearDraft: vi.fn(),
  appendAttachments: vi.fn(),
  questionDrafts: {} as Record<
    string,
    { text: string; attachments: DraftComposerImageAttachment[] }
  >,
  approve: vi.fn(),
  answer: vi.fn(),
  dismiss: vi.fn(),
  feedback: vi.fn(),
  updateSettings: vi.fn(),
  question: {
    id: "language",
    header: "Language",
    question: "Which language?",
    options: [{ label: "TypeScript", description: "Use the existing code" }],
    multiSelect: false,
  },
  thread: {
    id: "thread",
    environmentId: "secondary",
    projectId: "project",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    runtime: null,
    latestRun: null as unknown,
  },
}));

vi.mock("../features/threads/threadCaptainActions", () => ({ setThreadCaptain: vi.fn() }));
vi.mock("react", () => ({
  useCallback: <A>(callback: A) => callback,
  useEffect: () => {},
  useLayoutEffect: () => {},
  useRef: <A>(current: A) => ({ current }),
  useMemo: <A>(factory: () => A) => factory(),
  useState: <A>(initial: A | (() => A)) => [
    typeof initial === "function" ? (initial as () => A)() : initial,
    vi.fn(),
  ],
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  return {
    ...gt,
    useGT: () => gt.mSource,
    useLocale: () => "en",
    useMessages: () => gt.mSource,
  };
});
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
vi.mock("../lib/attachmentUpload", () => ({ prepareTurnAttachments: vi.fn() }));
vi.mock("../lib/uuid", () => ({ uuidv4: () => "uuid" }));
vi.mock("./queued-run-edit", async () => ({
  ...(await import("./queued-edit-draft-key")),
  useQueuedRunEdit: () => null,
  useQueuedRunEditSaving: () => false,
  getQueuedRunEdit: () => null,
  visibleComposerDraftKey: (threadKey: string) => threadKey,
  keptQueuedEditAttachments: () => [],
  startQueuedRunEditSave: () => () => true,
  resolveQueuedEditPayload: () => ({ attachments: [] }),
}));
vi.mock("./preferences", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return { mobilePreferencesAtom: Atom.make(AsyncResult.success({})) };
});
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("@effect/atom-react", async () => {
  const { appAtomRegistry } = await import("./atom-registry");
  return { useAtomValue: <A>(atom: Atom.Atom<A>) => appAtomRegistry.get(atom) };
});
vi.mock("./entities", () => ({ useEnvironmentServerConfig: () => null }));
vi.mock("./server", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentServerConfigsAtom: Atom.make(new Map()) };
});
vi.mock("./session", () => ({
  readEnvironmentScope: (environmentId: string, scope: string) =>
    scope === AuthOrchestrationOperateScope && state.grantedEnvironments.has(environmentId),
  readEnvironmentScopeDenied: (environmentId: string) =>
    !state.permissionsPending && !state.grantedEnvironments.has(environmentId),
}));
vi.mock("./use-thread-selection", () => ({
  useThreadSelection: () => ({
    selectedThread: state.thread,
    selectedThreadCreation: null,
    selectedEnvironmentRuntime: {
      connectionState: state.connectionState,
      serverConfig: state.serverConfig,
    },
  }),
}));
vi.mock("./use-thread-detail", () => ({
  useSelectedThreadOutline: () =>
    state.projection === null ? null : { projection: state.projection },
  useQuietThreadStructure: (ref: unknown) =>
    ref === null || state.projection === null ? null : { projection: state.projection },
  useThreadStructureValue: <A>(ref: unknown, select: (structure: unknown) => A) =>
    select(ref === null ? null : state.projection),
  useQuietVisibleTurnItemsValue: <A>(_ref: unknown, select: (rows: ReadonlyArray<never>) => A) =>
    select([]),
  useSelectedThreadPendingRequests: () => state.pendingRequests,
}));
vi.mock("./use-atom-command", () => ({ useAtomCommand: <A>(command: A) => command }));
vi.mock("./threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentThreadDetails: {
      queueWorkflowAtom: () => Atom.make(null),
      queueMovingAtom: () => Atom.make(false),
      checkpointSummariesAtom: () => Atom.make([]),
      sequenceAtom: () => Atom.make(0),
      pendingRequestsAtom: () => Atom.make(state.pendingRequests),
    },
    threadEnvironment: {
      respondToApproval: state.approve,
      respondToUserInput: state.answer,
      pauseUserInputAutoDismiss: {
        permissionAtom: () => Atom.make(false),
      },
      dismissUserInput: state.dismiss,
      uploadFeedback: state.feedback,
      editQueuedRun: state.editQueuedRun,
    },
  };
});
vi.mock("./use-thread-outbox", async () => {
  const { Atom } = await import("effect/reactivity");
  return { dispatchingQueuedMessageIdsAtom: Atom.make({}), useThreadOutboxMessages: () => ({}) };
});
vi.mock("./thread-outbox-audio", () => ({ enqueueVoiceThreadOutboxMessage: state.enqueue }));
vi.mock("./thread-outbox", () => ({ enqueueThreadOutboxMessage: state.enqueue }));
vi.mock("./composer-attachment-uploads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerAttachmentUploadsAtom: Atom.make({}),
    composerAttachmentUploadBlockReason: () => null,
    composerAttachmentsStillUploading: () => false,
  };
});
vi.mock("./use-composer-drafts", async (importOriginal) => {
  const { sameComposerDraftContent } =
    await importOriginal<typeof import("./use-composer-drafts")>();
  const { Atom } = await import("effect/reactivity");
  return {
    composerDraftsAtom: Atom.make({}),
    composerContextImportsAtom: Atom.make({}),
    sameComposerDraftContent,
    getComposerDraftSnapshot: () => state.draft,
    isFreshSessionPending: () => state.freshPending,
    setFreshSessionPending: state.setFreshPending,
    clearComposerDraftContent: state.clearDraft,
    clearComposerDraft: state.clearDraft,
    flushComposerDrafts: async () => {},
    setComposerDraftContext: vi.fn(),
    setComposerDraftText: (_key: string, text: string) => {
      state.draft.text = text;
    },
    updateComposerDraftSettings: state.updateSettings,
    ensureComposerDraftsLoaded: () => {},
    scheduleUnusedComposerAttachmentCleanup: () => {},
    appendComposerDraftAttachments: state.appendAttachments,
    mergeComposerDraftContent: vi.fn(),
    removeComposerDraftAttachment: vi.fn(),
    useComposerDraft: () => state.draft,
    useComposerDraftSettings: () => state.draft,
    questionAttachmentDraftsAtom: () => Atom.make(state.questionDrafts),
  };
});
vi.mock("../lib/composerImages", () => ({
  convertPastedImagesToAttachments: vi.fn(),
  pickComposerFiles: vi.fn(),
  pickComposerMedia: vi.fn(),
}));
vi.mock("../lib/commandMetadata", () => ({
  makeQueuedMessageMetadata: () => ({
    messageId: "message",
    commandId: "command",
    createdAt: "2026-09-05T00:00:00.000Z",
  }),
}));
vi.mock("../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: vi.fn() }));
vi.mock("./use-remote-environment-registry", () => ({ setPendingConnectionError: vi.fn() }));

import { Alert } from "react-native";
import { useThreadComposerState } from "./use-thread-composer-state";
import {
  installThreadRequestDraftCleanup,
  useSelectedThreadRequests,
} from "./use-selected-thread-requests";
import { appAtomRegistry } from "./atom-registry";
import {
  questionAttachmentDraftKey,
  questionAttachmentPreparationAtom,
} from "./question-attachments";
import { composerDraftsAtom } from "./use-composer-drafts";
import { makeThreadRequestsResolvedAnnouncer } from "@supaterm/client-runtime/state/thread-requests";

beforeEach(() => {
  state.grantedEnvironments = new Set(["primary"]);
  state.permissionsPending = false;
  state.connectionState = "connected";
  state.draft = { text: "Keep my draft", attachments: [], modelSelection: undefined };
  state.freshPending = false;
  state.questionDrafts = {};
  state.thread.latestRun = null;
  state.projection = null;
  state.serverConfig = {
    providers: [{ instanceId: "codex", driver: "codex", enabled: true }],
    environment: { capabilities: {} },
  } as unknown as ServerConfig;
  state.pendingRequests = {
    approvals: [
      {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        createdAt: "2026-09-05T00:00:00.000Z",
        responseCapability: "live",
      },
    ],
    userInputs: [],
  };
  vi.clearAllMocks();
  state.approve.mockResolvedValue(AsyncResult.success(undefined));
  state.answer.mockResolvedValue(AsyncResult.success(undefined));
  state.dismiss.mockResolvedValue(AsyncResult.success(undefined));
  state.feedback.mockResolvedValue(AsyncResult.success({ feedbackId: "feedback" }));
});

describe("mobile task permissions", () => {
  it("locks only the saving queued edit across composer remounts and unlocks it on failure", async () => {
    state.grantedEnvironments.add("secondary");
    const runId = RunId.make("queued");
    const key = "secondary:thread";
    beginQueuedRunEdit(
      key,
      {
        runId,
        messageId: MessageId.make("message"),
        originalText: "Original",
        existingAttachments: [],
      },
      Atom.make([{ id: runId, status: "queued" }]),
    );
    onTestFinished(() => endQueuedRunEdit(key));
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<unknown>();
    state.editQueuedRun.mockImplementationOnce(() => {
      started.resolve();
      return response.promise;
    });
    const composer = useThreadComposerState(NO_SIDE_CHATS);
    composer.onChangeDraftMessage("Edited");
    state.clearDraft.mockClear();
    const saving = composer.onSendMessage();
    await started.promise;
    state.thread.id = "other";
    const other = useThreadComposerState(NO_SIDE_CHATS);
    state.thread.id = "thread";
    const reopened = useThreadComposerState(NO_SIDE_CHATS);
    response.resolve(AsyncResult.fail("rejected"));
    await saving;
    const retry = useThreadComposerState(NO_SIDE_CHATS);

    expect(state.clearDraft).not.toHaveBeenCalled();
    expect(other.isSavingQueuedEdit).toBe(false);
    expect(reopened.isSavingQueuedEdit).toBe(true);
    expect(retry.isSavingQueuedEdit).toBe(false);
    expect(retry.queuedRunEdit?.runId).toBe(runId);
    expect(state.draft.text).toBe("Edited");
  });

  it("consumes an approval reply without queueing a parent message", async () => {
    state.grantedEnvironments.add("secondary");
    const composer = useThreadComposerState();
    const requests = useSelectedThreadRequests();
    const approval = { ...state.pendingRequests.approvals[0]!, supportsFeedback: true };
    const messageId = await composer.onSendMessage(undefined, async (text) =>
      (await sendApprovalFeedback(approval, text, requests.onRespondToApproval))
        ? "responded"
        : false,
    );
    expect(messageId).toBeNull();
    expect(state.approve).toHaveBeenCalledWith({
      environmentId: "secondary",
      input: {
        threadId: "thread",
        requestId: "approval",
        decision: "decline",
        feedback: "Keep my draft",
      },
    });
    expect(state.enqueue).not.toHaveBeenCalled();
    expect(state.clearDraft).toHaveBeenCalledOnce();
  });

  it("keeps a connected read-only task's draft instead of queueing it with another environment's grant", async () => {
    const composer = useThreadComposerState();
    expect(await composer.onSendMessage()).toBeNull();
    expect(state.enqueue).not.toHaveBeenCalled();
    expect(state.clearDraft).not.toHaveBeenCalled();
    composer.onChangeDraftMessage("Edited locally");
    expect(state.draft.text).toBe("Edited locally");
  });

  it("rechecks a retained send callback before clearing or queueing the draft", async () => {
    state.grantedEnvironments.add("secondary");
    const composer = useThreadComposerState();
    state.grantedEnvironments.delete("secondary");
    expect(await composer.onSendMessage()).toBeNull();
    expect(state.clearDraft).not.toHaveBeenCalled();
    expect(state.enqueue).not.toHaveBeenCalled();
    state.grantedEnvironments.add("secondary");
    expect(await composer.onSendMessage()).toBe("message");
    expect(state.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: "secondary",
        threadId: "thread",
        text: "Keep my draft",
      }),
    );
  });

  it("preserves offline queueing without dispatching feedback through the queue action", async () => {
    state.connectionState = "disconnected";
    expect(await useThreadComposerState().onSendMessage()).toBe("message");
    expect(state.enqueue).toHaveBeenCalledTimes(1);
    state.draft.text = "/feedback The agent stopped early.";
    expect(await useThreadComposerState().onSendMessage()).toBeNull();
    expect(state.feedback).not.toHaveBeenCalled();
    expect(state.enqueue).toHaveBeenCalledTimes(1);
    expect(state.clearDraft).toHaveBeenCalledTimes(1);
  });

  it("keeps the offline photo draft until its recording is saved in the outbox", async () => {
    state.connectionState = "disconnected";
    state.draft.text = "";
    state.draft.attachments = [
      {
        type: "image",
        id: "photo",
        name: "photo.png",
        mimeType: "image/png",
        sizeBytes: 5,
        fileUri: "file:///photo.png",
        previewUri: "file:///photo.png",
      },
    ];
    const save = Promise.withResolvers<undefined>();
    state.enqueue.mockReturnValueOnce(save.promise);
    const sent = useThreadComposerState().onSendVoiceMessage({
      uri: "file:///note.m4a",
      durationMs: 1200,
      locale: "en-US",
      destination: null,
      draft: { text: "", selection: { start: 0, end: 0 } },
    });
    expect(state.enqueue).toHaveBeenCalledWith(
      "file:///note.m4a",
      expect.objectContaining({ text: "", attachments: state.draft.attachments }),
      expect.objectContaining({ durationMs: 1200 }),
    );
    expect(state.clearDraft).not.toHaveBeenCalled();
    save.resolve(undefined);
    expect(await sent).toBe("message");
    expect(state.clearDraft).toHaveBeenCalledTimes(1);
  });

  it("queues the whole draft with its recording and where the transcript goes", async () => {
    state.grantedEnvironments.add("secondary");
    const context = { version: 1, records: [] };
    Object.assign(state.draft, { text: "Fix this:", context });
    const draft = { text: "Fix this:", selection: { start: 9, end: 9 } };
    expect(
      await useThreadComposerState().onSendVoiceMessage({
        uri: "file:///note.m4a",
        durationMs: 1200,
        locale: "en-US",
        destination: null,
        draft,
      }),
    ).toBe("message");
    expect(state.enqueue).toHaveBeenCalledWith(
      "file:///note.m4a",
      expect.objectContaining({ text: "Fix this:", context }),
      expect.objectContaining({ draft }),
    );
    expect(state.clearDraft).toHaveBeenCalledOnce();
  });

  it("queues a recording while a flaky connection has not confirmed permissions yet", async () => {
    state.draft.text = "";
    const recording = {
      uri: "file:///note.m4a",
      durationMs: 1200,
      locale: "en-US",
      destination: null,
      draft: { text: "", selection: { start: 0, end: 0 } },
    };
    expect(await useThreadComposerState().onSendVoiceMessage(recording)).toBeNull();
    expect(state.enqueue).not.toHaveBeenCalled();
    state.permissionsPending = true;
    expect(await useThreadComposerState().onSendVoiceMessage(recording)).toBe("message");
    expect(state.enqueue).toHaveBeenCalledOnce();
  });

  it("sends an empty thread's first message to an installed agent when its stored one is missing", async () => {
    state.grantedEnvironments.add("secondary");
    const claude = ProviderInstanceId.make("claudeAgent");
    state.serverConfig = {
      ...state.serverConfig,
      settings: DEFAULT_SERVER_SETTINGS,
      providers: [
        {
          instanceId: ProviderInstanceId.make("codex"),
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          installed: false,
          status: "error",
          auth: { status: "unknown" },
          models: [],
          slashCommands: [],
        },
        {
          instanceId: claude,
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: true,
          installed: true,
          status: "ready",
          auth: { status: "authenticated" },
          models: [{ slug: "claude-opus-4-6", name: "Claude Opus 4.6", isCustom: false }],
          slashCommands: [],
        },
      ],
    } as unknown as ServerConfig;
    expect(await useThreadComposerState().onSendMessage()).toBe("message");
    expect(state.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        modelSelection: expect.objectContaining({ instanceId: claude }),
      }),
    );
  });

  it("queues a goal command with the thread's settings and leaves the draft alone", async () => {
    state.grantedEnvironments.add("secondary");
    state.draft.modelSelection = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-5-5",
    };
    Object.assign(state.draft, { runtimeMode: "approval-required" });
    const composer = useThreadComposerState();
    expect(await composer.onSendCommand("/goal clear")).toBe("message");
    expect(state.enqueue).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        environmentId: "secondary",
        threadId: "thread",
        text: "/goal clear",
        restoreToDraft: false,
        attachments: [],
        modelSelection: state.thread.modelSelection,
        runtimeMode: state.thread.runtimeMode,
      }),
    );
    expect(state.clearDraft).not.toHaveBeenCalled();
    expect(state.draft.text).toBe("Keep my draft");
  });

  it("rechecks the operate grant before queueing a command", async () => {
    state.grantedEnvironments.add("secondary");
    const composer = useThreadComposerState();
    state.grantedEnvironments.delete("secondary");
    expect(await composer.onSendCommand("/goal clear")).toBeNull();
    expect(state.enqueue).not.toHaveBeenCalled();
  });

  it("rechecks the target environment before an approval response", async () => {
    state.grantedEnvironments.add("secondary");
    const requests = useSelectedThreadRequests();
    state.grantedEnvironments.delete("secondary");
    await requests.onRespondToApproval(RuntimeRequestId.make("approval"), "accept");
    expect(state.approve).not.toHaveBeenCalled();
    state.grantedEnvironments.add("secondary");
    await requests.onRespondToApproval(RuntimeRequestId.make("approval"), "accept");
    expect(state.approve).toHaveBeenCalledWith({
      environmentId: "secondary",
      input: { threadId: "thread", requestId: "approval", decision: "accept" },
    });
  });

  it.each([
    ["a typed", "Maybe this shade"],
    ["an image-only", ""],
  ])(
    "moves %s answer's image to the thread draft when an option replaces it, and sends the option alone",
    async (_kind, typed) => {
      state.grantedEnvironments.add("secondary");
      const requestId = RuntimeRequestId.make("input");
      state.pendingRequests = {
        approvals: [],
        userInputs: [
          {
            requestId,
            createdAt: "2026-09-05T00:00:00.000Z",
            responseCapability: "live",
            dismissible: false,
            questions: [state.question],
          },
        ],
      };
      const key = questionAttachmentDraftKey(
        EnvironmentId.make("secondary"),
        ThreadId.make("thread"),
        requestId,
        state.question.id,
      );
      const image: DraftComposerImageAttachment = {
        type: "image",
        id: "shade",
        name: "shade.png",
        mimeType: "image/png",
        sizeBytes: 5,
        previewUri: "file:///shade.png",
        fileUri: "file:///shade.png",
        uploadedAttachmentId: "uploaded-shade",
        uploadEnvironmentId: EnvironmentId.make("secondary"),
      };
      appAtomRegistry.set(composerDraftsAtom, { [key]: { text: "", attachments: [image] } });
      state.appendAttachments.mockReturnValueOnce({ rejected: 0, duplicates: [] });
      state.clearDraft.mockImplementationOnce((draftKey: string) => {
        const { [draftKey]: _cleared, ...drafts } = appAtomRegistry.get(composerDraftsAtom);
        appAtomRegistry.set(composerDraftsAtom, drafts);
      });
      // The mocked draft store serves one draft for every key.
      state.draft.attachments = [image];
      if (typed) {
        useSelectedThreadRequests().onChangeUserInputCustomAnswer(
          requestId,
          state.question.id,
          typed,
        );
      }

      useSelectedThreadRequests().onSelectUserInputOption(requestId, state.question, "TypeScript");

      expect(state.appendAttachments).toHaveBeenCalledWith(
        "secondary:thread",
        [image],
        expect.anything(),
      );
      await useSelectedThreadRequests().onSubmitUserInput();
      expect(state.answer).toHaveBeenCalledWith({
        environmentId: "secondary",
        input: { threadId: "thread", requestId: "input", answers: { language: "TypeScript" } },
      });
    },
  );

  it.each([
    ["the thread draft has no room for it", "Too many attachments", 0],
    ["a two-image batch is still being prepared", "Attachments are not ready", 1],
  ])(
    "does not take an option over an image-only answer while %s",
    async (_reason, alert, preparing) => {
      state.grantedEnvironments.add("secondary");
      const requestId = RuntimeRequestId.make(`refused-${preparing}`);
      state.pendingRequests = {
        approvals: [],
        userInputs: [
          {
            requestId,
            createdAt: "2026-09-05T00:00:00.000Z",
            responseCapability: "live",
            dismissible: false,
            questions: [state.question],
          },
        ],
      };
      const key = questionAttachmentDraftKey(
        EnvironmentId.make("secondary"),
        ThreadId.make("thread"),
        requestId,
        state.question.id,
      );
      const image: DraftComposerImageAttachment = {
        type: "image",
        id: "shade",
        name: "shade.png",
        mimeType: "image/png",
        sizeBytes: 5,
        previewUri: "file:///shade.png",
        fileUri: "file:///shade.png",
        uploadedAttachmentId: "uploaded-shade",
        uploadEnvironmentId: EnvironmentId.make("secondary"),
      };
      const draft = { text: "", attachments: [image] };
      appAtomRegistry.set(composerDraftsAtom, { [key]: draft });
      state.questionDrafts = { [key]: draft };
      state.draft.attachments = [image];
      state.appendAttachments.mockReturnValueOnce({ rejected: 1, duplicates: [] });
      // One paste or picker batch is one preparation, however many images it holds.
      appAtomRegistry.set(questionAttachmentPreparationAtom, preparing ? { [key]: preparing } : {});

      useSelectedThreadRequests().onSelectUserInputOption(requestId, state.question, "TypeScript");

      expect(Alert.alert).toHaveBeenCalledWith(alert);
      expect(state.clearDraft).not.toHaveBeenCalled();
      if (preparing) expect(state.appendAttachments).not.toHaveBeenCalled();
      // The image is still the question's answer, with no option beside it.
      const answer = useSelectedThreadRequests().activePendingUserInputDrafts[state.question.id];
      expect(answer).toMatchObject({ attachmentCount: 1 });
      expect(answer).not.toHaveProperty("selectedOptionValues");
    },
  );

  it.each([
    { closed: "cancelled", status: "cancelled" },
    { closed: "expired", status: "expired" },
    { closed: "dismissed", status: "resolved" },
  ] as const)(
    "returns a typed custom answer to the thread draft when its question is $closed",
    async ({ closed, status }) => {
      const requestId = RuntimeRequestId.make(`unsent-${closed}`);
      const environmentId = EnvironmentId.make("secondary");
      const threadId = ThreadId.make("thread");
      state.draft.text = "";
      state.pendingRequests = {
        approvals: [],
        userInputs: [
          {
            requestId,
            createdAt: "2026-09-05T00:00:00.000Z",
            responseCapability: "live",
            dismissible: false,
            questions: [state.question],
          },
        ],
      };
      const typed = "A long answer I typed but did not send";
      useSelectedThreadRequests().onChangeUserInputCustomAnswer(
        requestId,
        state.question.id,
        typed,
      );

      const uninstall = installThreadRequestDraftCleanup();
      if (closed === "dismissed") {
        state.grantedEnvironments.add(environmentId);
        await useSelectedThreadRequests().onDismissUserInput();
        expect(state.dismiss).toHaveBeenCalledOnce();
      }
      const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
      announce([{ id: requestId, status: "pending" }]);
      announce([{ id: requestId, status }]);
      uninstall();

      expect(state.draft.text).toContain(typed);
    },
  );

  it("keeps answer drafts editable after revocation while blocking their submission", async () => {
    state.pendingRequests = {
      approvals: [],
      userInputs: [
        {
          requestId: RuntimeRequestId.make("input"),
          createdAt: "2026-09-05T00:00:00.000Z",
          responseCapability: "live",
          dismissible: false,
          questions: [state.question],
        },
      ],
    };
    const requestId = RuntimeRequestId.make("input");
    useSelectedThreadRequests().onSelectUserInputOption(requestId, state.question, "TypeScript");
    state.grantedEnvironments.add("secondary");
    const requests = useSelectedThreadRequests();
    expect(requests.activePendingUserInputAnswers).toEqual({ language: "TypeScript" });
    state.grantedEnvironments.delete("secondary");
    await requests.onSubmitUserInput();
    expect(state.answer).not.toHaveBeenCalled();
    expect(useSelectedThreadRequests().activePendingUserInputAnswers).toEqual({
      language: "TypeScript",
    });
    state.grantedEnvironments.add("secondary");
    await requests.onSubmitUserInput();
    expect(state.answer).toHaveBeenCalledWith({
      environmentId: "secondary",
      input: { threadId: "thread", requestId: "input", answers: { language: "TypeScript" } },
    });
  });
});

describe("mobile approval redirect", () => {
  it("sends only after the approvals are declined and the draft is still what the user sent", async () => {
    state.grantedEnvironments.add("secondary");
    const declined = vi.fn(async () => false);
    expect(await useThreadComposerState().onSendMessage(undefined, declined)).toBeNull();
    expect(declined).toHaveBeenCalledTimes(1);
    expect(state.enqueue).not.toHaveBeenCalled();
    expect(state.clearDraft).not.toHaveBeenCalled();

    const editedDuringDecline = async () => {
      state.draft = { ...state.draft, text: "Edited while declining" };
      return true;
    };
    expect(await useThreadComposerState().onSendMessage(undefined, editedDuringDecline)).toBeNull();
    expect(state.enqueue).not.toHaveBeenCalled();
    expect(state.clearDraft).not.toHaveBeenCalled();

    expect(await useThreadComposerState().onSendMessage(undefined, async () => true)).toBe(
      "message",
    );
    expect(state.enqueue).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ text: "Edited while declining" }),
    );
  });
});

describe("mobile handoff submission", () => {
  it("follows project enablement and provider availability for the selected destination", async () => {
    state.grantedEnvironments.add("secondary");
    const instanceId = ProviderInstanceId.make("antigravity");
    const projectId = ProjectId.make(state.thread.projectId);
    const selection = { instanceId, model: "gemini" };
    const provider = {
      instanceId,
      driver: ProviderDriverKind.make("antigravity"),
      enabled: false,
      installed: true,
      auth: { status: "authenticated" as const },
      availability: "available" as "available" | "unavailable",
      models: [{ slug: selection.model }],
    };
    const projectOverride = { enabled: false };
    state.serverConfig = {
      ...state.serverConfig,
      providers: [provider],
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: { [instanceId]: { driver: provider.driver, enabled: false } },
        projectSettingsOverrides: {
          [projectId]: { providerInstances: { [instanceId]: projectOverride } },
        },
      },
    } as unknown as ServerConfig;
    state.draft.modelSelection = selection;
    const source = v2Projection.thread.modelSelection;
    state.projection = {
      ...v2Projection,
      runs: [
        {
          id: RunId.make("source-run"),
          threadId: v2Projection.thread.id,
          ordinal: 1,
          providerInstanceId: source.instanceId,
          modelSelection: source,
          providerThreadId: null,
          userMessageId: MessageId.make("source-message"),
          rootNodeId: null,
          activeAttemptId: null,
          status: "completed",
          requestedAt: v2Now,
          startedAt: v2Now,
          completedAt: v2Now,
          checkpointId: null,
          contextHandoffId: null,
        },
      ],
      visibleTurnItems: [
        {
          position: 0,
          visibility: "local",
          sourceThreadId: v2Projection.thread.id,
          sourceItemId: TurnItemId.make("reply"),
          item: {
            id: TurnItemId.make("reply"),
            threadId: v2Projection.thread.id,
            runId: RunId.make("source-run"),
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            type: "assistant_message",
            messageId: MessageId.make("reply"),
            status: "completed",
            title: null,
            text: "Task started",
            streaming: false,
            startedAt: v2Now,
            completedAt: v2Now,
            updatedAt: v2Now,
          },
        },
      ],
    };

    const disabled = useThreadComposerState();
    expect(await disabled.onSendMessage()).toBeNull();
    expect(state.enqueue).not.toHaveBeenCalled();
    expect(state.clearDraft).not.toHaveBeenCalled();

    projectOverride.enabled = true;
    provider.availability = "unavailable";
    const unavailable = useThreadComposerState();
    expect(await unavailable.onSendMessage()).toBeNull();
    expect(state.enqueue).not.toHaveBeenCalled();
    expect(state.clearDraft).not.toHaveBeenCalled();

    provider.availability = "available";
    const available = useThreadComposerState();
    expect(await available.onSendMessage()).toBe("message");
    expect(state.enqueue).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        modelSelection: selection,
        text: "Keep my draft",
      }),
    );
    expect(state.clearDraft).toHaveBeenCalledTimes(1);
  });
});
