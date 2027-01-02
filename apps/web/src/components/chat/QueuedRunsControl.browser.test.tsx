import { RegistryContext } from "@effect/atom-react";
import type { ThreadQueueWorkflowState } from "@supaterm/client-runtime/state/thread-workflows";
import type { EnvironmentThreadState } from "@supaterm/client-runtime/state/threads";
import { CommandId, RunId } from "@supaterm/contracts/baseSchemas";
import {
  SKILL_REQUIRES_NEW_TURN_CODE,
  OrchestrationV2DispatchCommandError,
} from "@supaterm/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createRef, Profiler, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  threadState: null as unknown as Atom.Writable<AsyncResult.AsyncResult<EnvironmentThreadState>>,
  workflow: null as unknown,
  commands: [] as Array<{ command: unknown; input: unknown }>,
  commandResult: undefined as unknown,
  command: vi.fn<() => Promise<unknown>>(),
}));

vi.mock(import("@supaterm/client-runtime/state/thread-workflows"), async (importOriginal) => ({
  ...(await importOriginal()),
  deriveThreadQueueWorkflowState: (() => {
    const workflow = state.workflow as ThreadQueueWorkflowState;
    return {
      ...workflow,
      queuedRuns: workflow.queuedRuns.map((entry) => ({
        ...entry,
        message: { text: entry.text, createdAt: makeThreadProjectionFixture().thread.createdAt },
        messageId: entry.run.userMessageId,
      })),
    };
  }) as never,
}));

vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  // The linked environment is connected, but its thread is not in the loaded shell.
  useQuietThreadShell: ((target: { readonly environmentId: string } | null) =>
    target === null || target.environmentId === "environment:linked"
      ? null
      : { title: "Release lead" }) as never,
}));
vi.mock(import("../../state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentLabel: ((environmentId: string | null) =>
    environmentId === "environment:linked" ? "Linked" : null) as never,
}));

vi.mock(import("../../state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({
    data: { tasks: [{ id: "task:webhook", title: "PR dispatcher" }] },
  })) as never,
}));

// The thread detail atoms are real, fed by one state atom the test writes.
vi.mock(import("@supaterm/client-runtime/state/threads"), async (importOriginal) => {
  const original = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const { makeThreadProjectionFixture } = await import("../../test-fixtures");
  state.threadState = Atom.make<AsyncResult.AsyncResult<EnvironmentThreadState>>(
    AsyncResult.success({
      ...original.EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some(makeThreadProjectionFixture()),
    }),
  ).pipe(Atom.keepAlive);
  return {
    ...original,
    createEnvironmentThreadStateAtoms: () => ({
      stateAtom: () => state.threadState,
      backgroundStateAtom: () => state.threadState,
    }),
  };
});

vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: ((command: unknown) => async (input: unknown) => {
    state.commands.push({ command, input });
    if (command === threadEnvironment.reorderQueuedRun) {
      return runAtomCommand(
        registry,
        threadEnvironment.reorderQueuedRun,
        input as Parameters<typeof threadEnvironment.reorderQueuedRun.run>[1],
      );
    }
    return state.command();
  }) as never,
}));

vi.mock(import("../../assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrls: ((_environmentId: never, resources: ReadonlyArray<{ attachmentId: string }>) =>
    resources.map((resource) => `https://assets.test/${resource.attachmentId}`)) as never,
}));

import "~/index.css";
import { ToastProvider } from "../ui/toast";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@supaterm/client-runtime/state/threads";

import { act, fakeTimers, render as renderUi } from "../../../test/render";
import { threadEnvironment } from "../../state/threads";
import { directThreadEnvironment } from "../../state/threadCommands";
import { makeStreamingTimelineFixture, makeThreadProjectionFixture } from "../../test-fixtures";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { pressTwice } from "~/test/inlineConfirm";
import { QueuedRunsControl as Queue, type QueuedRunsControlHandle } from "./QueuedRunsControl";

const registry = AtomRegistry.make();

function QueuedRunsControl(props: ComponentProps<typeof Queue>) {
  return (
    <RegistryContext value={registry}>
      <Queue {...props} />
    </RegistryContext>
  );
}

function publishThread(sequence = 0) {
  registry.set(
    state.threadState,
    AsyncResult.success({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      sequence,
      data: Option.some(makeThreadProjectionFixture()),
    }),
  );
}

function setup() {
  registry.reset();
  publishThread();
  state.workflow = null;
  state.commands = [];
  state.commandResult = AsyncResult.success(undefined);
  state.command.mockReset().mockImplementation(async () => state.commandResult);
}

