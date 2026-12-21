import {
  GUEST_COMMAND_OUTPUT_ROUTE,
  GUEST_HISTORY_ROUTE,
  GUEST_RENDER_ROUTE,
  GuestId,
  GuestShareId,
  GuestStreamEvent,
  MessageId,
  NodeId,
  OrchestrationV2ThreadHistoryPage,
  ProviderDriverKind,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  TurnItemId,
  type GuestShareView,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { GuestPage } from "./GuestPage";

const SHARE_ID = "share-1";
const encodeEvent = Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(GuestStreamEvent)));
const encodeHistoryPage = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage)),
);

const fixture = makeThreadProjectionFixture();
const threadId = fixture.thread.id;
const started = DateTime.makeUnsafe("2026-10-23T10:00:00.000Z");
const finished = DateTime.makeUnsafe("2026-10-23T10:00:05.000Z");

const run = (id: string, ordinal: number, status: OrchestrationV2Run["status"]) =>
  ({
    id: RunId.make(id),
    threadId,
    ordinal,
    providerInstanceId: fixture.thread.providerInstanceId,
    modelSelection: fixture.thread.modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`user-${id}`),
    rootNodeId: null,
    activeAttemptId: null,
    status,
    requestedAt: started,
    startedAt: started,
    completedAt: status === "running" ? null : finished,
    checkpointId: null,
    contextHandoffId: null,
  }) satisfies OrchestrationV2Run;

const itemBase = (id: string, ordinal: number, runId = "run-1") => ({
  id: TurnItemId.make(id),
  threadId,
  runId: RunId.make(runId),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: started,
  completedAt: finished,
  updatedAt: finished,
});

const reply = (id: string, ordinal: number, text: string, runId?: string) =>
  ({
    ...itemBase(id, ordinal, runId),
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming: false,
  }) satisfies OrchestrationV2TurnItem;

const items: ReadonlyArray<OrchestrationV2TurnItem> = [
  {
    ...itemBase("user", 0),
    type: "user_message",
    createdBy: "user",
    creationSource: "web",
    messageId: MessageId.make("user"),
    inputIntent: "turn_start",
    text: "Run the checks",
    attachments: [],
  },
  // As the owner's stream sends it: the output loads when the row expands.
  {
    ...itemBase("command", 1),
    type: "command_execution",
    input: "vp run check:changed",
    outputOmitted: true,
    exitCode: 0,
  },
  {
    ...itemBase("visual", 2),
    type: "dynamic_tool",
    toolName: "mcp__supaterm__html_render",
    input: null,
    output: { htmlRender: { attachmentId: "thread-a-1", title: "Chart", height: 200 } },
  },
  reply("reply", 3, "All checks pass."),
  // Supaterm sends this itself when a usage limit resets.
  {
    ...itemBase("resume", 4),
    type: "user_message",
    createdBy: "agent",
    creationSource: "server",
    messageId: MessageId.make("resume"),
    inputIntent: "turn_start",
    text: "Continue where you left off.",
    attachments: [],
  },
];

const view: GuestShareView = {
  shareId: GuestShareId.make(SHARE_ID),
  title: "Fix login",
  guest: { id: GuestId.make("guest:sam"), name: "Sam" },
  permission: "suggest",
  messages: [],
  model: { driver: ProviderDriverKind.make("codex"), name: "GPT-5.4", shortName: "5.4" },
};

/** What the agent waits on, and whether the link lets its guest answer. */
interface Waiting extends Pick<OrchestrationV2ThreadProjection, "nodes" | "runtimeRequests"> {
  readonly access: GuestShareView["permission"];
}

