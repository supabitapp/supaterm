import { expect, it } from "vite-plus/test";
import { resolveThreadListRowStatusLabel } from "./thread-list-row-status";

const state = {
  isUnread: false,
  goalActive: false,
};

it.each([
  ["working", "Working"],
  ["waiting", "Waiting"],
  ["approval", "Approval"],
  ["input", "Input"],
  ["failed", "Failed"],
  ["limited", "Limited"],
  ["ready", undefined],
] as const)("labels a %s row %s", (status, label) => {
  expect(resolveThreadListRowStatusLabel({ ...state, status })).toBe(label);
});

it.each([
  ["connecting", "Connecting"],
  ["reconnecting", "Reconnecting"],
  ["offline", "Offline"],
] as const)("names cached running work's %s environment", (status, label) => {
  expect(resolveThreadListRowStatusLabel({ ...state, status, isUnread: true })).toBe(label);
});

it("labels an active goal and an unread completion", () => {
  expect(resolveThreadListRowStatusLabel({ ...state, status: "working", goalActive: true })).toBe(
    "Goal",
  );
  expect(resolveThreadListRowStatusLabel({ ...state, status: "ready", isUnread: true })).toBe(
    "Ready",
  );
});
