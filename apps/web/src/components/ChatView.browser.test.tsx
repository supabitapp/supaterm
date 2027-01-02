import { ProviderThreadId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ProviderThread } from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import * as Schema from "effect/Schema";
import { trackPendingWorkspaceDefault } from "~/lib/newDraftWorkspace";
import { fakeTimers } from "../../test/render";
import { startReferenceDrag } from "./chat/referenceDrag";
import { browserThreadOutboxStorage } from "~/state/threadOutboxStorage";
import * as Effect from "effect/Effect";
import { createMemoryHistory } from "@tanstack/react-router";
import { recordServerClock } from "@supaterm/client-runtime/clock";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@supaterm/client-runtime/environment";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@supaterm/client-runtime/connection";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import {
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  NodeId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  decodeComposerContextFragment,
} from "@supaterm/shared/composerContextClipboard";
import { serializeAssistantCitation } from "@supaterm/shared/assistantCitations";
import { injectHtmlRenderBootstrap } from "@supaterm/shared/htmlRender";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@supaterm/shared/keybindings";
import {
  formatComposerContextReference,
  projectComposerContextForProvider,
} from "@supaterm/shared/composerContextReferences";
import {
  compileResolvedKeybindingsConfig,
  mergeWithDefaultKeybindings,
} from "@supaterm/shared/keybindings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { expect, it, vi } from "vite-plus/test";
import { cdp, commands, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { deriveTimelineWorking } from "~/components/ChatView.logic";
import { environmentCatalog } from "~/connection/catalog";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { isModelPickerOpen } from "~/modelPickerVisibility";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadDetails } from "~/state/threads";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import appCss from "~/index.css?inline";
import { buildMessageContext } from "~/lib/composerContextRecords";
import { useChatPaneStore } from "~/chatPanes/store";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  addPreparingComposerImages,
  removePreparingComposerImages,
} from "~/components/chat/preparingComposerImages";
import { buildAskAboutPullRequestHandoff } from "~/components/pullRequest/pullRequestDetail.logic";
import { writeHandoffToComposer } from "~/components/pullRequest/usePullRequestActions";
import { openThreadPopout, threadPopoutWindow } from "~/threadPopoutStore";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  approvalRequestItem,
  dispatchedCommands,
  emitThreadEvent,
  installFakeEnvironment,
  pushThreadEvent,
  runningRun,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { act, render, stubGlobal } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

/** Accepts every attachment upload without sending its bytes, until disposed. */
function acceptAttachmentUploads(): Disposable {
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // Sending verifies each ready upload still exists on the server.
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]: () => {
      send.mockRestore();
      status.mockRestore();
      mint[Symbol.dispose]();
      verify[Symbol.dispose]();
    },
  };
}

const readComposerDraftPrompt = (threadRef: ScopedThreadRef) =>
  useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt ?? "";
const insertText = (text: string) => cdp().send("Input.insertText", { text });

it("a new draft does not load its reserved thread before the server lists it", async () => {
  using _environment = installFakeEnvironment([]);
  using fetchSpy = vi.spyOn(globalThis, "fetch");
  const draftId = DraftId.make("draft-27443");
  const threadId = ThreadId.make("thread-27443");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, { threadId });

  await using _app = await openApp(`/draft/${draftId}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  // The shell snapshot has arrived once the sidebar lists the project, so the connection is up.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const threadRequests = fetchSpy.mock.calls
    .map(([input]) => String(input instanceof Request ? input.url : input))
    .filter((url) => url.includes(`/api/orchestration/threads/${threadId}/`));
  // A 404 here marks the thread deleted, and the view never loads it once the send creates it.
  expect(threadRequests).toEqual([]);
});

function hostClockAhead(aheadMs: number): Disposable {
  recordServerClock(ENVIRONMENT_ID, {
    serverTimeMs: aheadMs,
    requestedAtMs: 0,
    receivedAtMs: 0,
  });
  return {
    [Symbol.dispose]: () =>
      recordServerClock(ENVIRONMENT_ID, {
        serverTimeMs: undefined,
        requestedAtMs: 0,
        receivedAtMs: 0,
      }),
  };
}

const pendingCommandApproval = (id: RuntimeRequestId, createdAt: string) => ({
  id,
  nodeId: NodeId.make("approvals-node"),
  providerTurnId: null,
  nativeRequestRef: null,
  kind: "command" as const,
  status: "pending" as const,
  responseCapability: {
    type: "live" as const,
    providerSessionId: ProviderSessionId.make("approvals-session"),
  },
  createdAt: DateTime.makeUnsafe(createdAt),
  resolvedAt: null,
});

it("the approve shortcut answers the approval the timeline shows first", async () => {
  const history = threadWithHistory("approvals", 1);
  const runId = history.runs[0]!.id;
  const olderRequest = RuntimeRequestId.make("older-approval");
  const newerRequest = RuntimeRequestId.make("newer-approval");
  // The older request's item is paged out of the loaded history, so it shows below the newer one.
  const thread = {
    ...history,
    items: [
      ...history.items,
      approvalRequestItem(history.id, runId, "newer-approval-item", 2, newerRequest, "pnpm test"),
    ],
    runtimeRequests: [
      pendingCommandApproval(olderRequest, "2026-03-17T19:12:29.000Z"),
      pendingCommandApproval(newerRequest, "2026-03-17T19:12:30.000Z"),
    ],
  };
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    keybindings: mergeWithDefaultKeybindings(
      compileResolvedKeybindingsConfig([{ key: "ctrl+y", command: "thread.approve" }]),
    ),
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const approvals = page.getByRole("group", { name: "Command approval" });
  await expect.element(approvals.nth(1)).toBeVisible();
  expect(approvals.first().element().textContent).toContain("pnpm test");

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Control>}y{/Control}");

  await vi.waitFor(() =>
    expect(
      dispatchedCommands().flatMap((command) =>
        command.type === "runtime-request.respond" ? [[command.requestId, command.decision]] : [],
      ),
    ).toEqual([[newerRequest, "accept"]]),
  );
});

class LaunchRefused extends Schema.TaggedError<LaunchRefused>()("LaunchRefused", {}) {}

function holdRpc<Input>(method: string, end: Effect.Effect<never, Error>) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: Input[] = [];
  const answer = answerRpc(method, (input: Input) => {
    calls.push(input);
    return Effect.promise(() => held).pipe(Effect.andThen(end));
  });
  return {
    calls,
    release,
    [Symbol.dispose]() {
      release();
      answer[Symbol.dispose]();
    },
  };
}

it("a first New worktree send reaches launch while Git status is pending", async () => {
  using _environment = installFakeEnvironment([]);
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [{ name: "main", isDefault: true, current: true, worktreePath: null }],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 1,
    }),
  );
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  using launch = holdRpc<OrchestrationV2ThreadLaunchInput>(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    Effect.fail(new LaunchRefused()),
  );
  const draftId = DraftId.make("draft-git-status-pending");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-git-status-pending"),
      envMode: "worktree",
      workspaceExplicit: true,
    });
  await using _app = await openApp(`/draft/${draftId}`);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  using _hostClock = hostClockAhead(120_000);
  await userEvent.click(editor);
  await insertText("Start without waiting for status");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
  expect(launch.calls[0]?.workspaceStrategy).toMatchObject({ type: "worktree", baseRef: "main" });
  const projectCheck = page.getByText("Check project and base branch", { exact: true }).first();
  await expect.element(projectCheck).toBeVisible();
  const setup = page.getByRole("region", { name: "Worktree setup" });
  await expect.element(setup.getByText("Check out files")).toBeVisible();
  await expect.element(setup.getByText("Start agent")).toBeVisible();
  await expect.element(setup.getByText(/^\d\.\ds$/).first()).toBeVisible();
  await userEvent.click(setup.getByRole("button", { name: /^Check project and base branch/ }));
  await expect.element(setup.getByText("Project", { exact: true })).toBeVisible();
  launch.release();
  await expect.element(projectCheck).not.toBeInTheDocument();
  await vi.waitFor(async () => {
    const queued = (await browserThreadOutboxStorage.load()).find(
      (entry) => entry.payload.input.threadId === "thread-git-status-pending",
    );
    expect(queued?.status).toBe("failed");
    expect(queued?.payload.input.message.text).toBe("Start without waiting for status");
  });
});

it("reports a first send that stopped because the user left, and keeps the draft", async () => {
  using _environment = installFakeEnvironment([]);
  const workspace = Promise.withResolvers<{
    envMode: "local" | "worktree";
    startFromOrigin: boolean;
  }>();
  // A worktree launch waits for the project's layout commands.
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  const draftId = DraftId.make("draft-leave-after-send");
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  const other = threadWithHistory("leave-after-send-other", 1);
  useComposerDraftStore.getState().setProjectDraftThreadId(projectRef, draftId, {
    threadId: ThreadId.make("thread-leave-after-send"),
    envMode: "local",
  });
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [{ name: "main", isDefault: true, current: true, worktreePath: null }],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 1,
    }),
  );
  const launch = vi.fn(() => Effect.fail(new LaunchRefused()));
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, launch);
  await using app = await openApp(`/draft/${draftId}`);
  trackPendingWorkspaceDefault(
    draftId,
    projectRef,
    { envMode: "local", startFromOrigin: false },
    workspace.promise,
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await insertText("send after leaving");
  await userEvent.keyboard("{Enter}");
  await app.router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${other.id}`),
  );
  workspace.resolve({ envMode: "worktree", startFromOrigin: false });
  await expect.element(page.getByText("Message not sent")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Open draft", exact: true }));
  await expect.element(editor).toHaveTextContent("send after leaving");
  expect(launch).not.toHaveBeenCalled();

  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  await expect.element(page.getByText("Message not sent")).not.toBeInTheDocument();
});

