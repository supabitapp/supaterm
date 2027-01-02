import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { DEFAULT_UNIFIED_SETTINGS } from "@supaterm/contracts/settings";
import { threadContextRecord } from "@supaterm/shared/composerContextReferences";
import { createRef, type ComponentProps, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { ChatComposer, type ChatComposerHandle } from "./ChatComposer";
import { buildComposerPromptHistoryEntries } from "./composerPromptHistory";

// The real layer positions itself from the composer's on-screen rect, which a test page lacks.
vi.mock("./ComposerCommandMenuLayer", () => ({
  ComposerCommandMenuLayer: ({ children }: { children: ReactNode }) => children,
  DeferredComposerCommandMenuLayer: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? children : null,
}));

const voice = vi.hoisted(() => ({
  recording: false,
  submit: undefined as (() => void) | undefined,
}));
vi.mock(import("../../speech/useEnvironmentSpeechInput"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    useEnvironmentSpeechInput: (input) => {
      const idle = original.useEnvironmentSpeechInput(input);
      if (!voice.recording) return idle;
      return {
        ...idle,
        available: true,
        state: { ...idle.state, phase: "recording" },
        blocksSubmission: true,
        submitAfterDictation: (submit) => {
          voice.submit = () => submit("");
        },
      };
    },
  };
});
vi.mock(import("../../state/composerQueue"), async (importOriginal) => ({
  ...(await importOriginal()),
  readCanQueueComposerMessage: () => true,
}));

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const THREAD_REF = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("composer-handle-thread"));
const noop = () => {};

function composerProps(
  composerRef: React.RefObject<ChatComposerHandle | null>,
): ComponentProps<typeof ChatComposer> {
  return {
    composerDraftTarget: THREAD_REF,
    onPromptEdit: noop,
    environmentId: ENVIRONMENT_ID,
    canOperateThread: true,
    canQueueMessage: true,
    attachmentUploadsCapabilityKnown: true,
    supportsAttachmentUploads: true,
    supportsQuestionAttachments: false,
    maxFileAttachmentBytes: null,
    indirectUploadRoute: null,
    routeKind: "server",
    routeThreadRef: THREAD_REF,
    draftId: null,
    multipleModelSelections: null,
    supportsMultipleModels: false,
    onMultipleModelSelectionsChange: noop,
    activeThreadId: THREAD_REF.threadId,
    activeThread: undefined,
    activeThreadShell: null,
    activeThreadRuns: [],
    readPromptHistory: () => ({ entries: [], earlier: null }),
    isLocalDraftThread: false,
    forceExpandedOnMobile: false,
    projectSelectionRequired: false,
    phase: "ready",
    deferredSteering: false,
    canInterrupt: false,
    isSendBusy: false,
    canResume: false,
    sendDisabledReason: null,
    isPreparingWorktree: false,
    canSteer: true,
    bannerItems: [],
    environmentUnavailable: null,
    activePendingApproval: null,
    pendingApprovals: [],
    onHeldRequestIdsChange: () => {},
    pendingUserInputs: [],
    activePendingIsResponding: false,
    respondingRequestIds: [],
    runtimeMode: "full-access",
    lockedProvider: null,
    providerStatuses: [],
    providerCatalogKnown: true,
    activeProjectDefaultModelSelection: null,
    activeThreadModelSelection: null,
    activeProjectId: null,
    compactThreadUnavailable: false,
    compactDisabled: true,
    resolvedTheme: "light",
    settings: DEFAULT_UNIFIED_SETTINGS,
    keybindings: [],
    scriptKeybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
    }),
    terminalOpen: false,
    gitCwd: null,
    pullRequestProjectId: null,
    pullRequestRepository: null,
    threadPullRequests: undefined,
    restingControlsHost: null,
    restingControlsHaveLeadingContext: false,
    onRestingControlsVisibilityChange: noop,
    getTimelineScrollableNode: () => null,
    isTimelineAtLogicalEnd: () => true,
    timelineOverflows: false,
    onComposerOverlayHeightChange: noop,
    onRestingChange: noop,
    promptRef: { current: "" },
    composerImagesRef: { current: [] },
    composerFilesRef: { current: [] },
    composerTerminalContextsRef: { current: [] },
    composerRef,
    onPageScrollKeyDown: () => false,
    onPageScrollKeyUp: noop,
    onPageScrollRelease: noop,
    editingQueuedAttachments: null,
    onRemoveEditingQueuedAttachment: noop,
    onEditLatestQueuedMessage: () => false,
    onCancelQueuedMessageEdit: noop,
    onCompactContext: noop,
    onSend: async () => {},
    onPrepareVoiceSend: () => null,
    onSteerNextQueuedMessage: () => false,
    threadOwesWork: () => false,
    onResume: noop,
    onInterrupt: noop,
    onSelectActivePendingUserInputOption: () => true,
    onAdvanceActivePendingUserInput: noop,
    onDismissActivePendingUserInput: noop,
    onPreviousActivePendingUserInputQuestion: noop,
    onChangeActivePendingUserInputCustomAnswer: noop,
    onProviderModelSelect: noop,
    onOpenProviderSetup: noop,
    getModelDisabledReason: () => null,
    handleRuntimeModeChange: noop,
    focusComposer: noop,
    scheduleComposerFocus: noop,
    setThreadError: noop,
    onExpandImage: noop,
    onFileOpen: noop,
  };
}