const baseProps = {
  canOperateThread: true,
  environmentId: "environment:test" as never,
  threadId: "thread:test" as never,
  deferredSteering: false,
  editingRunId: null,
  editBlockedReason: null,
  onEditQueuedRun: () => undefined,
  onCancelEdit: () => undefined,
  onDiscard: () => undefined,
  timestampFormat: "24-hour",
  onOpenThread: () => undefined,
  onImageExpand: () => undefined,
} satisfies ComponentProps<typeof QueuedRunsControl>;

async function renderQueue(props: Partial<ComponentProps<typeof QueuedRunsControl>> = {}) {
  return renderUi(<QueuedRunsControl {...baseProps} {...props} />);
}

const labels = (container: HTMLElement) =>
  [...container.querySelectorAll("[aria-label]")].map((element) =>
    element.getAttribute("aria-label"),
  );

describe("QueuedRunsControl automatic completion delivery", () => {
  it("does not render a queue control when only hidden delivery remains", async () => {
    setup();
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: true,
      queuedRuns: [],
    };

    await using screen = await renderQueue();

    expect(screen.container.childElementCount).toBe(0);
  });
});

describe("QueuedRunsControl attachments and edit mode", () => {
  const workflowWithAttachment = () => ({
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: "run:queued", userMessageId: "message:queued" },
        text: "Queued with a screenshot",
        attachments: [
          {
            type: "image",
            id: "attachment-1",
            name: "screenshot.png",
            mimeType: "image/png",
            sizeBytes: 128,
          },
        ],
      },
    ],
  });

  it("renders an attachment thumbnail on the queued row", async () => {
    setup();
    state.workflow = workflowWithAttachment();

    await using screen = await renderQueue();

    expect(screen.container.querySelector("img")?.getAttribute("src")).toBe(
      "https://assets.test/attachment-1",
    );
    expect(screen.container.textContent).toContain("Queued with a screenshot");
    expect(labels(screen.container)).toContain("Edit queued message");
    expect(labels(screen.container).some((label) => label?.startsWith("Reorder"))).toBe(false);
    expect(screen.container.querySelector("[draggable='true']")).toBeNull();
  });

  it("keeps the original queued message visible while editing", async () => {
    setup();
    state.workflow = workflowWithAttachment();

    await using screen = await renderQueue({ editingRunId: "run:queued" as never });

    expect(screen.container.textContent).toContain("Queued with a screenshot");
  });
});

describe("QueuedRunsControl send", () => {
  it("starts a held message as a new turn once the agent is stopped", async () => {
    setup();
    state.workflow = {
      activeRun: null,
      canSendNow: true,
      canPromoteToSteer: false,
      queuedRuns: [
        { run: { id: "run:held", userMessageId: "message:held" }, text: "Held", attachments: [] },
      ],
    };
    const ref = createRef<QueuedRunsControlHandle>();

    await using _screen = await renderQueue({ ref });
    await expect.element(page.getByRole("button", { name: "Send now" })).toBeEnabled();
    await act(async () => {
      ref.current?.steerNext(false);
    });

    expect(state.commands).toEqual([
      {
        command: threadEnvironment.resumeThreadQueue,
        input: {
          environmentId: "environment:test",
          input: { threadId: "thread:test", runId: "run:held" },
        },
      },
    ]);
  });
});

const text = (row: Element) => row.querySelector("p")?.textContent;
const discard = (container: HTMLElement, id: string) =>
  pressTwice(
    [...container.querySelectorAll("li")]
      .find((row) => text(row) === id)!
      .querySelector<HTMLElement>("[aria-label='Remove queued message']")!,
  );