it("a waiting send follows Auto balance to another machine, but not a project switch", async () => {
  const other = EnvironmentId.make("environment-render-other");
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: ProjectId.make("project-docs"), title: "docs" }],
    repositoryIdentity: {
      canonicalKey: "github.com/render/render",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/render/render",
      },
    },
  });
  let busy = other;
  let reading: Promise<unknown> = Promise.resolve();
  using _resources = answerRpc(WS_METHODS.serverGetHostResources, (_input, environmentId) =>
    Effect.promise(() => reading).pipe(
      Effect.as({
        sampledAt: 0,
        cpuUtilization: environmentId === busy ? 0.9 : 0.1,
        cpuCount: 8,
        availableMemoryBytes: 8_000,
        totalMemoryBytes: 16_000,
      }),
    ),
  );
  const firstLaunch = Promise.withResolvers<void>();
  const launchedOn: EnvironmentId[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (_input, environmentId) => {
    launchedOn.push(environmentId);
    firstLaunch.resolve();
    return Effect.fail(new LaunchRefused());
  });
  const draftId = DraftId.make("draft-auto-moves");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-auto-moves"),
      environmentSelection: "auto",
      envMode: "local",
      workspaceExplicit: true,
    });
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(async () => {
    await runAtomCommand(appAtomRegistry, environmentCatalog.remove, other);
  });
  await using app = await openApp(`/draft/${draftId}`);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    loadBalancingEnabled: true,
  });
  const connectionId = "bearer:other";
  await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({ environmentId: other, label: "Other", connectionId }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId: other,
        label: "Other",
        httpBaseUrl: "http://other.test",
        wsBaseUrl: "ws://other.test",
      }),
      credential: new BearerConnectionCredential({ token: "token" }),
    }),
  );
  const draft = () => useComposerDraftStore.getState().getDraftSession(draftId);
  await vi.waitFor(() => expect(draft()?.loadBalancedEnvironmentId).toBe(ENVIRONMENT_ID), {
    timeout: 5000,
  });
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await insertText("run where there is room");
  busy = ENVIRONMENT_ID;
  await userEvent.keyboard("{Enter}");
  await firstLaunch.promise;
  expect(launchedOn).toEqual([other]);
  expect(page.getByText("Message not sent").query()).toBeNull();

  using _files = answerRpc(WS_METHODS.projectsReadFile, () =>
    Effect.succeed({
      relativePath: "supaterm.json",
      contents: "",
      byteLength: 0,
      truncated: false,
      exists: false,
    }),
  );
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  const store = useComposerDraftStore.getState();
  const changedNotice = page.getByText(/^Draft changed while preparing this message/);
  for (const wait of ["pick", "base"] as const) {
    const switched = DraftId.make(`draft-project-switch-${wait}`);
    const loaded = Promise.withResolvers<void>();
    store.setProjectDraftThreadId(projectRef, switched, {
      threadId: ThreadId.make(`thread-project-switch-${wait}`),
      envMode: "worktree",
      workspaceExplicit: true,
      environmentSelection: "auto",
      loadBalancedEnvironmentId: ENVIRONMENT_ID,
    });
    // A model picked by hand moves along, so the switch itself is no edit.
    store.setModelSelection(
      switched,
      { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
      { explicit: true },
    );
    const listRefs = vi.fn((_input: never, environmentId: EnvironmentId) =>
      (environmentId === other ? Effect.promise(() => loaded.promise) : Effect.void).pipe(
        Effect.as({ refs: [] }),
      ),
    );
    using _refs = answerRpc(WS_METHODS.vcsListRefs, listRefs);
    if (wait === "pick") reading = loaded.promise;
    await app.router.navigate({ to: "/draft/$draftId", params: { draftId: switched } });
    await expect.element(editor).toHaveTextContent("");
    await userEvent.click(editor);
    await insertText("start in the right place");
    await userEvent.keyboard("{Enter}");
    if (wait === "base")
      await vi.waitFor(() => expect(listRefs).toHaveBeenCalledWith(expect.anything(), other));
    await userEvent.click(page.getByLabelText("Project: render", { exact: true }));
    await userEvent.click(page.getByRole("option", { name: /docs/ }).first());
    await vi.waitFor(() => expect(store.getDraftSession(switched)?.projectId).toBe("project-docs"));
    loaded.resolve();
    // The message was meant for the first project, so nothing may start in the picked one.
    await expect.element(changedNotice).toBeVisible();
    expect(launchedOn).toEqual([other]);
  }
});

it("a queued message sending on one thread leaves the next thread's queue usable in the same pane", async () => {
  const withQueuedRun = (name: string) => {
    const history = threadWithHistory(name, 1);
    const queued = runningRun(history.id, `${name}-queued`, 2, `${name}-queued`);
    return { ...history, runs: [...history.runs, { ...queued, status: "queued" as const }] };
  };
  const first = withQueuedRun("queue-first");
  const second = withQueuedRun("queue-second");
  using _environment = installFakeEnvironment([first, second]);
  using consoleError = vi.spyOn(console, "error");
  await using app = await openApp(`/${ENVIRONMENT_ID}/${second.id}`);
  const open = async (threadId: ThreadId) => {
    await act(() =>
      app.router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId },
      }),
    );
    await expect.element(page.getByText(`Answer 0 for ${threadId}.`)).toBeVisible();
  };
  const sendNow = page.getByRole("button", { name: "Send now" });
  await expect.element(sendNow).toBeEnabled();
  await open(first.id);
  await sendNow.click();
  await expect.element(sendNow).toBeDisabled();

  await open(second.id);
  await expect.element(sendNow).toBeEnabled();
  expect(consoleError.mock.calls.map(([message]) => String(message))).not.toContainEqual(
    expect.stringContaining("Encountered two children with the same key"),
  );
});

