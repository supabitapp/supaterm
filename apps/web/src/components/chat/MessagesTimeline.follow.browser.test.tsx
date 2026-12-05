import { act, render as renderUi, type Screen } from "../../../test/render";
import { EnvironmentId, MessageId } from "@supaterm/contracts";
import type { LegendListRef } from "@legendapp/list/react";
import { createRef, type ComponentProps, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

// These cases assert the end-follow decisions the timeline hands its list, so the list renders
// its rows plainly and reports whether it is asked to keep the end in view.
vi.mock(import("@legendapp/list/react"), async (original) => ({
  ...(await original()),
  LegendList: ((props: {
    data: ReadonlyArray<{ id: string }>;
    keyExtractor: (item: { id: string }) => string;
    renderItem: (args: { item: { id: string } }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    maintainScrollAtEnd?: unknown;
  }) => (
    <div
      data-testid="legend-list"
      data-maintain-scroll-at-end={props.maintainScrollAtEnd ? "enabled" : undefined}
    >
      {props.ListHeaderComponent}
      {props.data.map((item) => (
        <div key={props.keyExtractor(item)}>{props.renderItem({ item })}</div>
      ))}
      {props.ListFooterComponent}
    </div>
  )) as never,
}));

import { MessagesTimeline } from "./MessagesTimeline";

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const CREATED_AT = "2026-03-17T19:12:28.000Z";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;

let threadCount = 0;

function baseProps(): Omit<TimelineProps, "timelineEntries"> {
  threadCount += 1;
  return {
    isWorking: false,
    emptyPlaceholderInset: 0,
    listRef: createRef<LegendListRef | null>(),
    latestRun: null,
    turnDiffSummaries: [],
    runs: [],
    routeThreadKey: `environment-local:follow-thread-${threadCount}`,
    onOpenThread: () => {},
    onForkFromRun: async () => {},
    supportsConversationRollback: false,
    onRevertToTurnCount: () => {},
    isRevertingCheckpoint: false,
    onImageExpand: () => {},
    activeThreadEnvironmentId: ENVIRONMENT_ID,
    markdownCwd: undefined,
    resolvedTheme: "light",
    timestampFormat: "locale",
    workspaceRoot: undefined,
    anchorMessageId: null,
    onAnchorReady: () => {},
    onAnchorSizeChanged: () => {},
    contentInsetEndAdjustment: 0,
    liveFollowEnabled: true,
    onIsAtEndChange: () => {},
    onJumpToPinnedMessage: () => {},
  };
}

let fixtureScreen: Screen;
let container: HTMLDivElement;
const frames = new Map<number, FrameRequestCallback>();

async function flushFrames(count: number) {
  for (let index = 0; index < count; index += 1) {
    await act(async () => {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(0);
    });
  }
}

describe("MessagesTimeline end-follow", () => {
  it.each([
    { liveFollowEnabled: true, returnsToEnd: true },
    { liveFollowEnabled: false, returnsToEnd: false },
  ])(
    "returns output closed at the live edge to the end after rows stream in: $liveFollowEnabled",
    async ({ liveFollowEnabled, returnsToEnd }) => {
      await using _fixture = await setup();

      const props = baseProps();
      let timelineIsAtEnd = true;
      const scrollToEnd = vi.fn(() => {
        timelineIsAtEnd = true;
      });
      const anchorVisibleContent = vi.fn();
      props.listRef.current = {
        getState: () => ({ isAtEnd: timelineIsAtEnd, indexByKey: () => undefined }),
        getScrollableNode: () => null,
        scrollToEnd,
        cancelScroll: () => {},
        anchorVisibleContent,
      } as unknown as LegendListRef;
      const onToolOutputCollapsedAtEnd = vi.fn();
      await act(async () =>
        fixtureScreen.rerender(
          <MessagesTimeline
            {...props}
            liveFollowEnabled={liveFollowEnabled}
            onToolOutputCollapsedAtEnd={onToolOutputCollapsedAtEnd}
            timelineEntries={[
              {
                id: "tool-at-end",
                kind: "work",
                createdAt: CREATED_AT,
                entry: {
                  id: "tool-at-end",
                  createdAt: CREATED_AT,
                  label: "Run command",
                  tone: "tool",
                  toolLifecycleStatus: "completed",
                  detail: "Command output",
                },
              },
            ]}
          />,
        ),
      );
      const toggle = container.querySelector<HTMLElement>('[aria-expanded="false"]')!;
      await act(async () => toggle.click());
      await flushFrames(3);
      scrollToEnd.mockClear();
      expect(anchorVisibleContent).toHaveBeenCalledOnce();
      anchorVisibleContent.mockClear();

      await act(async () => toggle.click());
      // A close that ends back at the end holds no anchor against it.
      expect(anchorVisibleContent).toHaveBeenCalledTimes(returnsToEnd ? 0 : 1);
      // A streamed row lands below while the output closes.
      timelineIsAtEnd = false;
      await flushFrames(3);

      if (returnsToEnd) {
        expect(scrollToEnd).toHaveBeenCalledExactlyOnceWith({ animated: false });
      } else {
        expect(scrollToEnd).not.toHaveBeenCalled();
      }
      expect(onToolOutputCollapsedAtEnd).toHaveBeenCalledTimes(returnsToEnd ? 1 : 0);
    },
  );

  it("reports footer growth, which the list does not follow on its own", async () => {
    await using _fixture = await setup();
    const props = baseProps();
    const onFooterGrow = vi.fn();
    const renderFooter = (height: number) =>
      act(async () =>
        fixtureScreen.rerender(
          <MessagesTimeline
            {...props}
            timelineEntries={[]}
            footer={<div style={{ height }} />}
            onFooterGrow={onFooterGrow}
          />,
        ),
      );
    await renderFooter(16);
    await renderFooter(48);

    await vi.waitFor(() => expect(onFooterGrow).toHaveBeenCalledOnce());
  });

  it.each([
    { isWorking: false, isFollowingEnd: true, anchors: true },
    { isWorking: true, isFollowingEnd: false, anchors: true },
    { isWorking: true, isFollowingEnd: true, anchors: false },
  ])(
    "anchors a disclosure nested in a row unless a streaming turn follows the end: $isWorking, $isFollowingEnd",
    async ({ isWorking, isFollowingEnd, anchors }) => {
      await using _fixture = await setup();

      const props = baseProps();
      const cancelScroll = vi.fn();
      const anchorVisibleContent = vi.fn();
      props.listRef.current = {
        getState: () => ({ isAtEnd: true, isFollowingEnd, indexByKey: () => undefined }),
        getScrollableNode: () => null,
        cancelScroll,
        anchorVisibleContent,
      } as unknown as LegendListRef;
      const following = () =>
        container
          .querySelector('[data-testid="legend-list"]')
          ?.getAttribute("data-maintain-scroll-at-end") === "enabled";
      const text = Array.from({ length: 9 }, (_, index) =>
        index === 8
          ? "deep hidden detail only after expand"
          : `Line ${index + 1}: ${"verbose prompt content ".repeat(8).trim()}`,
      ).join("\n");
      await act(async () =>
        fixtureScreen.rerender(
          <MessagesTimeline
            {...props}
            isWorking={isWorking}
            timelineEntries={[
              {
                id: "entry-1",
                kind: "message",
                createdAt: CREATED_AT,
                message: {
                  id: MessageId.make("message-1"),
                  role: "user",
                  text,
                  runId: null,
                  createdAt: CREATED_AT,
                  updatedAt: CREATED_AT,
                  streaming: false,
                },
              },
            ]}
          />,
        ),
      );

      const toggle = await vi.waitFor(() => {
        const button = [...container.querySelectorAll("button")].find(
          (candidate) => candidate.textContent === "Show full message",
        );
        if (!button) throw new Error("The message has not folded yet");
        return button;
      });
      await act(async () => toggle.click());
      expect(following()).toBe(true);
      if (anchors) {
        expect(cancelScroll).toHaveBeenCalledOnce();
        expect(anchorVisibleContent).toHaveBeenCalledExactlyOnceWith({ key: "entry-1" });
      } else {
        expect(cancelScroll).not.toHaveBeenCalled();
        expect(anchorVisibleContent).not.toHaveBeenCalled();
      }
    },
  );
});

async function setup() {
  frames.clear();
  let nextFrame = 0;
  // Frames are stepped by hand so each assertion lands between two paints.
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frame) => {
    frames.delete(frame);
  });
  container = document.body.appendChild(document.createElement("div"));
  fixtureScreen = await renderUi(null, { container });

  const ownedScreen = fixtureScreen;
  return {
    async [Symbol.asyncDispose]() {
      await ownedScreen[Symbol.asyncDispose]();

      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}