function readyProvider(
  instanceId: string,
  driver: string,
  model: { slug: string; name: string },
  overrides: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-11-01T00:00:00.000Z",
    models: [{ ...model, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

it("keeps feedback instructions out of the editor while the user describes the problem", async () => {
  const draftId = DraftId.make("feedback");
  const composerRef = createRef<ChatComposerHandle | null>();
  const store = useComposerDraftStore.getState();
  store.setTriagePrompt(draftId, "Read the playbook.");
  await using screen = await render(
    <ChatComposer
      {...composerProps(composerRef)}
      composerDraftTarget={draftId}
      routeKind="draft"
      draftId={draftId}
      isLocalDraftThread
      providerStatuses={[readyProvider("codex", "codex", { slug: "gpt-5.4", name: "GPT-5.4" })]}
    />,
  );
  const hint = screen.getByText(/Please describe your problem with Supaterm/);
  await expect.element(hint).toBeVisible();
  expect(store.getComposerDraft(draftId)?.prompt).toBe("");
  await act(async () => composerRef.current!.focusAtEnd());
  await userEvent.keyboard("The app froze");
  await expect.element(hint).not.toBeInTheDocument();
  expect(store.getComposerDraft(draftId)?.prompt).toBe("The app froze");
});

describe("ChatComposer model mentions", () => {
  it("names a model from the @ menu without switching the thread's model", async () => {
    const composerRef = createRef<ChatComposerHandle | null>();
    const onProviderModelSelect = vi.fn();
    const threadModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
    const threadRef = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("model-mention-thread"));
    await using screen = await render(
      <ChatComposer
        {...composerProps(composerRef)}
        composerDraftTarget={threadRef}
        routeThreadRef={threadRef}
        activeThreadId={threadRef.threadId}
        providerStatuses={[
          readyProvider("codex", "codex", { slug: "gpt-5.4", name: "GPT-5.4" }),
          readyProvider("claudeAgent", "claudeAgent", {
            slug: "claude-opus-4-5",
            name: "Claude Opus 4.5",
          }),
          readyProvider(
            "claudeSignedOut",
            "claudeAgent",
            { slug: "claude-opus-4-1", name: "Claude Opus 4.1" },
            { auth: { status: "unauthenticated" } },
          ),
        ]}
        activeThreadModelSelection={threadModel}
        onProviderModelSelect={onProviderModelSelect}
      />,
    );
    const modelBefore = composerRef.current!.getSendContext().selectedModelSelection;
    expect(modelBefore).toMatchObject(threadModel);

    await act(async () => composerRef.current!.focusAtEnd());
    await userEvent.keyboard("Ask @opus");
    await expect.element(screen.getByRole("option", { name: /Claude Opus 4\.5/ })).toBeVisible();
    expect(screen.getByRole("option", { name: /Claude Opus 4\.1/ }).query()).toBeNull();
    await userEvent.click(screen.getByRole("option", { name: /Claude Opus 4\.5/ }));

    await vi.waitFor(() =>
      expect(
        useComposerDraftStore.getState().getComposerDraft(threadRef)?.referenceContexts,
      ).toMatchObject([
        {
          kind: "model",
          instanceId: "claudeAgent",
          model: "claude-opus-4-5",
          label: "Claude Opus 4.5",
        },
      ]),
    );
    const draft = useComposerDraftStore.getState().getComposerDraft(threadRef)!;
    const [record] = draft.referenceContexts;
    expect(draft.prompt).toBe(
      `Ask [Claude Opus 4.5](supaterm-context://v1/model/${record!.contextId}) `,
    );
    await expect.element(screen.getByLabelText("Model, Claude Opus 4.5")).toBeVisible();
    expect(onProviderModelSelect).not.toHaveBeenCalled();
    expect(composerRef.current!.getSendContext().selectedModelSelection).toEqual(modelBefore);
  });
});

describe("ChatComposer handle", () => {
  it("sends the thread mentions' current records after only the records change", async () => {
    const composerRef = createRef<ChatComposerHandle | null>();
    await using _screen = await render(<ChatComposer {...composerProps(composerRef)} />);
    const mentioned = threadContextRecord(
      scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("mentioned-thread")),
      "Fix the login flow",
    );
    const store = useComposerDraftStore.getState();

    await act(async () =>
      store.addReferenceContexts(THREAD_REF, [mentioned], { appendReference: false }),
    );
    expect(composerRef.current!.getSendContext().referenceContexts).toEqual([mentioned]);

    const renamed = { ...mentioned, title: "Fix the signup flow" };
    await act(async () => store.setReferenceContexts(THREAD_REF, [renamed]));
    expect(composerRef.current!.getSendContext().referenceContexts).toEqual([renamed]);
  });

  it("sends the shown provider's settings to its selected models and no other provider's", async () => {
    const composerRef = createRef<ChatComposerHandle | null>();
    const threadRef = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("multiple-models-thread"));
    const claude = ProviderInstanceId.make("claudeAgent");
    const codex = ProviderInstanceId.make("codex");
    const capabilities = {
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select" as const,
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
        },
      ],
    };
    const opus = {
      slug: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      isCustom: false,
      capabilities,
    };
    const fable = { ...opus, slug: "claude-fable-5-2", name: "Claude Fable 5.2" };
    const high = [{ id: "effort", value: "high" }];
    const store = useComposerDraftStore.getState();
    store.setModelSelection(threadRef, {
      instanceId: codex,
      model: "gpt-6.3-astra",
      options: [{ id: "reasoningEffort", value: "xhigh" }],
    });
    store.setModelSelection(threadRef, { instanceId: claude, model: opus.slug, options: high });
    await using _screen = await render(
      <ChatComposer
        {...composerProps(composerRef)}
        composerDraftTarget={threadRef}
        routeThreadRef={threadRef}
        activeThreadId={threadRef.threadId}
        routeKind="draft"
        supportsMultipleModels
        providerStatuses={[
          readyProvider("claudeAgent", "claudeAgent", opus, { models: [opus, fable] }),
          readyProvider("codex", "codex", { slug: "gpt-6.3-astra", name: "GPT-6.3-Astra" }),
        ]}
        multipleModelSelections={[
          { instanceId: claude, model: opus.slug },
          { instanceId: claude, model: fable.slug },
          { instanceId: codex, model: "gpt-6.3-astra" },
        ]}
      />,
    );

    expect(composerRef.current!.getSendContext().multipleModelSelections).toEqual([
      { instanceId: claude, model: opus.slug, options: high },
      { instanceId: claude, model: fable.slug, options: high },
      { instanceId: codex, model: "gpt-6.3-astra" },
    ]);
  });
});