/** The stream's opening, as the server sends it: the share, then the owner's snapshot. */
const opening = (
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  historyCursor?: string,
  { access, ...waiting }: Waiting = { access: "suggest", nodes: [], runtimeRequests: [] },
): ReadonlyArray<GuestStreamEvent> => [
  {
    type: "view",
    view: {
      ...view,
      permission: access,
      ...(access === "send" ? { sendUntil: "9999-01-01T00:00:00.000Z" } : {}),
    },
  },
  {
    type: "thread",
    item: {
      kind: "snapshot",
      snapshotSequence: 1,
      ...(historyCursor === undefined ? {} : { historyCursor, hasMoreHistory: true }),
      projection: {
        ...fixture,
        ...waiting,
        runs,
        turnItems,
        visibleTurnItems: turnItems.map((item, position) => ({
          position,
          visibility: "local",
          sourceThreadId: threadId,
          sourceItemId: item.id,
          item,
        })),
      },
    },
  },
];

const node = (id: string, kind: OrchestrationV2ExecutionNode["kind"], parent: string | null) =>
  ({
    id: NodeId.make(id),
    threadId,
    runId: RunId.make("run-1"),
    parentNodeId: parent === null ? null : NodeId.make(parent),
    rootNodeId: NodeId.make("turn"),
    kind,
    status: "running",
    countsForRun: true,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
    startedAt: started,
    completedAt: null,
  }) satisfies OrchestrationV2ExecutionNode;

type RuntimeRequest = OrchestrationV2ThreadProjection["runtimeRequests"][number];

const pendingRequest = (id: string, kind: RuntimeRequest["kind"], nodeId: string) =>
  ({
    id: RuntimeRequestId.make(id),
    nodeId: NodeId.make(nodeId),
    providerTurnId: null,
    nativeRequestRef: {
      driver: ProviderDriverKind.make("codex"),
      nativeId: id,
      strength: "strong",
    },
    kind,
    status: "pending",
    responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("session") },
    createdAt: started,
    resolvedAt: null,
  }) satisfies RuntimeRequest;

const approvalItem = (requestId: string, ordinal: number, prompt: string) =>
  ({
    ...itemBase(requestId, ordinal),
    status: "waiting",
    type: "approval_request",
    requestId: RuntimeRequestId.make(requestId),
    requestKind: "command",
    prompt,
    // Every way the owner can answer; a guest gets the one-time two.
    options: [
      { decision: "accept", label: "Run once" },
      { decision: "acceptForSession", label: "Always allow this session" },
      { decision: "acceptAlways", label: "Always allow in this project", scope: "project" },
      { decision: "cancel", label: "Cancel the turn" },
    ],
  }) satisfies OrchestrationV2TurnItem;

const questionItem: OrchestrationV2TurnItem = {
  ...itemBase("question", 3),
  status: "waiting",
  type: "user_input_request",
  requestId: RuntimeRequestId.make("question"),
  questions: [
    {
      id: "scope",
      header: "Scope",
      question: "Which files should it check?",
      options: [
        { label: "Every file", description: "The whole project", value: "all" },
        { label: "Changed files", description: "Only this branch", value: "changed" },
      ],
    },
    {
      id: "note",
      header: "Note",
      question: "What should the commit say?",
      options: [],
    },
  ],
};

/**
 * A running turn that waits on a command, on a command a subagent raised, which stays the
 * owner's, and on two questions.
 */
const waiting = (access: Waiting["access"]) =>
  opening(
    [run("run-1", 1, "running")],
    [
      items[0]!,
      approvalItem("approval", 1, "vp run check:changed"),
      approvalItem("subagent-approval", 2, "vp run deploy"),
      questionItem,
    ],
    undefined,
    {
      access,
      nodes: [node("turn", "root_turn", null), node("subagent", "subagent", "turn")],
      runtimeRequests: [
        pendingRequest("approval", "command", "turn"),
        pendingRequest("subagent-approval", "command", "subagent"),
        pendingRequest("question", "user_input", "turn"),
      ],
    },
  );

const finalOutput = JSON.stringify({
  kind: "replace",
  text: "4 files checked\n",
  truncated: false,
  running: false,
});

/**
 * Delivers the opening as soon as the page subscribes, or a command's final output. `sources`
 * collects the streams, so a test can send more events.
 */
