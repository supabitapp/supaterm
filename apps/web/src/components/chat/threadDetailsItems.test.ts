import { describe, expect, it } from "vite-plus/test";

import {
  moveThreadDetailsBlock,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
  withoutParentCheckoutItems,
} from "./threadDetailsItems";

describe("thread details items", () => {
  it.each([
    { items: { usage: true }, usage: true, repositories: true },
    {
      items: { usage: true, retired: false, gitActions: false },
      usage: true,
      repositories: false,
    },
  ])("resolves items from sparse overrides: %o", (row) => {
    const visibility = resolveThreadDetailsVisibility({ threadDetailsItems: row.items });
    expect(visibility.usage).toBe(row.usage);
    expect(visibility.servers).toBe(true);
    expect(visibility.context).toBe(true);
    expect(visibility.gitActions).toBe(false);
    expect(visibility.branch).toBe(true);
    expect(visibility.changes).toBe(true);
    expect(visibility.repositories).toBe(row.repositories);
  });

  it("leaves the parent checkout's controls out of a side chat's card", () => {
    const visibility = withoutParentCheckoutItems(
      resolveThreadDetailsVisibility({ threadDetailsItems: {} }),
    );
    expect(visibility).toMatchObject({ environment: false, branch: false });
    expect(visibility).toMatchObject({ openIn: true, context: true, sideChats: true });
  });

  it.each([{}, { gitActions: false }, { gitActions: true, repositories: false }])(
    "keeps Repositories where it was when Git actions changes: %o",
    (items) => {
      const settings = { threadDetailsItems: items };
      const before = resolveThreadDetailsVisibility(settings);
      const gitActions = THREAD_DETAILS_ITEMS.find((item) => item.id === "gitActions")!;
      const after = resolveThreadDetailsVisibility({
        ...settings,
        threadDetailsItems: setThreadDetailsItem(settings, gitActions, !before.gitActions),
      });
      expect(after.gitActions).toBe(!before.gitActions);
      expect(after.repositories).toBe(before.repositories);
    },
  );

  it("orders blocks from the saved list, keeping unknown ids out and missing ones near their default neighbor", () => {
    expect(
      resolveThreadDetailsOrder({
        threadDetailsOrder: ["relationships", "retired", "environment", "branch", "relationships"],
      }),
    ).toEqual([
      "relationships",
      "tasks",
      "usage",
      "machineLoad",
      "environment",
      "openIn",
      "scripts",
      "branch",
      "git",
      "repositories",
      "artifacts",
      "context",
      "servers",
      "automations",
    ]);
  });

  it("saves an order equal to the default as empty", () => {
    const order = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
    const moved = moveThreadDetailsBlock(order, "usage", "environment");
    expect(moved[0]).toBe("usage");
    expect(
      moveThreadDetailsBlock(
        resolveThreadDetailsOrder({ threadDetailsOrder: moved }),
        "usage",
        "tasks",
      ),
    ).toEqual([]);
    expect(moveThreadDetailsBlock(order, "environment", "openIn").slice(0, 2)).toEqual([
      "openIn",
      "environment",
    ]);
  });
});
