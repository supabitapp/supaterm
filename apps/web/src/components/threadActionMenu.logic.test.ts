import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@supaterm/contracts/ipc";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isDone: false,
  autoMarkDoneEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isDone: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "reopen",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-mark-done",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "mark-done",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-mark-done",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("offers auto-mark-done as a submenu with the current option checked", () => {
    for (const build of [buildThreadActionMenuItems, buildSidebarThreadMenuItems]) {
      const choices = (autoMarkDoneEnabled: boolean) =>
        build({ ...baseState, autoMarkDoneEnabled, confirmsDelete: true })
          .find((item) => item.id === "auto-mark-done")
          ?.children?.map((child) => [child.id, child.checked]);
      expect(choices(true), build.name).toEqual([
        ["auto-mark-done:enabled", true],
        ["auto-mark-done:disabled", false],
      ]);
      expect(choices(false), build.name).toEqual([
        ["auto-mark-done:enabled", false],
        ["auto-mark-done:disabled", true],
      ]);
    }
    const items = buildThreadActionMenuItems(baseState);
    expect(items[items.findIndex((item) => item.id === "mark-unread") + 1]?.id).toBe(
      "auto-mark-done",
    );
  });

  it("offers pinning the thread's project beside Project settings where it can", () => {
    const ids = (state: ThreadActionMenuState) =>
      buildThreadActionMenuItems(state).map((item) => item.id);
    const after = (state: ThreadActionMenuState) =>
      ids(state)[ids(state).indexOf("project-settings") + 1];
    expect(after({ ...baseState, projectPinned: false })).toBe("pin-project");
    expect(after({ ...baseState, projectPinned: true })).toBe("unpin-project");
    expect(ids({ ...baseState, projectPinned: null })).not.toContain("pin-project");
    expect(ids(baseState)).not.toContain("unpin-project");
    expect(
      buildThreadActionMenuItems({ ...baseState, canOperate: false, projectPinned: false }).find(
        (item) => item.id === "pin-project",
      )?.disabled,
    ).toBe(true);
  });

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it("offers Stop and mark as Done for an in-progress run only to clients that can stop it", () => {
    const ids = buildThreadActionMenuItems({ ...baseState, runBlocksDone: true }).map(
      (item) => item.id,
    );
    expect(ids).toContain("stop-and-mark-done");
    expect(ids).not.toContain("mark-done");
    const triageOnly = buildThreadActionMenuItems({
      ...baseState,
      runBlocksDone: true,
      canOperate: false,
      canTriage: true,
    });
    expect(triageOnly.find((item) => item.id === "stop-and-mark-done")?.disabled).toBe(true);
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it("keeps project settings, guest sharing, copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      shortcutLabel: (command) => (command === "thread.mark-done" ? "⌘D" : null),
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    expect(items.find((item) => item.id === "mark-done")?.detail).toBe("⌘D");
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "auto-mark-done",
      "auto-mark-done:enabled",
      "auto-mark-done:disabled",
      "rename",
      "regenerate-title",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "archive",
      "delete",
    ]);
  });
});
