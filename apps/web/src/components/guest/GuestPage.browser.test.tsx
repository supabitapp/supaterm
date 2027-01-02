import {
  GuestShareId,
  MessageId,
  NodeId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import {
  GUEST_COMMAND_OUTPUT_ROUTE,
  GUEST_MEDIA_ROUTE,
  GUEST_HISTORY_ROUTE,
  GUEST_RENDER_ROUTE,
  GUEST_ROUTE_PREFIX,
} from "@supaterm/contracts/guestShare";
import { GuestStreamEvent, type GuestShareView } from "@supaterm/contracts/guestStream";
import {
  OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import type { GuestConnection } from "./guestConnection";
import { GuestSession } from "./GuestPage";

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
  reply("reply", 3, "All checks pass.\n\n![Shot](/work/shot.png)"),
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
  {
    ...itemBase("secret", 5),
    status: "waiting",
    completedAt: null,
    type: "secret_request",
    label: "Stripe test key",
    reason: "",
    secretStatus: "pending",
  },
];

const view: GuestShareView = {
  shareId: GuestShareId.make(SHARE_ID),
  title: "Fix login",
  expiresAt: "2026-10-24T10:00:00.000Z",
  access: "send",
  model: { driver: ProviderDriverKind.make("codex"), name: "GPT-5.4", shortName: "5.4" },
  projectName: "checkout-service",
  machineName: "studio",
};

/** What the agent waits on, and whether the link lets its guest answer. */
interface Waiting extends Pick<OrchestrationV2ThreadProjection, "nodes" | "runtimeRequests"> {
  readonly access: GuestShareView["access"];
}

/** The stream's opening, as the server sends it: the share, then the owner's snapshot. */
const opening = (
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  historyCursor?: string,
  { access, ...waiting }: Waiting = { access: "send", nodes: [], runtimeRequests: [] },
): ReadonlyArray<GuestStreamEvent> => [
  { type: "view", view: { ...view, access } },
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

const NO_CONTENT = () => new Response(null, { status: 204 });

/** An event stream that stays open after its events, as the host's does. */
const eventStream = (frames: ReadonlyArray<string>) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (const data of frames) {
          controller.enqueue(new TextEncoder().encode(`data: ${data}\n\n`));
        }
      },
    }),
  );

/** A host whose link streams `events` and answers the other routes. */
function openHost(
  events: ReadonlyArray<GuestStreamEvent>,
  answers: Partial<Record<string, (request: Request) => Response | Promise<Response>>> = {},
) {
  const requests: Array<Request> = [];
  const sentTo = (action: string) =>
    requests.filter((request) => request.url.endsWith(`${GUEST_ROUTE_PREFIX}/${action}`));
  const connection: GuestConnection = {
    shareId: "share-1",
    request: async (path, init) => {
      const request = new Request(new URL(path, location.origin), init);
      requests.push(request.clone());
      const { pathname } = new URL(request.url);
      if (pathname === `${GUEST_ROUTE_PREFIX}/stream`) {
        return eventStream(events.map((event) => encodeEvent(event)));
      }
      if (pathname === GUEST_COMMAND_OUTPUT_ROUTE) return eventStream([finalOutput]);
      return (answers[pathname] ?? NO_CONTENT)(request);
    },
  };
  return {
    page: (
      <div className="flex h-dvh flex-col">
        <GuestSession connection={connection} />
      </div>
    ),
    requests,
    /** The requests the page posted to one guest action. */
    posts: sentTo,
    /** Their JSON bodies. */
    posted: (action: string): Promise<ReadonlyArray<unknown>> =>
      Promise.all(sentTo(action).map((request) => request.clone().json())),
  };
}
const FINISHED = opening([run("run-1", 1, "completed")], items);