describe("QueuedRunsControl discard", () => {
  const queue = (...ids: string[]) => ({
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: ids.map((id) => ({
      run: { id: `run:${id}`, userMessageId: `message:${id}` },
      text: id,
      attachments: [],
    })),
  });
  const rows = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLLIElement>("li")].map((row) => [
      text(row),
      row.hasAttribute("data-ending-style") && row.inert ? "exiting" : "shown",
    ]);
  const holdExits = (id: string) => {
    const exits: Array<PromiseWithResolvers<void>> = [];
    const spy = vi.spyOn(Element.prototype, "getAnimations").mockImplementation(function (
      this: Element,
    ) {
      if (!(this instanceof HTMLLIElement) || text(this) !== id) return [];
      const exit = Promise.withResolvers<void>();
      exits.push(exit);
      return [{ finished: exit.promise, effect: null } as never];
    });
    return {
      finish: (attempt: number) => act(async () => exits[attempt]?.resolve()),
      [Symbol.dispose]: () => spy.mockRestore(),
    };
  };

  it("plays the exit in place until it ends and the run leaves the queue", async () => {
    setup();
    state.workflow = queue("first", "second");
    const cancelled = Promise.withResolvers<unknown>();
    state.commandResult = cancelled.promise;
    const ref = createRef<QueuedRunsControlHandle>();
    const onDiscard = vi.fn<(exit: Promise<boolean>) => void>();
    await using screen = await renderQueue({ ref, onDiscard });
    using exits = holdExits("first");

    await discard(screen.container, "first");
    expect(state.commands).toEqual([
      {
        command: threadEnvironment.cancelQueuedRun,
        input: {
          environmentId: "environment:test",
          input: { threadId: "thread:test", runId: "run:first" },
        },
      },
    ]);
    expect(rows(screen.container)).toEqual([
      ["first", "exiting"],
      ["second", "shown"],
    ]);

    await act(async () => cancelled.resolve({ _tag: "Success" }));
    await act(async () => {
      ref.current?.steerNext(false);
    });
    expect(state.commands.at(-1)).toEqual({
      command: threadEnvironment.promoteQueuedRun,
      input: {
        environmentId: "environment:test",
        input: { threadId: "thread:test", queuedRunId: "run:second", targetRunId: "run:active" },
      },
    });

    state.workflow = queue("second");
    await act(publishThread);
    expect(rows(screen.container)).toEqual([
      ["first", "exiting"],
      ["second", "shown"],
    ]);
    expect(screen.container.querySelector("li:not([inert])")?.getAttribute("aria-label")).toBe(
      "Queued message 1 of 1, not sent",
    );

    await exits.finish(0);
    expect(rows(screen.container)).toEqual([["second", "shown"]]);
    await expect(onDiscard.mock.calls[0]?.[0]).resolves.toBe(true);
  });

  it("collapses the queue with its last message and restores it only while it is still queued", async () => {
    setup();
    state.workflow = queue("only");
    state.commandResult = { _tag: "Failure" };
    await using screen = await renderQueue();
    using exits = holdExits("only");
    const collapsing = () =>
      screen.container.querySelector("section")?.hasAttribute("data-ending-style");

    await discard(screen.container, "only");
    expect(collapsing()).toBe(false);
    expect(rows(screen.container)).toEqual([["only", "shown"]]);

    const cancelled = Promise.withResolvers<unknown>();
    state.commandResult = cancelled.promise;
    await discard(screen.container, "only");
    expect(collapsing()).toBe(true);
    expect(rows(screen.container)).toEqual([["only", "exiting"]]);
    await exits.finish(0);

    state.workflow = queue();
    await act(publishThread);
    await act(async () => cancelled.resolve({ _tag: "Failure" }));
    expect(rows(screen.container)).toEqual([["only", "exiting"]]);

    await exits.finish(1);
    expect(screen.container.childElementCount).toBe(0);
  });
});

describe("QueuedRunsControl editLatest", () => {
  const queuedRun = (id: string, text: string) => ({
    run: { id: `run:${id}`, userMessageId: `message:${id}` },
    text,
    attachments: [],
  });

  it("edits the newest queued message", async () => {
    setup();
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: true,
      queuedRuns: [queuedRun("first", "first"), queuedRun("second", "second")],
    };
    const ref = createRef<QueuedRunsControlHandle>();
    const onEditQueuedRun = vi.fn();

    await using _screen = await renderQueue({ ref, onEditQueuedRun });
    let handled = false;
    await act(async () => {
      handled = ref.current?.editLatest(false) ?? false;
    });

    expect(handled).toBe(true);
    expect(onEditQueuedRun).toHaveBeenCalledWith({
      runId: "run:second",
      messageId: "message:second",
      text: "second",
      attachments: [],
    });
  });

  it("leaves the key alone when nothing is queued", async () => {
    setup();
    state.workflow = {
      activeRun: null,
      canPromoteToSteer: false,
      queuedRuns: [],
    };
    const ref = createRef<QueuedRunsControlHandle>();

    await using _screen = await renderQueue({ ref });

    expect(ref.current?.editLatest(false)).toBe(false);
  });
});

