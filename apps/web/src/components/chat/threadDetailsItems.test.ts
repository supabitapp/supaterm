import { describe, expect, it } from "vite-plus/test";

import {
  isDefaultThreadDetailsVisibility,
  moveThreadDetailsBlock,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
  withoutParentCheckoutItems,
} from "./threadDetailsItems";

const usage = THREAD_DETAILS_ITEMS.find((item) => item.id === "usage")!;
const servers = THREAD_DETAILS_ITEMS.find((item) => item.id === "servers")!;

describe("thread details items", () => {
  it.each([
    { items: {}, usage: false },
    { items: { usage: true }, usage: true },
    { items: { usage: true, retired: false }, usage: true },
  ])("resolves Usage limits from sparse overrides: %o", (row) => {
    const visibility = resolveThreadDetailsVisibility({ threadDetailsItems: row.items });
    expect(visibility.usage).toBe(row.usage);
    expect(visibility.servers).toBe(true);
    expect(visibility.context).toBe(true);
  });

  it("stores only choices that differ from the default", () => {
    const none = { threadDetailsItems: {} };
    expect(setThreadDetailsItem(none, usage, true)).toEqual({ usage: true });
    expect(setThreadDetailsItem({ threadDetailsItems: { usage: true } }, usage, false)).toEqual({});

    const hidden = { threadDetailsItems: { servers: false } };
    expect(setThreadDetailsItem(hidden, servers, true)).toEqual({});
    expect(isDefaultThreadDetailsVisibility(resolveThreadDetailsVisibility(hidden))).toBe(false);
  });

  it("leaves the parent checkout's controls out of a side chat's card", () => {
    const visibility = withoutParentCheckoutItems(
      resolveThreadDetailsVisibility({ threadDetailsItems: {} }),
    );
    expect(visibility).toMatchObject({ environment: false, branch: false });
    expect(visibility).toMatchObject({ openIn: true, context: true, sideChats: true });
  });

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