describe("ChatComposer dictation", () => {
  const approval = (id: string) => ({
    requestId: RuntimeRequestId.make(id),
    requestKind: "command" as const,
    createdAt: "2026-11-01T00:00:00.000Z",
    detail: "rm -rf build",
    responseCapability: "live" as const,
  });

  // `onSend` declines the approvals on screen, so a send that reaches it declines this one.
  it.each([
    { arrives: "during dictation", sends: 0 },
    { arrives: "before Send", sends: 1 },
  ])("sends $sends times when an approval arrives $arrives", async ({ arrives, sends }) => {
    const threadRef = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make(`dictation-${sends}`));
    const pending = approval("approval");
    const onSend = vi.fn(async () => {});
    const composer = (approvals: ReadonlyArray<typeof pending>) => (
      <ChatComposer
        {...props}
        phase="running"
        pendingApprovals={[...approvals]}
        activePendingApproval={approvals[0] ?? null}
      />
    );
    const props = {
      ...composerProps(createRef<ChatComposerHandle | null>()),
      composerDraftTarget: threadRef,
      routeThreadRef: threadRef,
      activeThreadId: threadRef.threadId,
      promptRef: { current: "" },
      providerStatuses: [
        readyProvider("codex", "codex", { slug: "gpt-6.3-astra", name: "GPT-6.3-Astra" }),
      ],
      onSend,
    };
    voice.recording = true;
    voice.submit = undefined;
    try {
      await using screen = await render(composer(arrives === "before Send" ? [pending] : []));
      await userEvent.click(screen.getByRole("button", { name: /send/i }).first());
      expect(voice.submit).toBeDefined();

      voice.recording = false;
      await act(async () =>
        useComposerDraftStore.getState().setPrompt(threadRef, "Use the other approach"),
      );
      await screen.rerender(composer([pending]));
      await act(async () => voice.submit?.());

      expect(onSend).toHaveBeenCalledTimes(sends);
      expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(
        "Use the other approach",
      );
    } finally {
      voice.recording = false;
    }
  });
});