it("a stashed prompt ending in a file chip restores with the chip", async () => {
  using _environment = installFakeEnvironment([]);
  const draftId = DraftId.make("draft-28338");
  const drafts = useComposerDraftStore.getState();
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
    threadId: ThreadId.make("thread-28338"),
  });
  drafts.setPrompt(draftId, "Check [package.json](package.json) ");
  await using _app = await openApp(`/draft/${draftId}`);
  const chip = page.getByRole("button", { name: "Preview package.json" });
  await expect.element(chip).toBeVisible();
  // The stash shortcut is a no-op until the shell snapshot lists the project.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor, { position: { x: 4, y: 4 } });
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");
  await expect.element(chip).not.toBeInTheDocument();
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");

  await vi.waitFor(() => expect(editor.element().textContent).toContain("Check"));
  expect(editor.element().textContent).not.toContain("[package.json](package.json)");
  await expect.element(chip).toBeVisible();
});

// regression: #52584 "Ask a question" left the caret before the pull request chip, so `/` opened no menu
it("a draft opened with a pull request chip starts with the caret after the chip", async () => {
  using _environment = installFakeEnvironment([]);
  await using app = await openApp("/");
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  // Mirrors "Ask a question": open a new draft, then write the handoff once navigation resolves.
  const draftId = DraftId.make("draft-52584");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-52584"),
    });
  await act(async () => {
    await app.router.navigate({ to: "/draft/$draftId", params: { draftId } });
    writeHandoffToComposer(
      draftId,
      buildAskAboutPullRequestHandoff({
        number: 7,
        title: "Change README",
        url: "https://github.com/acme/widgets/pull/7",
        headBranch: "feature",
        baseBranch: "main",
        state: "open",
        isDraft: false,
      }),
    );
  });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor.getByRole("button", { name: /#7/ })).toBeVisible();
  await expect.element(editor).toHaveFocus();

  await insertText("/");
  // Typed text belongs after the chip; before it, `/` touches the chip's link and reads as a path.
  await vi.waitFor(() => expect(editor.element().textContent?.trimEnd().endsWith("/")).toBe(true));
});

it("a message sends in browsers without Promise.withResolvers, such as Safari before 17.4", async () => {
  const thread = threadWithHistory("send-old-safari", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await insertText("Hi?");

  const withResolvers = Object.getOwnPropertyDescriptor(Promise, "withResolvers")!;
  using _oldSafari = {
    [Symbol.dispose]: () => Object.defineProperty(Promise, "withResolvers", withResolvers),
  };
  Reflect.deleteProperty(Promise, "withResolvers");
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );
  await expect.element(editor).not.toHaveTextContent("Hi?");
});

it("keeps acknowledged messages visible until their timeline rows arrive", async () => {
  const thread = threadWithHistory("send-before-projection", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const prompts = ["Check the layout", "Check the spacing too"];
  for (const [index, prompt] of prompts.entries()) {
    await userEvent.click(page.getByTestId("composer-editor"));
    await insertText(prompt);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(
        dispatchedCommands().filter((command) => command.type === "message.dispatch"),
      ).toHaveLength(index + 1),
    );
    await vi.waitFor(async () =>
      expect(
        (await browserThreadOutboxStorage.load()).some(
          (entry) => entry.payload.input.threadId === thread.id,
        ),
      ).toBe(false),
    );
  }
  for (const prompt of prompts) await expect.element(page.getByText(prompt)).toBeVisible();
});

it("a send leaves a queued message alone that was opened for an edit before it ended", async () => {
  const history = threadWithHistory("send-during-edit", 1);
  const queuedRun = {
    ...history.runs[0]!,
    id: RunId.make("queued-run"),
    ordinal: 2,
    userMessageId: MessageId.make("queued-user"),
    status: "queued" as const,
    startedAt: null,
    completedAt: null,
  };
  const thread = { ...history, runs: [...history.runs, queuedRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Sent prompt");
  // The send waits for this image, so it clears its draft after the edit opened.
  const image = { id: "image", name: "shot.png", file: new File([PNG], "shot.png"), hidden: false };
  const draftKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  addPreparingComposerImages(draftKey, [image]);
  await userEvent.keyboard("{Enter}");
  await userEvent.click(page.getByLabelText("Edit queued message"));
  // The placeholder of a queued run whose message is not loaded.
  await expect.element(editor).toHaveTextContent("Queued message");
  removePreparingComposerImages(draftKey, new Set([image.id]));
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );

  await expect.element(editor).toHaveTextContent("Queued message");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "queued-run.edit", text: "Queued message" }),
    ),
  );
});

it("Enter on an empty prompt resumes an interrupted thread", async () => {
  const history = threadWithHistory("interrupted", 1);
  const interruptedRun = { ...history.runs[0]!, status: "interrupted" as const };
  const thread = { ...history, runs: [interruptedRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Resume thread" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ manualContinuationOfRunId: interruptedRun.id }),
    ),
  );
});

it("Escape in the empty composer dismisses usage limits before stopping the turn", async () => {
  const history = threadWithHistory("stopping", 1);
  const runningRun = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [runningRun] };
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [
      {
        ...CODEX_PROVIDER,
        usageLimits: {
          checkedAt: "2026-01-01T00:00:00.000Z",
          windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 40 }],
        },
      },
    ],
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await insertText("/usage-limits");
  await userEvent.keyboard("{Enter}");
  const dismissUsage = page.getByRole("button", { name: "Dismiss usage limits" });
  await expect.element(dismissUsage).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(dismissUsage).not.toBeInTheDocument();
  expect(
    dispatchedCommands().some(({ type }) => /^(thread\.stop|run\.interrupt)$/.test(type)),
  ).toBe(false);

  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: expect.stringMatching(/^(thread\.stop|run\.interrupt)$/) }),
    ),
  );
  // The accepted interrupt's events never arrive, so the run stays active, as it does while
  // the provider is still stopping.
  await expect.element(page.getByRole("button", { name: "Stopping" })).toBeDisabled();
});