it("announces the queued count in German", async () => {
  setup();
  state.workflow = {
    activeRun: null,
    queuedRuns: ["first", "second"].map((id) => ({
      run: { id: `run:${id}`, userMessageId: `message:${id}` },
      text: id,
      attachments: [],
    })),
  };
  await using screen = await renderUi(<QueuedRunsControl {...baseProps} />, { locale: "de" });

  expect(screen.container.querySelector("[aria-live]")?.textContent).toBe("2 eingereiht");
});

it("does not re-render while assistant text streams into the thread", async () => {
  setup();
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: "run:queued", userMessageId: "message:queued" },
        text: "Run the tests next",
        attachments: [],
      },
    ],
  };
  const base = makeThreadProjectionFixture();
  // Each delta replaces only the streaming reply; every other item keeps its identity.
  const timeline = makeStreamingTimelineFixture().visibleTurnItems;
  const thread = (text: string, done = false) => {
    const items = timeline.map((entry) =>
      entry.item.type === "assistant_message" && entry.item.streaming
        ? {
            ...entry,
            item: done
              ? { ...entry.item, text, streaming: false, status: "completed" as const }
              : { ...entry.item, text },
          }
        : entry,
    );
    return AsyncResult.success<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some({
        ...base,
        turnItems: items.map(({ item }) => item),
        visibleTurnItems: items,
      }),
    });
  };
  registry.set(state.threadState, thread("Hel"));
  let renders = 0;
  await using _screen = await renderUi(
    <Profiler id="queue" onRender={() => (renders += 1)}>
      <QueuedRunsControl {...baseProps} />
    </Profiler>,
  );
  await expect.element(page.getByText("Run the tests next", { exact: true })).toBeVisible();
  const settled = renders;

  await act(() => registry.set(state.threadState, thread("Hello")));
  await act(() => registry.set(state.threadState, thread("Hello there")));
  expect(renders).toBe(settled);

  await act(() => registry.set(state.threadState, thread("Hello there", true)));
  expect(renders).toBe(settled);
  state.workflow = { queuedRuns: [] };
  await act(publishThread);
  expect(renders).toBeGreaterThan(settled);
});

it("keeps the send shortcut without sending while editing the first queued message", async () => {
  setup();
  const firstRunId = RunId.make("run:first");
  const secondRunId = RunId.make("run:second");
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: firstRunId, userMessageId: "message:first" },
        text: "First follow up",
        attachments: [],
        stopBlocksPromotion: false,
      },
      {
        run: { id: secondRunId, userMessageId: "message:second" },
        text: "Second follow up",
        attachments: [],
        stopBlocksPromotion: false,
      },
    ],
  };
  const ref = createRef<QueuedRunsControlHandle>();
  await using screen = await renderQueue({ ref, editingRunId: firstRunId });

  await expect.element(page.getByText("First follow up", { exact: true })).toBeVisible();
  expect(ref.current?.steerNext(false)).toBe(true);
  expect(state.commands).toEqual([]);

  await screen.rerender(<QueuedRunsControl {...baseProps} ref={ref} editingRunId={secondRunId} />);
  await act(async () => {
    expect(ref.current?.steerNext(false)).toBe(true);
  });
  expect(state.commands).toHaveLength(1);
  const moveDown = page.getByRole("button", { name: "Move down" });
  await expect.element(moveDown).toBeEnabled();
  const reply = Promise.withResolvers<{ sequence: number }>();
  using reorder = vi
    .spyOn(directThreadEnvironment.reorderQueuedRun, "run")
    .mockReturnValue(Effect.promise(() => reply.promise));
  await moveDown.click();
  expect(state.commands.at(-1)).toEqual({
    command: threadEnvironment.reorderQueuedRun,
    input: {
      environmentId: "environment:test",
      input: { threadId: "thread:test", runId: firstRunId, beforeRunId: null },
    },
  });
  expect(reorder).toHaveBeenCalledTimes(1);
  expect(screen.container.querySelector("li p")?.textContent).toBe("Second follow up");
  await act(() => reply.resolve({ sequence: 2 }));
  await screen.rerender(<QueuedRunsControl key="remounted" {...baseProps} ref={ref} />);
  expect(screen.container.querySelector("li p")?.textContent).toBe("Second follow up");
  await expect.element(page.getByRole("button", { name: "Send now" }).first()).toBeDisabled();
  expect(ref.current?.steerNext(false)).toBe(true);
  expect(state.commands).toHaveLength(2);
  await act(() => publishThread(3));
  await act(async () => {
    expect(ref.current?.steerNext(false)).toBe(true);
  });
  expect(state.commands.at(-1)?.input).toMatchObject({ input: { queuedRunId: firstRunId } });
  await screen.rerender(<QueuedRunsControl {...baseProps} canOperateThread={false} />);
  await expect.element(moveDown).not.toBeInTheDocument();
});

