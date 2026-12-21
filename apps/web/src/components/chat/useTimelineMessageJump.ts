import {
  createMessageJumpRunner,
  type MessageJump,
  type MessageJumpHandlers,
} from "@supaterm/client-runtime/message-jump";
import type { ThreadHistoryControls } from "@supaterm/client-runtime/thread-history-prefetch";
import { useEffect, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import type { TimelineEntry } from "../../session-logic";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export function useTimelineMessageJump({
  jump,
  viewport,
  prefersReducedMotion,
  entries,
  rows,
  listReady,
  historyControls,
  handlers,
}: {
  jump: MessageJump | null;
  viewport: HTMLElement | null;
  prefersReducedMotion: boolean;
  entries: ReadonlyArray<TimelineEntry>;
  rows: ReadonlyArray<MessagesTimelineRow>;
  listReady: boolean;
  historyControls: ThreadHistoryControls | undefined;
  handlers: Omit<MessageJumpHandlers, "scroll"> & {
    scroll: (index: number) => Promise<void> | undefined;
  };
}) {
  const [advance] = useState(createMessageJumpRunner);
  const highlightTarget = useStableCallback((request: MessageJump) => {
    if (request !== jump) return;
    const row = viewport?.querySelector(
      `[data-message-role][data-message-id="${CSS.escape(request.messageId)}"]`,
    );
    const target = row?.querySelector("[data-user-message-bubble], [data-assistant-message-body]");
    const backgroundColor = "color-mix(in oklab, var(--info) 12%, var(--background))";
    target?.animate(
      [{ backgroundColor }, { backgroundColor, offset: prefersReducedMotion ? 1 : 0.45 }],
      { duration: 1100, easing: "ease-out" },
    );
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drives the message jump runner, which scrolls the list or loads older history until the target renders
  useEffect(() => {
    if (!jump || !listReady) return;
    advance(
      jump,
      {
        rowIndex: rows.findIndex(
          (row) => row.kind === "message" && row.message.id === jump.messageId,
        ),
        loaded: entries.some(
          (entry) => entry.kind === "message" && entry.message.id === jump.messageId,
        ),
        cursor: entries[0]?.id ?? "first",
        history: historyControls,
      },
      {
        ...handlers,
        scroll: (index) => {
          void handlers.scroll(index)?.then(() => highlightTarget(jump));
        },
      },
    );
  }, [advance, entries, handlers, highlightTarget, historyControls, jump, listReady, rows]);
}
