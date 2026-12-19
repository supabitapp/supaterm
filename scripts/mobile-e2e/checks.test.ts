import { describe, expect, it } from "@effect/vitest";

import { matchesDevice, measure } from "./poses.ts";
import {
  composerChecks,
  decodeSnapshot,
  settingsChecks,
  environmentChecks,
  pairingChecks,
  pullRequestsHeading,
  layoutChecks,
  type Snapshot,
  type SnapshotNode,
} from "./checks.ts";

const APP = "com.supaterm.mobile.dev";
const node = (index: number, fields: Omit<SnapshotNode, "index">): SnapshotNode => ({
  index,
  hittable: true,
  kind: "button",
  ...fields,
});

const failing = (snapshot: Snapshot) =>
  Object.fromEntries(
    layoutChecks(snapshot, APP)
      .filter((item) => !item.pass)
      .map((item) => [item.name, item.detail]),
  );

describe("layoutChecks", () => {
  it("flags broken chrome but not scrolled content, nested controls or duplicates", () => {
    const snapshot: Snapshot = {
      appBundleId: APP,
      viewport: { width: 400, height: 800 },
      nodes: [
        node(0, {
          kind: "application",
          hittable: false,
          rect: { x: 0, y: 0, width: 400, height: 800 },
        }),
        node(1, {
          kind: "scroll-area",
          parentIndex: 0,
          rect: { x: 0, y: 0, width: 400, height: 700 },
        }),
        node(2, {
          label: "Row past the edge",
          parentIndex: 1,
          rect: { x: 0, y: 680, width: 400, height: 60 },
        }),
        node(3, { label: "Send", parentIndex: 0, rect: { x: 340, y: 770, width: 80, height: 40 } }),
        node(4, {
          label: "Card",
          parentIndex: 0,
          rect: { x: 10, y: 100, width: 200, height: 100 },
        }),
        node(5, { label: "Inner", parentIndex: 4, rect: { x: 20, y: 110, width: 50, height: 40 } }),
        node(6, { label: "Twin", parentIndex: 0, rect: { x: 10, y: 300, width: 80, height: 40 } }),
        node(7, { label: "Twin", parentIndex: 0, rect: { x: 10, y: 300, width: 80, height: 40 } }),
        node(8, {
          label: "Plan",
          parentIndex: 0,
          rect: { x: 100, y: 400, width: 100, height: 40 },
        }),
        node(9, {
          label: "Stop",
          parentIndex: 0,
          rect: { x: 120, y: 405, width: 100, height: 40 },
        }),
        node(10, {
          kind: "text-field",
          label: "Message",
          parentIndex: 0,
          rect: { x: 0, y: 600, width: 300, height: 40 },
        }),
        node(12, {
          label: "Row of a covered screen",
          parentIndex: 1,
          rect: { x: 100, y: 400, width: 100, height: 40 },
        }),
        node(11, {
          kind: "keyboard",
          hittable: false,
          rect: { x: 0, y: 500, width: 400, height: 300 },
        }),
      ],
    };

    expect(failing(snapshot)).toEqual({
      "no control cut off by the screen edge": '"Send" at 340,770 80×40',
      "no controls stacked on each other": '"Plan" and "Stop"',
      "no input under the keyboard": '"Message" at 0,600 300×40',
    });
  });
});

const viewport = { width: 390, height: 844 };
const control = (index: number, label: string, y: number, x = 16, width = 358) =>
  node(index, { label, rect: { x, y, width, height: 44 } });