it("/compact stays in the slash menu while a turn runs, since a typed command queues", async () => {
  const history = threadWithHistory("compact-mid-turn", 2, {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus-4-6",
  });
  using _environment = installFakeEnvironment([history], { providers: [CLAUDE_PROVIDER] });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${history.id}`);
  await expect.element(page.getByText(`Answer 1 for ${history.id}.`)).toBeVisible();
  const compact = page.getByRole("option", { name: /^\/compact/ });

  await userEvent.type(page.getByTestId("composer-editor"), "/compact");
  await expect.element(compact).toBeVisible();

  const running = { ...history.runs[1]!, status: "running" as const, completedAt: null };
  await act(() => emitThreadEvent(history.id, { type: "run.updated", payload: running }));
  await expect.element(page.getByRole("button", { name: "Steer message" })).toBeVisible();
  await expect.element(compact).toBeVisible();
});

it("/fork from the command menu leaves a draft with an image alone, as sending /fork does", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("fork-attachments", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
  await insertText("/fork");
  await userEvent.click(page.getByText("/fork", { exact: true }).last());

  await expect
    .poll(() => dispatchedCommands().filter((command) => command.type === "thread.fork"), {
      timeout: 1_000,
    })
    .toHaveLength(0);
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
});

it("picks the highlighted suggestion by keyboard and pointer, and forgets the highlight when the search changes", async () => {
  const thread = threadWithHistory("file-suggestions", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const answerQuery = Promise.withResolvers<void>();
  using _search = answerRpc(WS_METHODS.projectsSearchEntries, ({ query }: { query: string }) =>
    Effect.promise(async () => {
      if (query) await answerQuery.promise;
      const paths = query ? ["c.ts", "d.ts"] : ["a.ts", "b.ts", "c.ts", "d.ts"];
      return { entries: paths.map((path) => ({ path, kind: "file" })), truncated: false };
    }),
  );
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  // Enter inserts the row the editor names, so it must be the one shown as selected.
  const expectHighlighted = (file: string) =>
    vi.waitFor(() => {
      const named = editor.element().getAttribute("aria-activedescendant");
      const selected = document.querySelectorAll(
        '[data-composer-command-drawer] [role="option"][aria-selected="true"]',
      );
      expect([...selected].map((row) => [row.id, row.textContent])).toEqual([[named, file]]);
    });

  await insertText("@");
  await expectHighlighted("a.ts");
  await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowDown}{ArrowUp}");
  await expectHighlighted("c.ts");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(readComposerDraftPrompt(threadRef)).toBe("[c.ts](c.ts) "));

  await insertText("@");
  await expectHighlighted("a.ts");
  await page.getByRole("option", { name: "c.ts" }).hover();
  await expectHighlighted("c.ts");
  // The old results stay up until the new search answers.
  await insertText("t");
  await expectHighlighted("a.ts");
  await userEvent.keyboard("{Backspace}");
  await expectHighlighted("a.ts");
  await insertText("t");
  answerQuery.resolve();
  await expectHighlighted("c.ts");
  await page.getByRole("option", { name: "d.ts" }).click();
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt(threadRef)).toBe("[c.ts](c.ts) [d.ts](d.ts) "),
  );
});

it("/side in a thread pop-out starts nothing and keeps the draft", async () => {
  const thread = threadWithHistory("side-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    threadPopoutWindowsEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const prompt = "/side what is this?";
  useComposerDraftStore.getState().setPrompt(threadRef, prompt);

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const send = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(button?.disabled).toBe(false);
    return button!;
  });
  send.click();

  // The text once went to the thread as an ordinary message.
  await vi.waitFor(() =>
    expect(`${document.body.textContent}${popout.body.textContent}`).toContain(
      "Side chat not started",
    ),
  );
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(prompt);
});

it("returns focus to the pop-out composer when one of its menus closes", async () => {
  const thread = threadWithHistory("menu-focus-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    threadPopoutWindowsEnabled: true,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popoutWindow = threadPopoutWindow(threadRef)!;
  const popout = popoutWindow.document;
  const trigger = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[aria-label="GPT-5.4"]');
    expect(button).not.toBeNull();
    return button!;
  });
  // The main window keeps focus on its own field while the user works in the pop-out.
  const mainInput = document.body.appendChild(document.createElement("input"));
  using _mainInput = { [Symbol.dispose]: () => mainInput.remove() };
  mainInput.focus();

  await act(async () => {
    trigger.focus();
    trigger.click();
  });
  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
  await act(async () => {
    popout.activeElement?.dispatchEvent(
      new PopoutKeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });

  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  await vi.waitFor(() =>
    expect(popout.activeElement?.getAttribute("contenteditable")).toBe("true"),
  );
});

it("copies selected Markdown and user context chips in a thread pop-out", async () => {
  const baseThread = threadWithHistory("copy-popout", 1);
  const messageContext = buildMessageContext({
    terminalContexts: [
      {
        id: "term-popout-1",
        threadId: baseThread.id,
        createdAt: "2026-01-01T00:00:00.000Z",
        terminalId: "default",
        terminalLabel: "Terminal 1",
        lineStart: 1,
        lineEnd: 2,
        text: "echo popout-context-ok",
      },
    ],
    reviewComments: [],
    previewAnnotations: [],
  })!;
  const terminalRecord = messageContext.records[0]!;
  const userMessageText = `Check ${formatComposerContextReference(terminalRecord)} please`;
  const firstUserItem = baseThread.items[0]!;
  const thread = {
    ...baseThread,
    items: [
      firstUserItem.type === "user_message"
        ? { ...firstUserItem, text: userMessageText, context: messageContext }
        : firstUserItem,
      ...baseThread.items.slice(1),
    ],
  };
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    threadPopoutWindowsEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const answer = `Answer 0 for ${thread.id}.`;
  await expect.element(page.getByText(answer)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const paragraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find((p) => p.textContent === answer);
    expect(match).toBeDefined();
    return match!;
  });
  const range = popout.createRange();
  range.selectNodeContents(paragraph);
  const selection = popout.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const clipboardData = new DataTransfer();
  paragraph.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));

  // The handler once read the main window's selection and left the copy to the browser.
  expect(clipboardData.getData("text/plain")).toBe(answer);

  // Context chips were dropped because the handler read the main window's empty selection.
  window.getSelection()?.removeAllRanges();
  const userParagraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find(
      (p) => p.textContent?.includes("Check") && p.textContent?.includes("please"),
    );
    expect(match).toBeDefined();
    return match!;
  });
  const userRange = popout.createRange();
  userRange.selectNodeContents(userParagraph);
  selection.removeAllRanges();
  selection.addRange(userRange);
  const userClipboardData = new DataTransfer();
  userParagraph.dispatchEvent(
    new ClipboardEvent("copy", {
      bubbles: true,
      cancelable: true,
      clipboardData: userClipboardData,
    }),
  );

  expect(userClipboardData.getData("text/plain")).toBe(userMessageText);
  // Chips are buttons, which the rich text copy drops as controls.
  const pasted = new DOMParser().parseFromString(
    userClipboardData.getData("text/html"),
    "text/html",
  );
  expect(pasted.body.textContent).toBe(`Check ${terminalRecord.label} please`);
  expect(pasted.querySelector("button, svg")).toBeNull();
  expect(
    decodeComposerContextFragment(userClipboardData.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME))
      ?.records,
  ).toEqual([terminalRecord]);
});

it("accepts a suggested prompt when clicking the Tab hint", async () => {
  using _style = appendAppStylesheet();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-desktop-suggestion", 1);
  using _environment = installFakeEnvironment([thread]);
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId: thread.runs[0]!.id, text: "Run the checks" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  await page.viewport(1280, 800);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();
  await expect.element(editor).toHaveTextContent("Run the checks");
});

it("shows and accepts a suggested prompt on touch-only iPad and collapsed phone composers", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-touch-suggestion", 1);
  const runId = thread.runs[0]!.id;
  using _environment = installFakeEnvironment([thread]);
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId, text: "Check the touch composer tests" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  const realMatchMedia = window.matchMedia.bind(window);
  using _touchOnly = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    if (query === "(any-pointer: fine)" || query === "(pointer: coarse)") {
      return {
        matches: query === "(pointer: coarse)",
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }
    return realMatchMedia(query);
  });
  await page.viewport(390, 844);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);

  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  // Collapsed phone composer surfaces the suggestion before expanding.
  await expect
    .element(page.getByRole("button", { name: "Expand composer" }))
    .toHaveTextContent("Check the touch composer tests");
  await page.getByRole("button", { name: "Expand composer" }).click();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  await vi.waitFor(() => expect(editor.element().textContent).toBe(""));

  // At iPad width with no fine pointer, the expanded composer shows and accepts the suggestion.
  await page.viewport(820, 1180);
  await expect.element(page.getByText(/Check the touch composer tests/)).toBeVisible();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
});

it("pastes oversized local files as path chips in full access and keeps the limit error otherwise", async () => {
  const thread = threadWithHistory("oversized-local-paste", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  await insertText("extract this OLD please");
  await userEvent.keyboard(
    "{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
  );

  const archive = new File(["x"], "Fight Night Round 3 (USA).7z", {
    type: "application/x-7z-compressed",
  });
  Object.defineProperty(archive, "size", { value: 51 * 1024 * 1024 });
  const dispatchFilePaste = (files: File[]) => {
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        types: ["Files", "text/plain"],
        files,
        items: files.map((file) => ({
          kind: "file",
          type: file.type,
          getAsFile: () => file,
          webkitGetAsEntry: () => ({ isDirectory: false }),
        })),
        getData: (format: string) =>
          format === "text/plain" ? files.map((file) => file.name).join("\n") : "",
      },
    });
    editor.element().dispatchEvent(event);
  };

  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }

  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: "extract this [Fight Night Round 3 (USA).7z](/tmp/Fight%20Night%20Round%203%20%28USA%29.7z) please",
      }),
    ),
  );

  // Mixed ordinary-file + oversized local paste mid-prompt keeps both chips together at the caret.
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  await userEvent.click(editor);
  await insertText("check this please");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
  const note = new File(["hello"], "note.txt", { type: "text/plain" });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([note, archive]);
    });
  }
  await vi.waitFor(() =>
    expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toMatch(
      /^check this \[note\.txt\]\(supaterm-context:\/\/v1\/file\/[^)]+\) \[Fight Night Round 3 \(USA\)\.7z\]\(\/tmp\/Fight%20Night%20Round%203%20%28USA%29\.7z\) please$/,
    ),
  );
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
  });

  // On a WSL local backend, Windows paths convert before insertion.
  {
    const toLocalBackendPath = vi.fn(async (_backendId: string, windowsPath: string) =>
      windowsPath.replace(/^C:\\Users\\test\\/, "/mnt/c/Users/test/").replaceAll("\\", "/"),
    );
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [{ id: "primary", runningDistro: "Ubuntu" }],
      getPathForFile: (file: File) => `C:\\Users\\test\\${file.name}`,
      toLocalBackendPath,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
    expect(toLocalBackendPath).toHaveBeenCalledWith(
      "primary",
      "C:\\Users\\test\\Fight Night Round 3 (USA).7z",
    );
    await expect
      .element(
        page.getByRole("button", {
          name: "Preview /mnt/c/Users/test/Fight Night Round 3 (USA).7z",
        }),
      )
      .toBeVisible();
  }

  // Outside full access, the same local file still hits the attachment size limit error.
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
    useComposerDraftStore.getState().setRuntimeMode(threadRef, "approval-required");
  });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }
  await expect.element(page.getByText(/exceeds the .* attachment limit\./)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .not.toBeInTheDocument();
});

it("opening the diff keeps the chat in its own window until the user brings it back", async () => {
  const thread = threadWithHistory("thread-panel", 1);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    threadPopoutWindowsEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();

  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const bringBack = page.getByRole("button", { name: "Bring back here" });
  await expect.element(bringBack).toBeVisible();
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await vi.waitFor(() =>
    expect(popout.querySelector("[data-active-tab='true']")?.textContent).toContain("Diff"),
  );
  expect(popout.querySelector('[data-testid="composer-editor"]')).not.toBeNull();

  await userEvent.click(bringBack);
  expect(threadPopoutWindow(threadRef)).toBeUndefined();
  await vi.waitFor(() =>
    expect(document.querySelector("[data-active-tab='true']")).toHaveTextContent("Diff"),
  );
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await act(() => useRightPanelStore.getState().close(threadRef));
});

it("leaves a deleted thread's link when the environment has no other threads", async () => {
  const deleted = { ...threadWithHistory("thread-deleted", 1), deleted: true as const };
  using _environment = installFakeEnvironment([deleted]);
  await page.viewport(1400, 900);
  const deletedPath = `/${ENVIRONMENT_ID}/${deleted.id}`;
  const leftDeletedThread = Promise.withResolvers<string>();
  await using _app = await openApp(deletedPath, ({ history }) => {
    const unsubscribe = history.subscribe(() => {
      if (history.location.pathname === deletedPath) return;
      unsubscribe();
      leftDeletedThread.resolve(history.location.pathname);
    });
  });

  expect(await leftDeletedThread.promise).toBe("/");
});

it("a delegated thread names its source by the environment's current name in both places", async () => {
  // The source was renamed after it delegated, and this client is connected to it.
  const delegated = {
    ...threadWithHistory("thread-delegated", 1),
    linkOrigin: {
      sessionId: "session-source",
      label: "Supaterm · old-name",
      access: "full-access",
    },
    delegatedFrom: {
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make("parent"),
      title: "Parent",
    },
  } as const;
  using _environment = installFakeEnvironment([delegated]);
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${delegated.id}`);

  await expect.element(page.getByText("Subagent of")).toBeVisible();
  await expect
    .element(page.getByText(/^From /), { timeout: 5_000 })
    .toHaveTextContent("From Render scenarios");
});

