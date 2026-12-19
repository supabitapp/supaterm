import { expect, it } from "vite-plus/test";
import { resolveThreadListRowStatusLabel } from "./thread-list-row-status";

const state = {
  isUnread: false,
  goalActive: false,
  mutedClassName: "text-drawer-foreground-muted",
};

it.each([
  ["working", "Working"],
  ["waiting", "Waiting"],
  ["approval", "Approval"],
  ["input", "Input"],
  ["request", "Request"],
  ["failed", "Failed"],
  ["limited", "Limited"],
  ["ready", undefined],
] as const)("labels a %s row %s", (status, label) => {
  expect(resolveThreadListRowStatusLabel({ ...state, status })?.label).toBe(label);
});

it.each([
  ["connecting", "Connecting"],
  ["reconnecting", "Reconnecting"],
  ["offline", "Offline"],
] as const)("names cached running work's %s environment", (status, label) => {
  expect(resolveThreadListRowStatusLabel({ ...state, status, isUnread: true })).toEqual({
    label,
    className: state.mutedClassName,
  });
});

it("labels an active goal and an unread completion", () => {
  expect(
    resolveThreadListRowStatusLabel({ ...state, status: "working", goalActive: true })?.label,
  ).toBe("Goal");
  expect(
    resolveThreadListRowStatusLabel({ ...state, status: "ready", isUnread: true })?.label,
  ).toBe("Ready");
});

it.each(["text-drawer-foreground-muted", "text-foreground-muted"])(
  "uses %s for waiting rows",
  (mutedClassName) => {
    const waiting = resolveThreadListRowStatusLabel({
      ...state,
      status: "waiting",
      mutedClassName,
    });

    expect(waiting?.className).toBe(mutedClassName);
  },
);