describe("ChatComposer prompt history", () => {
  it("loads earlier pages until ArrowUp reaches a prompt, then keeps recalling from them", async () => {
    const composerRef = createRef<ChatComposerHandle | null>();
    const threadRef = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("prompt-history-thread"));
    const pages = [
      [{ id: "m1", role: "user" as const, text: "first prompt" }],
      [
        { id: "m2", role: "user" as const, text: "second prompt" },
        { id: "a2", role: "assistant" as const, text: "reply" },
      ],
      [{ id: "a3", role: "assistant" as const, text: "latest reply" }],
    ];
    let loaded = 1;
    const load = vi.fn(async () => {
      loaded += 1;
    });
    const readPromptHistory = () => ({
      entries: buildComposerPromptHistoryEntries(pages.slice(-loaded).flat()),
      earlier: loaded < pages.length ? { cursor: `page-${loaded}`, load } : null,
    });
    await using screen = await render(
      <ChatComposer
        {...composerProps(composerRef)}
        composerDraftTarget={threadRef}
        routeThreadRef={threadRef}
        activeThreadId={threadRef.threadId}
        readPromptHistory={readPromptHistory}
      />,
    );
    const editor = screen.getByTestId("composer-editor");

    await act(async () => composerRef.current!.focusAtEnd());
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(editor).toHaveTextContent("second prompt");
    expect(load).toHaveBeenCalledOnce();

    await userEvent.keyboard("{ArrowUp}");
    await expect.element(editor).toHaveTextContent("first prompt");
    expect(load).toHaveBeenCalledTimes(2);

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(editor).toHaveTextContent("second prompt");
  });
});