it("a send saves the prompt and file in the outbox before clearing the draft", async () => {
  const thread = threadWithHistory("thread-56383", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // The upload never finishes, as on a slow link when the page reloads.
  using _send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(() => {});
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(editor);
  const input = document.querySelector<HTMLInputElement>(
    'form[data-chat-composer-form] input[type="file"]',
  );
  const files = new DataTransfer();
  files.items.add(new File(["step 1 took 9s\n"], "build.log", { type: "text/plain" }));
  input!.files = files.files;
  input!.dispatchEvent(new Event("change", { bubbles: true }));
  await expect.element(page.getByText("build.log").first()).toBeVisible();

  await userEvent.click(editor);
  await insertText("Summarise the slowest steps");
  await userEvent.keyboard("{Enter}");
  await expect.element(editor).not.toHaveTextContent("Summarise the slowest steps");
  const queued = (await browserThreadOutboxStorage.load()).find(
    (entry) => entry.payload.input.threadId === thread.id,
  );
  expect(queued?.payload.input.message.text).toContain("Summarise the slowest steps");
  expect(await queued?.payload.localAttachments[0]?.bytes?.text()).toBe("step 1 took 9s\n");
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt ?? "").toBe("");
  if (queued) await browserThreadOutboxStorage.remove(queued.id);
});

// The sidebar takes its width from the stylesheet, which the other tests here leave out.
function appendAppStylesheet(): Disposable {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  return { [Symbol.dispose]: () => style.remove() };
}

// regression: #57058 clicking the open thread's sidebar row again left focus on the row
it("clicking the open thread's sidebar row again keeps the composer ready to type", async () => {
  using _style = appendAppStylesheet();
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("refocus-alpha", 1);
  const beta = threadWithHistory("refocus-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${alpha.id}`);
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  await expect.element(betaRow).toBeVisible();

  await userEvent.click(betaRow);
  await vi.waitFor(() => expect(app.router.state.location.pathname).toContain(beta.id));
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
});

it("F2 right after clicking the open thread's sidebar row still starts its rename", async () => {
  using _style = appendAppStylesheet();
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("rename-alpha", 1);
  const beta = threadWithHistory("rename-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${beta.id}`);
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
  const focusedKeys: string[] = [];
  const recordKey = (event: Event) => {
    if (event instanceof KeyboardEvent) focusedKeys.push(event.key);
  };
  editor.element().addEventListener("keydown", recordKey);
  await userEvent.keyboard("{F2}");
  editor.element().removeEventListener("keydown", recordKey);
  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${betaKey}"] input`)).toHaveFocus(),
  );
  // The focused surface (a terminal, when one has focus) must not also receive the F2.
  expect(focusedKeys).toEqual([]);
});

it("a confirmed sidebar rename shows the new title while the server is saving it", async () => {
  using _style = appendAppStylesheet();
  await page.viewport(1400, 900);
  const thread = threadWithHistory("rename-pending", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "thread.metadata.update",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const threadKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const row = await vi.waitFor(() => {
    const element = document.querySelector<HTMLElement>(
      `[role="button"][data-sidebar-row="${threadKey}"]`,
    );
    expect(element).not.toBeNull();
    return element!;
  });
  await userEvent.click(page.elementLocator(row));
  await userEvent.keyboard("{F2}");
  const input = await vi.waitFor(() => {
    const element = document.querySelector<HTMLInputElement>(
      `[data-sidebar-row="${threadKey}"] input`,
    );
    expect(element).toHaveFocus();
    return element!;
  });
  await userEvent.fill(page.elementLocator(input), "Deployment tasks");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("thread.metadata.update"),
  );

  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${threadKey}"] input`)).toBeNull(),
  );
  expect(document.querySelector(`[data-sidebar-row="${threadKey}"]`)?.textContent).toContain(
    "Deployment tasks",
  );
  expect(document.querySelector(`[data-sidebar-row="${threadKey}"]`)?.textContent).not.toContain(
    thread.title,
  );
});