function fakeEventSource(
  events: ReadonlyArray<GuestStreamEvent>,
  sources: Array<EventTarget> = [],
) {
  return class extends EventTarget {
    static readonly CLOSED = 2;
    readyState = 1;
    constructor(readonly url: string) {
      super();
      sources.push(this);
      const frames = url.startsWith(GUEST_COMMAND_OUTPUT_ROUTE)
        ? [finalOutput]
        : events.map((event) => encodeEvent(event));
      queueMicrotask(() => {
        for (const data of frames) this.dispatchEvent(new MessageEvent("message", { data }));
      });
    }
    close() {
      this.readyState = 2;
    }
  };
}

/** The JSON bodies the page posted to one guest action. */
const posted = (
  fetchSpy: { readonly mock: { readonly calls: ReadonlyArray<unknown[]> } },
  action: string,
) =>
  fetchSpy.mock.calls.flatMap(([url, init]) =>
    url === `/api/guest/${action}?share=${SHARE_ID}`
      ? [JSON.parse(String((init as RequestInit).body)) as unknown]
      : [],
  );

function visit(path: string): Disposable {
  const previous = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(window.history.state, "", path);
  return {
    [Symbol.dispose]: () => window.history.replaceState(window.history.state, "", previous),
  };
}

describe("GuestPage", () => {
  it("shows the shared thread in the real timeline without opening an environment connection", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    using _session = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response(null, { status: 204 }));
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(opening([run("run-1", 1, "completed")], items)) as never);
    using socket = vi.spyOn(window, "WebSocket");
    const container = document.createElement("div");
    container.style.cssText = "height: 900px; width: 900px; display: flex; flex-direction: column;";
    await using screen = await render(<GuestPage />, { container });

    await expect.element(screen.getByText("All checks pass.")).toBeVisible();
    // Screen readers name who wrote each message: the owner, the agent, then Supaterm itself.
    await expect.element(screen.getByText("Continue where you left off.")).toBeInTheDocument();
    expect(
      screen
        .getByRole("heading", { level: 3 })
        .elements()
        .map((heading) => heading.textContent),
    ).toEqual(["Owner", "Supaterm", "Supaterm"]);
    // A finished turn folds its work, as it does for the owner; the command is inside.
    await userEvent.click(screen.getByRole("button", { name: /Worked for/ }));
    await expect.element(screen.getByText("vp run check:changed")).toBeVisible();
    // Expanding the command shows its output, read through the guest route.
    await userEvent.click(screen.getByText("vp run check:changed"));
    await expect.element(screen.getByText("4 files checked")).toBeVisible();
    await expect
      .element(screen.getByTitle("Chart"))
      .toHaveAttribute(
        "src",
        expect.stringContaining(`${GUEST_RENDER_ROUTE}?share=${SHARE_ID}&item=visual`),
      );
    // Guests cannot act on the thread, so no control offers to.
    expect(screen.container.querySelector('[aria-label="Fork from this response"]')).toBeNull();
    expect(socket).not.toHaveBeenCalled();
    // The composer names the thread's model, as the owner's does, with nothing to pick.
    await expect.element(screen.getByLabelText("Model: GPT-5.4")).toBeVisible();
  });

  it("sends attached files with the message, as form data", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    using fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response(null, { status: 204 }));
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(opening([run("run-1", 1, "completed")], items)) as never);
    await using screen = await render(<GuestPage />);

    await expect.element(screen.getByLabelText("Attach files")).toBeVisible();
    const notes = new File(["hello"], "notes.txt", { type: "text/plain" });
    await userEvent.upload(screen.getByLabelText("Files to attach"), notes);
    await expect.element(screen.getByText("notes.txt")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        `/api/guest/messages?share=${SHARE_ID}`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
    const body = fetchSpy.mock.calls.find(
      ([url]) => url === `/api/guest/messages?share=${SHARE_ID}`,
    )?.[1]?.body;
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.get("shareId")).toBe(SHARE_ID);
    expect(form.get("text")).toBe("");
    expect((form.get("file") as File).name).toBe("notes.txt");
    // Sent files leave the composer.
    await expect.element(screen.getByText("notes.txt")).not.toBeInTheDocument();
  });

  it("keeps the same text retyped while the send is pending", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    const post = Promise.withResolvers<Response>();
    using fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation((url) =>
        url === `/api/guest/messages?share=${SHARE_ID}`
          ? post.promise
          : Promise.resolve(new Response(null, { status: 204 })),
      );
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(opening([run("run-1", 1, "completed")], items)) as never);
    await using screen = await render(<GuestPage />);

    const composer = screen.getByRole("textbox");
    await userEvent.fill(composer, "Same text");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        `/api/guest/messages?share=${SHARE_ID}`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await userEvent.clear(composer);
    await userEvent.fill(composer, "Same text");

    await act(() => post.resolve(new Response(null, { status: 204 })));
    await expect.element(composer).toHaveValue("Same text");
  });

  it("resends a draft under the same id only when the first send got no answer", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    const refusal = { reason: "queue_full", message: "Wait for your earlier messages to start." };
    const answers = [
      () => Promise.reject(new TypeError("offline")),
      () => Promise.resolve(Response.json(refusal, { status: 409 })),
      () => Promise.resolve(new Response(null, { status: 204 })),
    ];
    using fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation((url) =>
        url === `/api/guest/messages?share=${SHARE_ID}`
          ? answers.shift()!()
          : Promise.resolve(new Response(null, { status: 204 })),
      );
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(opening([run("run-1", 1, "completed")], items)) as never);
    await using screen = await render(<GuestPage />);

    const composer = screen.getByRole("textbox");
    await userEvent.fill(composer, "Run the tests");
    const send = screen.getByRole("button", { name: "Send" });
    await userEvent.click(send);
    await expect.element(screen.getByText("Could not reach the server.")).toBeVisible();
    await userEvent.click(send);
    await expect.element(screen.getByText(refusal.message)).toBeVisible();
    await userEvent.click(send);
    await expect.element(composer).toHaveValue("");

    const ids = fetchSpy.mock.calls.flatMap(([url, init]) =>
      url === `/api/guest/messages?share=${SHARE_ID}`
        ? [((init as RequestInit).body as FormData).get("submissionId")]
        : [],
    );
    // No answer: the host may have taken it, so the id is kept. A refusal is final: a new id.
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[1]);
  });

  it("turns a guest's recording into text in their draft", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const microphone = audio.createMediaStreamDestination();
    tone.connect(microphone);
    tone.start();
    using _media = vi
      .spyOn(navigator.mediaDevices, "getUserMedia")
      .mockResolvedValue(microphone.stream);
    // The page reads its own recording back through a blob URL, which stays real.
    const readBlob = window.fetch.bind(window);
    using fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation(async (url) =>
        String(url).startsWith("blob:")
          ? readBlob(url)
          : url === `/api/guest/transcribe?share=${SHARE_ID}`
            ? Response.json({ text: "add a test" })
            : new Response(null, { status: 204 }),
      );
    const [, snapshot] = opening([run("run-1", 1, "completed")], items);
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(
        fakeEventSource([{ type: "view", view: { ...view, voice: true } }, snapshot!]) as never,
      );
    await using screen = await render(<GuestPage />);

    await userEvent.click(screen.getByRole("button", { name: "Voice input" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    await expect.element(screen.getByRole("textbox")).toHaveValue("add a test");
    const sent = fetchSpy.mock.calls.find(
      ([url]) => url === `/api/guest/transcribe?share=${SHARE_ID}`,
    )?.[1]?.body;
    expect((sent as Uint8Array).byteLength).toBeGreaterThan(0);
    await audio.close();
  });

  it("offers a guest who may only suggest no way to stop the agent or answer it", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    using _session = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response(null, { status: 204 }));
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(waiting("suggest")) as never);
    await using screen = await render(<GuestPage />);

    await expect.element(screen.getByText("The owner approves each message")).toBeVisible();
    await expect.element(screen.getByText("Run the checks")).toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Stop generation" }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Run once" })).not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Decline" })).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("form", { name: "Questions from the agent" }))
      .not.toBeInTheDocument();
  });

  it("lets a guest who may send stop the run and answer its own approvals, once each", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    using fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response(null, { status: 204 }));
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(waiting("send")) as never);
    using socket = vi.spyOn(window, "WebSocket");
    await using screen = await render(<GuestPage />);

    await expect.element(screen.getByText("Messages go straight to the agent")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Stop generation" }));
    await vi.waitFor(() =>
      expect(posted(fetchSpy, "stop")).toEqual([{ shareId: SHARE_ID, runId: "run-1" }]),
    );

    // The subagent's command stays the owner's, so each label names one button.
    await expect.element(screen.getByRole("button", { name: "Decline" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Run once" }).elements()).toHaveLength(1);
    await expect
      .element(screen.getByRole("button", { name: "More approval options" }))
      .not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Run once" }));
    await vi.waitFor(() =>
      expect(posted(fetchSpy, "respond")).toEqual([
        { shareId: SHARE_ID, requestId: "approval", decision: "accept" },
      ]),
    );
    // Accepted, the buttons wait for the stream to resolve the request.
    await expect.element(screen.getByRole("button", { name: "Run once" })).toBeDisabled();
    expect(socket).not.toHaveBeenCalled();
  });

  it("holds the agent's questions on the first touch and posts the guest's answers", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    using fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response(null, { status: 204 }));
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(waiting("send")) as never);
    await using screen = await render(<GuestPage />);

    const submit = screen.getByRole("button", { name: "Submit answers" });
    await expect.element(submit).toBeDisabled();
    await userEvent.click(screen.getByText("Changed files"));
    await userEvent.fill(screen.getByRole("textbox", { name: "Type your answer" }), "Fix login");
    await userEvent.click(submit);

    await vi.waitFor(() =>
      expect(posted(fetchSpy, "respond")).toEqual([
        {
          shareId: SHARE_ID,
          requestId: "question",
          answers: { scope: "changed", note: "Fix login" },
        },
      ]),
    );
    expect(posted(fetchSpy, "hold")).toEqual([{ shareId: SHARE_ID, requestId: "question" }]);
  });

  it("loads earlier guest turns past notifications until reaching the earlier user message", async () => {
    using _page = visit(`/guest#${SHARE_ID}.signature`);
    const notice: OrchestrationV2TurnItem = {
      ...itemBase("notice-1", 1),
      type: "notification",
      source: { kind: "monitor" },
      outcome: "completed",
      summary: "Checks finished",
    };
    const prompt: OrchestrationV2TurnItem = {
      ...itemBase("prompt-0", 0),
      type: "user_message",
      createdBy: "user",
      creationSource: "web",
      messageId: MessageId.make("prompt-0"),
      inputIntent: "turn_start",
      text: "Original user request",
      attachments: [],
    };
    const row = (item: OrchestrationV2TurnItem) => ({
      position: 0,
      visibility: "local" as const,
      sourceThreadId: threadId,
      sourceItemId: item.id,
      item,
    });
    const cursors: string[] = [];
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(`${GUEST_HISTORY_ROUTE}?`)) {
        const cursor = new URL(url, window.location.origin).searchParams.get("cursor")!;
        cursors.push(cursor);
        const page: OrchestrationV2ThreadHistoryPage =
          cursor === "cursor-2"
            ? {
                snapshotSequence: 1,
                items: [row(notice)],
                nextCursor: "cursor-1",
                hasMoreHistory: true,
                hasEarlierUserMessage: true,
              }
            : {
                snapshotSequence: 1,
                items: [row(prompt)],
                nextCursor: null,
                hasMoreHistory: false,
              };
        return new Response(encodeHistoryPage(page), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 204 });
    });
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(
        fakeEventSource(
          opening([run("run-1", 1, "completed")], [reply("tail", 2, "Latest reply")], "cursor-2"),
        ) as never,
      );
    await using screen = await render(<GuestPage />);
    await expect.element(screen.getByText("Latest reply")).toBeInTheDocument();
    // The timeline asks for earlier turns itself once its start is near.
    await expect.element(screen.getByText("Original user request")).toBeInTheDocument();
    expect(cursors).toEqual(["cursor-2", "cursor-1"]);
  });
});
