import { buildTriageAppPrompt, withTriagePrompt } from "@supaterm/shared/triagePrompt";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { GuestMessageId, RunId } from "@supaterm/contracts/baseSchemas";
import { ComposerContextId } from "@supaterm/contracts/composerContext";

import {
  resolveUserMessageFileCards,
  resolveUserMessagePresentation,
  resolveUserMessageGrouping,
  resolveUserMessageDelivery,
} from "./userMessage.ts";

describe("resolveUserMessageFileCards", () => {
  const file = {
    type: "file" as const,
    id: "report",
    name: "report.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
  };
  const record = {
    ...file,
    version: 1 as const,
    kind: "file" as const,
    contextId: ComposerContextId.make("report"),
    label: file.name,
    attachmentId: file.id,
  };
  const context = { version: 1 as const, records: [record] };
  const reference = "[report.pdf](supaterm-context://v1/file/report)";

  it("shows file cards for bare attachments and bound file references", () => {
    for (const text of ["", " \n", reference]) {
      expect(resolveUserMessageFileCards({ text, attachments: [file], context })).toEqual([file]);
    }
    expect(
      resolveUserMessageFileCards({
        text: `${reference}\n${reference}`,
        attachments: [file],
        context,
      }),
    ).toEqual([file]);
  });

  it("keeps words and unavailable or non-file references in the bubble", () => {
    for (const text of [
      `read ${reference}`,
      "[missing.pdf](supaterm-context://v1/file/missing)",
      "[report.pdf](supaterm-context://v1/mention/report)",
    ]) {
      expect(resolveUserMessageFileCards({ text, attachments: [file], context })).toBeNull();
    }
    expect(resolveUserMessageFileCards({ text: reference, attachments: [file] })).toBeNull();
    expect(
      resolveUserMessageFileCards({
        text: reference,
        attachments: [file],
        context: {
          version: 1,
          records: [
            {
              version: 1,
              kind: "file",
              contextId: record.contextId,
              label: file.name,
              payload: {},
            },
          ],
        },
      }),
    ).toBeNull();
    expect(
      resolveUserMessageFileCards({
        text: reference,
        attachments: [{ ...file, id: "other" }],
        context,
      }),
    ).toBeNull();
  });
});

describe("resolveUserMessagePresentation", () => {
  it("shows only the report when a feedback turn carries the playbook", () => {
    const prompt = buildTriageAppPrompt("/tmp/triage/2026-12-30T12-00-00-000Z/triage-playbook.md");
    const text = "The app froze.";
    expect(
      resolveUserMessagePresentation({ role: "user", text: withTriagePrompt(text, prompt) }).text,
    ).toBe(text);
    expect(resolveUserMessagePresentation({ role: "user", text: `${text} ${prompt}` }).text).toBe(
      `${text} ${prompt}`,
    );
  });

  it("shows a guest's own words, not the attributed text the agent reads", () => {
    expect(
      resolveUserMessagePresentation({
        role: "user",
        createdBy: "user",
        text: "Message from guest Sam, sent by the owner:\n\nWhy?",
        context: {
          guest: {
            guestMessageId: GuestMessageId.make("guest-message:one"),
            name: "Sam",
            text: "Why?",
          },
        },
      }),
    ).toEqual({ text: "Why?", attribution: "guest", scheduledTaskId: undefined });
  });

  it("attributes only agent-sent user messages", () => {
    const text = "Review this area";
    for (const message of [
      { role: "user", createdBy: "user" as const },
      { role: "user" },
      { role: "assistant", createdBy: "agent" as const },
    ]) {
      expect(resolveUserMessagePresentation({ ...message, text })).toEqual({
        text,
        attribution: null,
        scheduledTaskId: undefined,
      });
    }
    expect(resolveUserMessagePresentation({ role: "user", createdBy: "agent", text })).toEqual({
      text,
      attribution: "agent",
      scheduledTaskId: undefined,
    });
  });
});

it("keeps a waiting receipt visible as adjacent steers settle independently", () => {
  const message = {
    role: "user",
    text: "Follow up",
    runId: RunId.make("turn"),
    inputIntent: "steer",
  } as const;
  const receipts = (...statuses: Array<"completed" | "pending" | "cancelled" | "failed">) => {
    const rows = statuses.map((status) => ({ message, status }));
    return rows.map(({ status }, index) => {
      const { steerCount } = resolveUserMessageGrouping(index, (i) => rows[i]);
      return resolveUserMessageDelivery(message.inputIntent, status, steerCount, mSource)?.label;
    });
  };
  expect(receipts("pending", "pending", "pending")).toEqual([
    undefined,
    undefined,
    "3 steers waiting to be read",
  ]);
  expect(receipts("completed", "pending", "pending")).toEqual([
    "Steer",
    undefined,
    "2 steers waiting to be read",
  ]);
  expect(receipts("failed", "cancelled", "cancelled", "pending")).toEqual([
    "Not sent",
    "Cancelled",
    "Cancelled",
    "Steer waiting to be read",
  ]);
});

it("ends a steer group at a history gap or a change of turn", () => {
  const turn = RunId.make("turn");
  const rows = [turn, turn, turn, RunId.make("next"), null, null].map((runId) => ({
    message: { role: "user", text: "Follow up", inputIntent: "steer" as const, runId },
    status: "completed" as const,
  }));
  expect(
    rows.map(
      (_, index) =>
        resolveUserMessageGrouping(
          index,
          (i) => rows[i],
          (i) => i === 1,
        ).steerCount,
    ),
  ).toEqual([1, 0, 2, 1, 1, 1]);
});

describe("resolveUserMessageDelivery", () => {
  const steer = (status: "pending" | "completed") => ({
    role: "user",
    text: "steer",
    inputIntent: "steer" as const,
    projectedItem: { item: { status } },
  });

  it.each([
    { previous: "completed", label: { isSteer: true, state: "unread" } },
    { previous: "pending", label: null },
  ] as const)("labels an unread steer below a $previous one: $label", ({ previous, label }) => {
    const current = steer("pending");
    expect(
      resolveUserMessageDelivery({
        intent: current.inputIntent,
        status: current.projectedItem.item.status,
        continuesSteer: resolveUserMessageGrouping(current, steer(previous), undefined)
          .continuesSteer,
      }),
    ).toEqual(label);
  });
});

describe("withLiteralBareMarkers", () => {
  it.each([
    ["1.", "1\\."],
    ["-", "\\-"],
    ["##", "\\##"],
    [">", "\\>"],
    ["1.\r\n\n2)", "1\\.\r\n\n2\\)"],
  ])("keeps the typed marker of %j visible", (text, literal) => {
    expect(withLiteralBareMarkers(text)).toBe(literal);
  });

  it.each(["1. a\n2.", "# Title", "---"])("leaves %j as Markdown", (text) => {
    expect(withLiteralBareMarkers(text)).toBe(text);
  });
});