it("a model picked for an existing thread reaches the server before any message is sent", async () => {
  const stored = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  const thread = { ...threadWithHistory("thread-model-pick", 1), modelSelection: stored };
  const aliasThread = {
    ...threadWithHistory("thread-model-alias", 1),
    modelSelection: { ...stored, model: "gpt-5-codex" },
  };
  using _environment = installFakeEnvironment([thread, aliasThread], { acceptCommands: true });
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("Answer 0 for thread-model-pick.")).toBeVisible();

  const modelSets = () =>
    dispatchedCommands().filter((command) => command.type === "thread.model-selection.set");

  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.5/ }).click();
  await vi.waitFor(() =>
    expect(modelSets()).toEqual([
      expect.objectContaining({
        threadId: thread.id,
        modelSelection: { instanceId: "codex", model: "gpt-5.5" },
      }),
    ]),
  );

  // A thread stored under an alias keeps its options when its canonical model is picked.
  await userEvent.keyboard("{Escape}");
  await app.router.navigate({ href: `/${ENVIRONMENT_ID}/${aliasThread.id}` });
  await expect.element(page.getByText("Answer 0 for thread-model-alias.")).toBeVisible();
  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.4/ }).click();
  await vi.waitFor(() =>
    expect(modelSets().at(-1)).toEqual(
      expect.objectContaining({ threadId: aliasThread.id, modelSelection: stored }),
    ),
  );
});

function coldClaudeThread(threadId = "thread-claude") {
  const thread = threadWithHistory(threadId, 3, {
    instanceId: ProviderInstanceId.make(CLAUDE_PROVIDER.instanceId),
    model: "claude-opus-4-6",
  });
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make("provider-thread-claude"),
    driver: ProviderDriverKind.make("claudeAgent"),
    providerInstanceId: ProviderInstanceId.make(CLAUDE_PROVIDER.instanceId),
    providerSessionId: null,
    appThreadId: thread.id,
    ownerNodeId: null,
    nativeThreadRef: {
      driver: ProviderDriverKind.make("claudeAgent"),
      nativeId: "native-claude",
      strength: "strong",
    },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 3,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 250_000, maxTokens: 1_000_000 },
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
  return { ...thread, providerThreads: [providerThread] };
}