describe("workspace and connection layout", () => {
  it("requires the Pull requests screen heading even when a tab has the same label", () => {
    const tab = control(1, "Pull requests", 770);
    const heading = { ...control(2, "Pull requests", 80), kind: "text" };
    expect(pullRequestsHeading({ viewport, nodes: [tab] })).toBeUndefined();
    expect(
      pullRequestsHeading({ viewport, nodes: [tab, { ...heading, visibleToUser: false }] }),
    ).toBeUndefined();
    expect(pullRequestsHeading({ viewport, nodes: [tab, heading] })).toEqual(heading);
  });

  it("distinguishes a visible settings list from a shifted row or one behind another pane", () => {
    const rows = [
      control(1, "Environments, 3", 110),
      control(2, "General", 190),
      control(3, "Appearance", 240),
    ];
    const settings = (row: SnapshotNode) =>
      settingsChecks({ viewport, nodes: [...rows, row] })[0]?.pass;
    const threads = control(4, "Thread rows", 290);
    expect(settings(threads)).toBe(true);
    expect(settings(control(4, "Thread rows", 281))).toBe(false);
    expect(settings({ ...threads, visibleToUser: false })).toBe(false);
    expect(settings(control(4, "Thread rows", 290, 40))).toBe(false);
  });

  it("requires separate controls in the same machine row, even across different parents", () => {
    const checkRow = (toggle: SnapshotNode) =>
      environmentChecks({
        viewport,
        nodes: [
          control(0, "Connect an environment", 48, 314, 44),
          control(1, "Manage Studio Laptop", 148, 16, 200),
          control(2, "Unpin Studio Laptop", 148, 240, 44),
          { ...toggle, parentIndex: 7 },
        ],
      }).every((item) => item.pass);
    const label = "Enable Studio Laptop";
    expect(checkRow(control(3, label, 148, 292, 63))).toBe(true);
    expect(checkRow(control(3, label, 148, 282, 63))).toBe(false);
    expect(checkRow(control(3, label, 244, 292, 63))).toBe(false);
    expect(checkRow(control(3, "Enable Basement Tower", 148, 292, 63))).toBe(false);
  });

  it("distinguishes a phone profile from a foldable with the same model prefix", () => {
    expect(matchesDevice("Pixel_10_Pro_API_36", "Pixel 10 Pro")).toBe(true);
    expect(matchesDevice("Pixel_10_Pro_Fold_API_36", "Pixel 10 Pro")).toBe(false);
    expect(matchesDevice("Pixel_10_Pro_Fold_API_36", "Pixel 10 Pro Fold")).toBe(true);
    expect(matchesDevice("iPad Pro 13-inch (M5) (16GB)", "iPad Pro 13-inch (M5)")).toBe(true);
  });

  it("uses Android content descriptions for editable pairing fields and checks density", () => {
    const snapshot = decodeSnapshot({
      viewport: { width: 1080, height: 1920 },
      androidSnapshot: { pixelDensity: 3 },
      nodes: ["Address", "Code"].map((contentDescription, i) => ({
        ...control(i, "hint", 600 + i * 156, 160, 800),
        editable: true,
        contentDescription,
      })),
    });
    expect(measure(snapshot, "android")).toMatchObject({
      id: "android-small",
      dimensions: "360×640 dp",
    });
    expect(measure({ ...snapshot, androidSnapshot: { pixelDensity: 1.8 } }, "android").id).toBe(
      "android-medium",
    );
    expect(pairingChecks(snapshot)[0]?.pass).toBe(true);
    expect(
      pairingChecks({
        ...snapshot,
        nodes: snapshot.nodes.map((n) => ({ ...n, editable: false })),
      })[0]?.pass,
    ).toBe(false);
  });

  it("fails a composer whose bottom slips under the measured keyboard, even by a few points", () => {
    const typing = (y: number) =>
      composerChecks(
        {
          viewport,
          keyboard: { kind: "visible", frame: { x: 0, y: 500, width: 390, height: 344 } },
          nodes: [{ ...control(1, "Message", y), kind: "text-view" }],
        },
        true,
      ).every((item) => item.pass);
    expect(typing(456)).toBe(true);
    expect(typing(460)).toBe(false);
  });

  it("detects a visible error screen and ignores keyboard buttons under system bars", () => {
    const snapshot = {
      viewport,
      nodes: [
        { ...control(1, "Status", 0), systemBar: "status" },
        control(2, "Open settings", 5),
        { ...control(3, "Next", 5), keyboardOwned: true },
        { ...control(4, "Scrolled message", 0), kind: "group", clickable: false },
        { ...control(5, "Render Error", 90), kind: "text" },
        { ...control(6, "Syntax Error", 150), kind: "text", visibleToUser: false },
      ],
    };
    expect(failing(snapshot)).toEqual({
      "no error screen": "Render Error",
      "no control under a system bar": '"Open settings" at 16,5 358×44',
    });
  });
});
