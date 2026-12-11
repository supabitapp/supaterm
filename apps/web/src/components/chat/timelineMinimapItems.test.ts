import { EnvironmentId, MessageId, RunId, ThreadId, TurnItemId } from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";
import { serializeAssistantCitation } from "@supaterm/shared/assistantCitations";
import {
  formatComposerContextReference,
  toComposerContextId,
} from "@supaterm/shared/composerContextReferences";

import type { TimelineEntry } from "../../session-logic";
import { deriveMessagesTimelineRows } from "./MessagesTimeline.logic";
import { deriveTimelineMinimapItems, resolveTimelineMinimapPreview } from "./timelineMinimapItems";

function messageEntry(
  id: string,
  role: "user" | "assistant",
  text: string,
  createdAt: string,
): TimelineEntry {
  return {
    id: `${id}-entry`,
    kind: "message",
    createdAt,
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId: role === "assistant" ? RunId.make("turn-1") : null,
      createdAt,
      updatedAt: createdAt,
      streaming: false,
    },
  };
}

describe("deriveTimelineMinimapItems", () => {
  it("targets a pinned reply inside a collapsed turn and previews it", () => {
    const entries = [
      messageEntry("prompt", "user", "Build it", "2026-01-01T00:00:00Z"),
      messageEntry("plan", "assistant", "Deployment checklist", "2026-01-01T00:00:05Z"),
      messageEntry("final", "assistant", "Done", "2026-01-01T00:00:20Z"),
    ];
    const rows = deriveMessagesTimelineRows({
      timelineEntries: entries,
      isWorking: false,
      activeTurnStartedAt: null,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    const pin = {
      itemId: TurnItemId.make("plan-item"),
      messageId: MessageId.make("plan"),
      sourceThreadId: ThreadId.make("thread-1"),
      role: "assistant" as const,
      preview: "Deployment checklist",
      sentAt: "2026-01-01T00:00:05Z",
    };

    expect(rows.some((row) => row.kind === "message" && row.message.id === pin.messageId)).toBe(
      false,
    );
    expect(deriveTimelineMinimapItems(rows, entries, [pin])).toEqual([
      expect.objectContaining({
        userText: "Build it",
        assistantText: "Deployment checklist",
        pin,
      }),
    ]);
  });
});

describe("resolveTimelineMinimapPreview", () => {
  it("previews a quote, a context chip and a file link in the user's message as their text", () => {
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("assistant-1"),
      text: "Array[int](0) misses on a cold start.",
      start: 0,
      end: 37,
      prefix: "",
      suffix: "",
      comment: "why *twice*?",
    });
    const file = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("init"),
      label: "__init__.py",
    });
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      pin: null,
      userText: `${quote}\nWhere do ${file} and [math.ts](src/math.ts) cover this **now**?`,
      assistantText: null,
    });
    expect(preview?.userText).toBe(
      "Array[int](0) misses on a cold start. Comment: why *twice*? Where do __init__.py and math.ts cover this now?",
    );
  });
  it("keeps single tildes as the user message bubble shows them", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: "Deploy takes 2~3 days, review 4~5 days",
      assistantText: null,
      pin: null,
    });
    expect(preview?.userText).toBe("Deploy takes 2~3 days, review 4~5 days");
  });
  it("leaves out a GitHub alert marker the message shows as the callout's label", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: "> [!NOTE]\n> Run the tests first.",
      assistantText: "Done.\n\n> [!warning]\n> The cache is cold.\n\n> [!TIP] Keep this.",
      pin: null,
    });
    expect(preview?.userText).toBe("Run the tests first.");
    expect(preview?.assistantText).toBe("Done. The cache is cold. [!TIP] Keep this.");
  });
});