it("shares the hover tooltip between Send now and Edit and keeps it when Edit is disabled", async () => {
  setup();
  const reason = "Answer the question to edit queued messages";
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: "run:queued", userMessageId: "message:queued" },
        text: "Follow up",
        attachments: [],
      },
    ],
  };
  await using screen = await renderUi(
    <SharedTooltipProvider>
      <QueuedRunsControl {...baseProps} editBlockedReason={reason} />
    </SharedTooltipProvider>,
  );
  using _timers = fakeTimers();

  const editButton = screen.getByRole("button", { name: "Edit queued message", exact: true });
  const sendButton = screen.getByRole("button", { name: "Send now", exact: true });
  expect(editButton.element()).toBeDisabled();

  await userEvent.hover(editButton.element().parentElement!);
  await act(() => vi.advanceTimersByTime(600));
  expect(page.getByText(reason).element()).toBeVisible();

  await userEvent.hover(sendButton);
  await act(() => vi.advanceTimersByTime(50));
  expect(page.getByText("Send into the current turn").element()).toBeVisible();
  expect(page.getByText(reason).query()).toBeNull();

  await screen.rerender(
    <SharedTooltipProvider>
      <QueuedRunsControl {...baseProps} />
    </SharedTooltipProvider>,
  );
  await userEvent.hover(editButton);
  await act(() => vi.advanceTimersByTime(50));
  expect(page.getByText("Edit in the composer").element()).toBeVisible();
  expect(page.getByText("Send into the current turn").query()).toBeNull();
});

it("keeps a blocked skill confirmation available and blocks edits during the send", async () => {
  setup();
  state.workflow = {
    activeRun: { id: "run:active", activeAttemptId: "attempt:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: "run:queued", userMessageId: "message:queued" },
        text: "$review",
        attachments: [],
      },
      {
        run: { id: "run:later", userMessageId: "message:later" },
        text: "Later",
        attachments: [],
      },
    ],
  };
  const removal = Promise.withResolvers<unknown>();
  const retry = Promise.withResolvers<unknown>();
  state.command
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(
          new OrchestrationV2DispatchCommandError({
            commandId: CommandId.make("cmd:steer"),
            commandType: "queued-message.promote-to-steer",
            message: "Skill requires a new turn",
            code: SKILL_REQUIRES_NEW_TURN_CODE,
          }),
        ),
      ),
    )
    .mockReturnValueOnce(removal.promise)
    .mockReturnValueOnce(retry.promise);
  const ref = createRef<QueuedRunsControlHandle>();
  const onEditQueuedRun = vi.fn();
  await using screen = await renderUi(
    <ToastProvider>
      <QueuedRunsControl {...baseProps} ref={ref} onEditQueuedRun={onEditQueuedRun} />
    </ToastProvider>,
  );
  await act(async () => {
    ref.current?.steerNext(false);
  });
  const confirm = page.getByRole("button", { name: "Stop turn and send" });
  await discard(screen.container, "Later");
  expect(state.commands[1]?.command).toBe(threadEnvironment.cancelQueuedRun);
  await confirm.click();
  expect(state.command).toHaveBeenCalledTimes(2);
  await act(async () => {
    removal.resolve(AsyncResult.success(undefined));
  });
  const edit = page.getByRole("button", { name: "Edit queued message" }).first();
  await expect.element(edit).toBeEnabled();
  await confirm.click();
  expect(state.commands[2]?.command).toBe(threadEnvironment.promoteQueuedRun);
  expect(state.command).toHaveBeenCalledTimes(3);
  ref.current?.editLatest(false);
  expect(onEditQueuedRun).not.toHaveBeenCalled();
  await expect.element(edit).toBeDisabled();
  await act(async () => {
    retry.resolve(AsyncResult.success(undefined));
  });
  await expect.element(edit).toBeEnabled();
});

it("shows a queued code fragment with its first line's indentation", async () => {
  setup();
  const fragment = "  retries: 3\n  timeout: 30";
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: false,
    queuedRuns: [
      {
        run: { id: RunId.make("run:indented"), userMessageId: "message:indented" },
        text: fragment,
        attachments: [],
        stopBlocksPromotion: false,
      },
    ],
  };
  await using _screen = await renderQueue();

  const bubble = page.getByText("retries: 3", { exact: false });
  await expect.element(bubble).toBeVisible();
  expect(bubble.element().textContent).toBe(fragment);
});