it("the context meter drops Claude's limit when Codex is picked, before any message is sent", async () => {
  const thread = coldClaudeThread("thread-context-meter");
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
  });
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`, () =>
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      threadDetailsItems: { context: true },
    }),
  );
  const toggleDetails = page.getByRole("button", { name: "Toggle thread details panel" });
  await toggleDetails.click();
  const claudeContext = page.getByLabelText(/^Context: 25% used/);
  await expect.element(claudeContext).toBeVisible();

  await page.getByRole("button", { name: "Claude Opus 4.6", exact: true }).click();
  await userEvent.type(page.getByPlaceholder("Search models…"), "GPT-5.4");
  await page.getByRole("option", { name: "GPT-5.4", exact: false }).click();
  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
  // Using the picker dismissed the details popover.
  await userEvent.keyboard("{Escape}");
  await expect.element(toggleDetails).toHaveAttribute("aria-pressed", "false");
  await toggleDetails.click();
  await expect.element(page.getByText("Choose what to show", { exact: true })).toBeVisible();
  await expect.element(claudeContext).not.toBeInTheDocument();
});

async function openBootstrapThread(codex: Record<string, unknown>) {
  const thread = { ...threadWithHistory("thread-bootstrap", 0), title: "New thread" };
  await using stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([thread], { providers: [codex, CLAUDE_PROVIDER], acceptCommands: true }),
  );
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  return stack.move();
}

// `supaterm` in a folder makes one empty thread there on Codex, whether or not Codex is installed.
it("the empty thread the server made on Codex uses the agent that is set up", async () => {
  await using _app = await openBootstrapThread({
    ...CODEX_PROVIDER,
    installed: false,
    version: null,
    status: "error",
    auth: { status: "unknown" },
    message: "Codex CLI (`codex`) is not installed or not on PATH.",
    setup: { canAuthenticate: true, canInstall: true },
  });

  await expect.element(page.getByRole("button", { name: /Opus 4\.6/ })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "GPT-5.4", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText(/Codex is not set up/)).not.toBeInTheDocument();

  // The first message goes to the agent the composer shows.
  const editor = page.getByTestId("composer-editor");
  // The send needs the project, which arrives with the shell snapshot.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("hello{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        modelSelection: expect.objectContaining({ instanceId: CLAUDE_PROVIDER.instanceId }),
      }),
    ),
  );
});

it("keeps Codex while it is still being checked", async () => {
  // The first status before a check reads as not installed, but is not known yet.
  await using _app = await openBootstrapThread({
    ...CODEX_PROVIDER,
    installed: false,
    version: null,
    status: "warning",
    auth: { status: "unknown" },
  });

  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
});

// ChatView calls this once per render, so its calls count the screen's renders.
vi.mock(import("~/components/ChatView.logic"), async (original) => {
  const logic = await original();
  return { ...logic, deriveTimelineWorking: vi.fn(logic.deriveTimelineWorking) };
});

it("a tool call's start and finish reach the timeline without rendering the chat screen", async () => {
  const history = threadWithHistory("tools", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = {
    ...history,
    runs: [run],
    pendingBackgroundTasks: [
      {
        kind: "monitor" as const,
        taskId: "pull-request-watch:github.com/example/repo#1",
        description: "Watching pull request #1",
      },
    ],
  };
  using _environment = installFakeEnvironment([thread]);
  using _stylesheet = appendAppStylesheet();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await expect.element(page.getByText(/Watching pull request #1/)).toBeVisible();
  const command = (id: string, ordinal: number, status: "running" | "completed") =>
    pushThreadEvent({
      id: EventId.make(`event-${id}-${status}`),
      type: "turn-item.updated",
      threadId: thread.id,
      occurredAt: thread.items[0]!.updatedAt,
      payload: {
        ...thread.items[0]!,
        id: TurnItemId.make(id),
        ordinal,
        status,
        completedAt: status === "completed" ? thread.items[0]!.updatedAt : null,
        type: "command_execution",
        input: id === "warm-up" ? "pwd" : `ls ${id}`,
        output: "",
        exitCode: status === "completed" ? 0 : null,
      } as never,
    } as never);

  const delivered = () =>
    appAtomRegistry
      .get(
        environmentThreadDetails.quietVisibleTurnItemsAtom(
          scopeThreadRef(ENVIRONMENT_ID, thread.id),
        ),
      )
      .map((row) => [row.item.id, row.item.status]);
  // The first tool row releases what the open thread still holds; the count starts after it.
  command("warm-up", 2, "running");
  command("warm-up", 2, "completed");
  await vi.waitFor(() => expect(delivered()).toContainEqual(["warm-up", "completed"]));
  const renders = vi.mocked(deriveTimelineWorking);
  renders.mockClear();

  for (const [index, id] of ["first", "second"].entries()) {
    command(id, index + 3, "running");
    command(id, index + 3, "completed");
  }
  await vi.waitFor(() => expect(delivered()).toContainEqual(["second", "completed"]));
  await expect.element(page.getByText("Ran ls")).toBeVisible();
  expect(renders, "ChatView rendered for a tool status change").not.toHaveBeenCalled();
});

it("drops a link on the answer into the saved caret once and keeps its URL in the draft", async () => {
  await page.viewport(1280, 820);
  using _style = appendAppStylesheet();
  const base = threadWithHistory("reference", 1);
  const url = "https://example.org/guide?view=all#install";
  const thread = {
    ...base,
    items: base.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: `Read the [setup guide](${url}) before continuing.` }
        : item,
    ),
  };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _drag = { [Symbol.dispose]: startReferenceDrag(document) };
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("See here{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
  const source = page.getByRole("link", { name: "setup guide" }).element();
  const dataTransfer = new DataTransfer();
  const drag = (element: Element, name: string) =>
    element.dispatchEvent(new DragEvent(name, { bubbles: true, cancelable: true, dataTransfer }));
  const body = source.closest("p")!;
  dataTransfer.setData("text/plain", "unrelated");
  expect(drag(body, "dragover")).toBe(true);
  drag(source, "dragstart");
  expect(drag(body, "dragover")).toBe(false);
  expect(drag(body, "drop")).toBe(false);
  drag(source, "dragend");
  expect(drag(body, "dragover")).toBe(true);
  await expect.element(editor).toHaveTextContent("See setup guide here");
  const key = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const draft = () => useComposerDraftStore.getState().draftsByThreadKey[key];
  await vi.waitFor(() =>
    expect(draft()?.reviewComments.map((comment) => comment.text)).toEqual([url]),
  );
  const sent = () => dispatchedCommands().find((command) => command.type === "message.dispatch");
  expect(sent()).toBeUndefined();
  await userEvent.keyboard("{Enter}");
  const message = await vi.waitFor(() => {
    const command = sent();
    expect(command?.context?.records).toHaveLength(1);
    return command!;
  });
  const projected = projectComposerContextForProvider({
    text: message.text,
    records: message.context!.records,
  });
  expect(projected).toContain(`url: ${url}`);
  expect(projected).not.toContain("file: example.org");
});

// regression: #65493
it("opening the sidebar sheet with its shortcut closes the composer model picker", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-65493", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(700, 800);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const trigger = document.querySelector<HTMLElement>("[data-chat-provider-model-picker]");
  if (!trigger) throw new Error("composer model picker trigger missing");
  const search = page.getByPlaceholder("Search models…");
  const beforeFocus = document.activeElement;
  await userEvent.hover(trigger);
  await expect.element(search).toBeInTheDocument();
  await expect.element(search).not.toBeVisible();
  expect(isModelPickerOpen()).toBe(false);
  expect(document.activeElement).toBe(beforeFocus);
  const preparedInput = search.element();
  await commands.pointerDown();
  try {
    await expect.element(search).toBeVisible();
    expect(search.element()).toBe(preparedInput);
    // In a short window the menu can open under the mouse before release.
    await page.getByRole("option").first().hover({ force: true });
  } finally {
    await commands.pointerUp();
  }
  await expect.element(search).toHaveFocus();

  await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(document.querySelector('[data-mobile="true"][data-open]')).not.toBeNull(),
  );
  await expect.element(search).not.toBeInTheDocument();
});

it("offers Cite after a touch long press and follows selection handle changes", async () => {
  await page.viewport(1100, 780);
  const thread = threadWithHistory("touch-selection", 1);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const answer = page.getByText("Answer 0 for touch-selection.");
  await expect.element(answer).toBeVisible();
  const reply = answer.element();
  const selection = window.getSelection()!;
  const touch = { pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true };
  reply.dispatchEvent(new PointerEvent("pointerdown", touch));
  selection.setBaseAndExtent(reply.firstChild!, 0, reply.firstChild!, 6);
  const menu = new PointerEvent("contextmenu", touch);
  reply.dispatchEvent(menu);
  reply.dispatchEvent(new PointerEvent("pointercancel", touch));
  // Android Chrome shows its Copy bar only when the page leaves this event alone.
  expect(menu.defaultPrevented).toBe(false);
  const cite = page.getByRole("button", { name: "Quote", exact: true });
  await expect.element(cite).toBeVisible();

  // Chromium moves the selection handles without delivering mouseup.
  const changed = new Promise<void>((resolve) => {
    document.addEventListener("selectionchange", () => resolve(), { once: true });
  });
  selection.extend(reply.firstChild!, 12);
  await changed;
  // Android Chrome sends another contextmenu when the handle is let go.
  reply.dispatchEvent(new PointerEvent("contextmenu", { bubbles: true, cancelable: true }));
  await expect.element(cite).toBeVisible();
  await userEvent.click(cite);
  await expect.element(page.getByLabelText("Comment on selected text")).toHaveFocus();
  await expect.element(page.getByText("Answer 0 for", { exact: true })).toBeVisible();
});

it("the Cite shortcut quotes HTML preview text when the last input in the chat was a click", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("cite-preview", 1);
  const reply = thread.items[1]!;
  const html =
    injectHtmlRenderBootstrap(`<!doctype html><html><body style="margin:0;font:20px sans-serif"><span>Revenue</span><script>
    parent.postMessage({ loaded: true }, "*");
    addEventListener("message", ({ data }) => {
      if (data.params?.shortcuts?.some(({ key }) => key === "u")) parent.postMessage({ canCite: true }, "*");
    });
  </script></body></html>`);
  using _asset = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({
      // The open comment swallows the query the app adds to the URL.
      relativeUrl: `data:text/html,${encodeURIComponent(`${html}<!--`)}`,
      expiresAt: Number.MAX_SAFE_INTEGER,
    }),
  );
  using _environment = installFakeEnvironment(
    [
      {
        ...thread,
        items: [
          thread.items[0]!,
          {
            id: TurnItemId.make("cite-preview-render"),
            threadId: thread.id,
            runId: reply.runId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "completed",
            title: null,
            startedAt: reply.startedAt,
            completedAt: reply.completedAt,
            updatedAt: reply.updatedAt,
            type: "dynamic_tool",
            toolName: "mcp__supaterm__html_render",
            input: { title: "Chart", height: 200 },
            output: {
              structuredContent: {
                htmlRender: { attachmentId: "cite-preview.html", title: "Chart", height: 200 },
              },
              content: [],
            },
          },
          { ...reply, ordinal: 2 },
        ],
      },
    ],
    {
      keybindings: [
        ...DEFAULT_RESOLVED_KEYBINDINGS,
        {
          command: "chat.citeSelection",
          shortcut: {
            key: "u",
            ctrlKey: true,
            shiftKey: true,
            altKey: false,
            metaKey: false,
            modKey: false,
          },
        },
      ],
    },
  );
  let loaded = false;
  let canCite = false;
  const listener = new AbortController();
  using _listener = { [Symbol.dispose]: () => listener.abort() };
  window.addEventListener(
    "message",
    ({ data }) => {
      loaded ||= data?.loaded === true;
      canCite ||= data?.canCite === true;
    },
    { signal: listener.signal },
  );
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const chart = page.getByTitle("Chart");
  await expect.element(chart).toBeInTheDocument();
  // The frame loads lazily, once it is on screen.
  chart.element().scrollIntoView();
  await vi.waitFor(() => expect(loaded).toBe(true));
  await userEvent.click(page.getByText("ran the tests"));
  await userEvent.dblClick(chart, { position: { x: 20, y: 10 } });
  await expect.element(page.getByRole("button", { name: "Quote", exact: true })).toBeVisible();
  await vi.waitFor(() => expect(canCite).toBe(true));

  const windowFocused = new Promise((resolve) =>
    window.addEventListener("focus", resolve, { once: true }),
  );
  const chord = { modifiers: 10, key: "U", code: "KeyU", windowsVirtualKeyCode: 85 };
  {
    using _timers = fakeTimers();
    await cdp().send("Input.dispatchKeyEvent", { ...chord, type: "rawKeyDown" });
    await windowFocused;
    // ChatView refocuses the composer two frames after window focus.
    await act(() => {
      vi.advanceTimersToNextFrame();
      vi.advanceTimersToNextFrame();
    });
    await cdp().send("Input.dispatchKeyEvent", { ...chord, type: "keyUp" });
  }

  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Revenue");
  // regression: #67468
  await expect.element(page.getByPlaceholder("Add an optional comment...")).toBeVisible();
});

it("keeps a side chat with an unsent draft when closing its pane", async () => {
  await page.viewport(1800, 900);
  const parent = threadWithHistory("parent-draft", 1);
  const sideChat = threadWithHistory("side-draft", 1);
  const parentRef = scopeThreadRef(ENVIRONMENT_ID, parent.id);
  const sideChatRef = scopeThreadRef(ENVIRONMENT_ID, sideChat.id);
  using _environment = installFakeEnvironment([parent, sideChat], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${parent.id}`);
  await expect.element(page.getByText(`Answer 0 for ${parent.id}.`)).toBeVisible();
  const workspace = { width: 1800, height: 900 };
  const panes = useChatPaneStore.getState();
  await act(() =>
    panes.openSideChat(
      {
        parent: { kind: "server", threadRef: parentRef },
        sideChat: { kind: "server", threadRef: sideChatRef },
        open: "child",
      },
      workspace,
    ),
  );
  const editor = page.getByRole("textbox", { name: `Message ${sideChat.title}`, exact: true });
  await userEvent.click(editor);
  await insertText("unfinished notes");
  await vi.waitFor(() => expect(readComposerDraftPrompt(sideChatRef)).toBe("unfinished notes"));
  await act(() => panes.close(useChatPaneStore.getState().layout!.focusedPaneId));
  await expect.element(editor).not.toBeInTheDocument();
  expect(dispatchedCommands().map((command) => command.type)).not.toContain("thread.delete");
  await act(() => panes.reopenClosed(workspace));
  await expect.element(editor).toHaveTextContent("unfinished notes");
});