describe("GuestSession", () => {
  it("shows the shared thread in the real timeline without opening an environment connection", async () => {
    const host = openHost(FINISHED);
    using socket = vi.spyOn(window, "WebSocket");
    const container = document.createElement("div");
    container.style.cssText = "height: 900px; width: 900px; display: flex; flex-direction: column;";
    await using screen = await render(host.page, { container });

    await expect.element(screen.getByText("All checks pass.")).toBeVisible();
    // Screen readers name who wrote each message: the owner, the agent, then Supaterm itself.
    await expect.element(screen.getByText("Continue where you left off.")).toBeInTheDocument();
    expect(
      screen
        .getByRole("heading", { level: 3 })
        .elements()
        .map((heading) => heading.textContent),
    ).toEqual(["From the app", "Supaterm", "Supaterm"]);
    // A finished turn folds its work, as it does for the owner; the command is inside.
    await userEvent.click(screen.getByRole("button", { name: /Worked for/ }));
    await expect.element(screen.getByText("vp run check:changed")).toBeVisible();
    // Expanding the command shows its output, read through the guest route.
    await userEvent.click(screen.getByText("vp run check:changed"));
    await expect.element(screen.getByText("4 files checked")).toBeVisible();
    await expect.element(screen.getByTitle("Chart")).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(
        host.requests.some(({ url }) => url.endsWith(`${GUEST_RENDER_ROUTE}?item=visual`)),
      ).toBe(true),
    );
    // A reply's image on the host loads by naming that reply, which the host checks shows it.
    expect(
      host.requests.some(({ url }) =>
        url.endsWith(`${GUEST_MEDIA_ROUTE}?item=reply&path=%2Fwork%2Fshot.png`),
      ),
    ).toBe(true);
    // Guests cannot act on the thread, so no control offers to.
    expect(screen.container.querySelector('[aria-label="Fork from this response"]')).toBeNull();
    await expect
      .element(screen.getByText("Stripe test key · Waiting for an answer in the original thread"))
      .toBeVisible();
    expect(socket).not.toHaveBeenCalled();
    // The composer names the thread's model, as the owner's does, with nothing to pick.
    await expect.element(screen.getByLabelText("Model: GPT-5.4")).toBeVisible();
  });

  it("sends attached files with the message, as form data", async () => {
    const host = openHost(FINISHED);
    await using screen = await render(host.page);

    await expect.element(screen.getByLabelText("Attach files")).toBeVisible();
    const notes = new File(["hello"], "notes.txt", { type: "text/plain" });
    await userEvent.upload(screen.getByLabelText("Files to attach"), notes);
    await expect.element(screen.getByText("notes.txt")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() => expect(host.posts("messages")).toHaveLength(1));
    const form = await host.posts("messages")[0]!.formData();
    expect(form.get("text")).toBe("");
    expect((form.get("file") as File).name).toBe("notes.txt");
    // Sent files leave the composer.
    await expect.element(screen.getByText("notes.txt")).not.toBeInTheDocument();
  });

  it("keeps the same text retyped while the send is pending", async () => {
    const post = Promise.withResolvers<Response>();
    const host = openHost(FINISHED, { "/api/guest/messages": () => post.promise });
    await using screen = await render(host.page);

    const composer = screen.getByRole("textbox");
    await userEvent.fill(composer, "Same text");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() => expect(host.posts("messages")).toHaveLength(1));
    await userEvent.clear(composer);
    await userEvent.fill(composer, "Same text");

    await act(() => post.resolve(NO_CONTENT()));
    await expect.element(composer).toHaveValue("Same text");
  });

  it("resends a draft under the same id only when the first send got no answer", async () => {
    const refusal = { reason: "queue_full", message: "Too many guest messages are waiting." };
    const answers = [
      () => Promise.reject(new TypeError("offline")),
      () => Promise.resolve(Response.json(refusal, { status: 409 })),
      () => Promise.resolve(NO_CONTENT()),
    ];
    const host = openHost(FINISHED, { "/api/guest/messages": () => answers.shift()!() });
    await using screen = await render(host.page);

    const composer = screen.getByRole("textbox");
    await userEvent.fill(composer, "Run the tests");
    const send = screen.getByRole("button", { name: "Send" });
    await userEvent.click(send);
    await expect.element(screen.getByText("Could not reach your computer.")).toBeVisible();
    await userEvent.click(send);
    await expect.element(screen.getByText(refusal.message)).toBeVisible();
    await userEvent.click(send);
    await expect.element(composer).toHaveValue("");

    const forms = await Promise.all(host.posts("messages").map((request) => request.formData()));
    const ids = forms.map((form) => form.get("submissionId"));
    // No answer: the host may have taken it, so the id is kept. A refusal is final: a new id.
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[1]);
  });

  it("resends a draft left by a reload under the id of the send that got no answer", async () => {
    const answers = [
      () => Promise.reject(new TypeError("offline")),
      () => Promise.resolve(NO_CONTENT()),
    ];
    const host = openHost(FINISHED, { "/api/guest/messages": () => answers.shift()!() });
    {
      await using screen = await render(host.page);
      await userEvent.fill(screen.getByRole("textbox"), "Run the tests");
      await userEvent.click(screen.getByRole("button", { name: "Send" }));
      await expect.element(screen.getByText("Could not reach your computer.")).toBeVisible();
    }
    await using screen = await render(host.page);
    await expect.element(screen.getByRole("textbox")).toHaveValue("Run the tests");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await expect.element(screen.getByRole("textbox")).toHaveValue("");

    const forms = await Promise.all(host.posts("messages").map((request) => request.formData()));
    expect(forms[1]!.get("submissionId")).toBe(forms[0]!.get("submissionId"));
  });

  it("gives a guest who may only view nothing to send, stop or answer", async () => {
    const host = openHost(waiting("view"));
    await using screen = await render(host.page);

    await expect.element(screen.getByText("Run the checks")).toBeInTheDocument();
    await expect.element(screen.getByText(/View only/)).toBeVisible();
    expect(document.title).toBe("Fix login");
    expect(screen.getByRole("textbox").elements()).toHaveLength(0);
    for (const name of ["Stop generation", "Run once", "Decline"]) {
      expect(screen.getByRole("button", { name }).elements()).toHaveLength(0);
    }
  });

  it("lets a guest who may send stop the run and answer its own approvals, once each", async () => {
    const host = openHost(waiting("send"));
    using socket = vi.spyOn(window, "WebSocket");
    await using screen = await render(host.page);

    await expect.element(screen.getByRole("button", { name: "Stop generation" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Stop generation" }));
    await vi.waitFor(async () => expect(await host.posted("stop")).toEqual([{ runId: "run-1" }]));

    // The subagent's command stays the owner's, so each label names one button.
    await expect.element(screen.getByRole("button", { name: "Decline" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Run once" }).elements()).toHaveLength(1);
    await expect
      .element(screen.getByRole("button", { name: "More approval options" }))
      .not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Run once" }));
    await vi.waitFor(async () =>
      expect(await host.posted("respond")).toEqual([{ requestId: "approval", decision: "accept" }]),
    );
    // Accepted, the buttons wait for the stream to resolve the request.
    await expect.element(screen.getByRole("button", { name: "Run once" })).toBeDisabled();
    expect(socket).not.toHaveBeenCalled();
  });

  it("holds the agent's questions on the first touch and posts the guest's answers", async () => {
    const host = openHost(waiting("send"));
    await using screen = await render(host.page);

    const submit = screen.getByRole("button", { name: "Submit answers" });
    await expect.element(submit).toBeDisabled();
    await userEvent.click(screen.getByText("Changed files"));
    await userEvent.fill(screen.getByRole("textbox", { name: "Type your answer" }), "Fix login");
    await userEvent.click(submit);

    await vi.waitFor(async () =>
      expect(await host.posted("respond")).toEqual([
        {
          requestId: "question",
          answers: { scope: "changed", note: "Fix login" },
        },
      ]),
    );
    expect(await host.posted("hold")).toEqual([{ requestId: "question" }]);
  });

  it("loads earlier guest turns past notifications until reaching the earlier user message", async () => {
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
    const host = openHost(
      opening([run("run-1", 1, "completed")], [reply("tail", 2, "Latest reply")], "cursor-2"),
      {
        [GUEST_HISTORY_ROUTE]: (request) => {
          const cursor = new URL(request.url).searchParams.get("cursor")!;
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
        },
      },
    );
    await using screen = await render(host.page);
    await expect.element(screen.getByText("Latest reply")).toBeInTheDocument();
    // The timeline asks for earlier turns itself once its start is near.
    await expect.element(screen.getByText("Original user request")).toBeInTheDocument();
    expect(cursors).toEqual(["cursor-2", "cursor-1"]);
  });
});