it("a quote a fork inherited from a side chat opens on the reply in the fork", async () => {
  await page.viewport(1400, 900);
  const parent = threadWithHistory("parent-quoted", 1);
  const history = threadWithHistory("side-quoted", 2);
  const quote = serializeAssistantCitation({
    version: 1,
    environmentId: ENVIRONMENT_ID,
    threadId: history.id,
    messageId: MessageId.make("side-quoted-assistant-0"),
    text: "Answer 0",
    start: 0,
    end: 8,
    prefix: "",
    suffix: " for side-quoted.",
  });
  const sideChat = {
    ...history,
    sideChatOf: parent.id,
    items: history.items.map((item) =>
      item.id === "side-quoted-user-1" && item.type === "user_message"
        ? { ...item, text: `${quote} Explain this part` }
        : item,
    ),
  };
  const fork = { ...threadWithHistory("fork-quoted", 0), items: sideChat.items };
  using _environment = installFakeEnvironment([parent, sideChat, fork]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${fork.id}`);

  await userEvent.click(page.getByRole("link", { name: "View cited assistant text: Answer 0" }));

  await vi.waitFor(() => expect(app.router.state.location.hash).toContain("assistant-citation="));
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${fork.id}`);
  await vi.waitFor(() =>
    expect(document.querySelector("[data-citation-highlighted]")?.textContent).toContain(
      "Answer 0 for side-quoted.",
    ),
  );
});

it("a captain's chat hides its work, takes its threads' approvals and opens them beside it", async () => {
  await page.viewport(1800, 900);
  const history = threadWithHistory("captain-main", 1);
  const [prompt, reply] = history.items;
  const captain = {
    ...history,
    shell: { captain: { promotedAt: "2026-03-01T00:00:00.000Z" } },
    items: [
      prompt!,
      reply!,
      {
        id: TurnItemId.make("captain-main-message"),
        threadId: history.id,
        runId: reply!.runId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "completed" as const,
        title: null,
        startedAt: reply!.startedAt,
        completedAt: reply!.completedAt,
        updatedAt: reply!.updatedAt,
        type: "dynamic_tool" as const,
        toolName: "mcp__supaterm__message_user",
        input: {},
        output: { sentMessage: "Both fixes are merged." },
      },
    ],
  };
  const approvalId = RuntimeRequestId.make("captain-worker-approval");
  const approval = pendingCommandApproval(approvalId, "2026-03-17T19:12:29.000Z");
  const worker = {
    ...threadWithHistory("captain-worker", 1),
    runtimeRequests: [approval],
    shell: {
      status: "waiting" as const,
      activityRunStatus: "waiting" as const,
      pendingRuntimeRequest: {
        id: approvalId,
        kind: "command" as const,
        createdAt: approval.createdAt,
      },
      lineage: {
        rootThreadId: captain.id,
        parentThreadId: captain.id,
        relationshipToParent: "subagent" as const,
      },
    },
  };
  const captainRef = scopeThreadRef(ENVIRONMENT_ID, captain.id);
  using _environment = installFakeEnvironment([captain, worker], { acceptCommands: true });
  await using app = await openApp(`/${ENVIRONMENT_ID}/${captain.id}`);
  const sent = page.getByText("Both fixes are merged.");
  const work = page.getByText(`Answer 0 for ${captain.id}.`);
  await expect.element(sent).toBeVisible();
  await expect.element(work).not.toBeInTheDocument();

  const request = page.getByRole("region", { name: `${worker.title} needs you` });
  await expect.element(request.getByText("Needs approval")).toBeVisible();
  // The card says it, so the line below the chat does not repeat it.
  const conversation = page.getByRole("region", { name: "Conversation" });
  await expect.element(conversation.getByText("1 thread needs you")).not.toBeInTheDocument();
  await userEvent.click(request.getByRole("button", { name: "Approve", exact: true }));
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "runtime-request.respond",
        threadId: worker.id,
        requestId: approvalId,
        decision: "accept",
      }),
    ),
  );

  await userEvent.click(page.getByRole("button", { name: "Toggle thread details panel" }));
  await userEvent.click(page.getByRole("button", { name: "Show captain activity" }));
  await expect.element(work).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Hide captain activity" }));
  await expect.element(work).not.toBeInTheDocument();

  await userEvent.click(request.getByRole("button", { name: worker.title }));
  await expect.element(page.getByText(`Answer 0 for ${worker.id}.`)).toBeVisible();
  await expect.element(sent).toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${worker.id}`);

  await userEvent.click(page.getByRole("button", { name: "Ask the captain" }));
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${captain.id}`),
  );
  expect(
    useComposerDraftStore.getState().getComposerDraft(captainRef)?.referenceContexts,
  ).toMatchObject([{ kind: "thread", threadId: worker.id }]);
  await expect.element(page.getByText(`Answer 0 for ${worker.id}.`)).toBeVisible();
});
