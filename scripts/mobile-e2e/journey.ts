// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - Host-side device automation.

import * as NodePath from "node:path";
import * as NodeFSP from "node:fs/promises";
import * as NodeProcess from "node:process";

import {
  check,
  type Check,
  describeRect,
  findLabel,
  keyboardRect,
  layoutChecks,
  type Rect,
  type Snapshot,
  type SnapshotNode,
  tabBarRect,
} from "./checks.ts";
import { BUNDLE_ID } from "./build.ts";
import type { Device } from "./device.ts";
import { delay } from "./process.ts";
import { lagCheck } from "./video.ts";

export interface StepResult {
  readonly name: string;
  readonly checks: ReadonlyArray<Check>;
  readonly screenshot?: string;
  readonly video?: string;
  readonly lagFrame?: string;
}
const THREAD_TITLE = /Explain why a machine is offline/;
const BACK = /^(Back|Navigate up|Go back)$/i;

const backButton = (snapshot: Snapshot) =>
  snapshot.nodes.find((node) => node.identifier === "BackButton") ?? findLabel(snapshot, BACK);
const composer = (snapshot: Snapshot) =>
  snapshot.nodes
    .filter(
      (node) =>
        (node.kind === "text-field" || node.kind === "text-view" || node.editable === true) &&
        node.rect &&
        node.rect.y < snapshot.viewport.height &&
        node.bundleId !== "com.android.systemui",
    )
    .toSorted((a, b) => b.rect!.y - a.rect!.y)[0];
const threadRow = (snapshot: Snapshot) => findLabel(snapshot, THREAD_TITLE);

const inside = (rect: Rect | undefined, snapshot: Snapshot) =>
  rect !== undefined &&
  rect.x >= 0 &&
  rect.y >= 0 &&
  rect.x + rect.width <= snapshot.viewport.width + 1 &&
  rect.y + rect.height <= snapshot.viewport.height + 1;

const topBand = (snapshot: Snapshot): Rect => ({
  x: snapshot.viewport.width * 0.25,
  y: snapshot.viewport.height * 0.03,
  width: snapshot.viewport.width * 0.5,
  height: snapshot.viewport.height * 0.09,
});

export async function runJourney(
  device: Device,
  directory: string,
  pair: () => Promise<string>,
  steps: StepResult[],
): Promise<void> {
  const phone = device.pose.form === "phone";
  const tap = async (node: SnapshotNode | undefined, label: string) => {
    if (!node?.ref || !node.rect) throw new Error(`no ${label} to tap`);
    await device
      .agent(["press", `@${node.ref}`])
      .catch(() =>
        device.agent([
          "press",
          String(Math.round(node.rect!.x + node.rect!.width / 2)),
          String(Math.round(node.rect!.y + node.rect!.height / 2)),
        ]),
      );
  };

  const capture = async (
    name: string,
    snapshot: Snapshot,
    expectations: ReadonlyArray<Check> = [],
    extra: Partial<StepResult> = {},
  ) => {
    const screenshot = NodePath.join(directory, `${steps.length + 1}-${name}.png`);
    await device.screenshot(screenshot);
    await NodeFSP.writeFile(
      screenshot.replace(/\.png$/, ".json"),
      JSON.stringify(snapshot, null, 2),
    );
    const step = {
      name,
      checks: [...layoutChecks(snapshot, BUNDLE_ID), ...expectations],
      screenshot,
      ...extra,
    };
    steps.push(step);
    return step;
  };
  const loaded = (snapshot: Snapshot) =>
    findLabel(snapshot, /Add environment|New (chat|thread)/i) !== undefined;
  const errorDialog = (snapshot: Snapshot) =>
    findLabel(snapshot, /^(Dismiss|OK|Close)$/) !== undefined
      ? findLabel(snapshot, /^Could not|failed|went wrong/i)
      : undefined;
  const systemDialog = (snapshot: Snapshot) =>
    snapshot.nodes.find(
      (node) =>
        node.bundleId === "android" &&
        node.identifier === "android:id/alertTitle" &&
        /^(System UI|Google Play services) isn't responding$/.test(node.label ?? ""),
    );
  const launchFailure = (snapshot: Snapshot) =>
    findLabel(snapshot, /^(There was a problem loading the project\.?|Failed to load app from)/i);
  let dialogs = 0;
  let systemDialogs = 0;
  const settle = async (
    ready: (snapshot: Snapshot) => boolean,
    label: string,
    timeoutMs: number,
  ) => {
    for (;;) {
      const launch = await device.waitFor(
        (snapshot) =>
          ready(snapshot) ||
          errorDialog(snapshot) !== undefined ||
          launchFailure(snapshot) !== undefined ||
          systemDialog(snapshot) !== undefined,
        label,
        timeoutMs,
      );
      const failure = launchFailure(launch);
      if (failure) {
        const message = launch.nodes
          .flatMap((node) => (node.label ? [node.label] : []))
          .filter((label) => /problem loading|Failed to load app from/i.test(label))
          .join("; ");
        await capture("launch failure", launch, [check("app loaded", false, message)]);
        throw new Error(message);
      }
      const system = systemDialog(launch);
      if (system) {
        const evidence = NodePath.join(directory, `startup-dialog-${systemDialogs + 1}`);
        await device.screenshot(`${evidence}.png`);
        await NodeFSP.writeFile(`${evidence}.json`, JSON.stringify(launch, null, 2));
        if (systemDialogs >= 2) throw new Error(`${system.label} during device startup`);
        NodeProcess.stderr.write(`[mobile-e2e] ${device.pose.id}: waiting for ${system.label}\n`);
        systemDialogs++;
        await device.tapSystemDialogWait(launch);
        continue;
      }
      const dialog = errorDialog(launch);
      if (!dialog || dialogs >= 3) return launch;
      dialogs++;
      await capture("launch error", launch, [
        check("no error dialog on launch", false, dialog.label ?? "error dialog"),
      ]);
      await device.agent(["press", `label="${findLabel(launch, /^(Dismiss|OK|Close)$/)!.label}"`]);
      await delay(1_000);
    }
  };
  await settle(loaded, "the app to load", 180_000);
  if (device.pose.fold) await device.agent(["fold", device.pose.fold]);
  let threads: Snapshot | null = null;
  for (let attempt = 1; attempt <= 2 && !threads; attempt++) {
    const pairing = new URLSearchParams({ pairingUrl: await pair(), autoConnect: "1" });
    await device.openUrl(`supaterm-dev://connections/new?${pairing}`);
    threads = await settle(
      (snapshot) => threadRow(snapshot) !== undefined,
      "the paired thread list",
      60_000,
    )
      .then((snapshot) => (threadRow(snapshot) ? snapshot : null))
      .catch(() => null);
  }
  if (!threads) throw new Error("the app did not show the fixture threads after pairing");
  await delay(1_000);
  threads = await device.orient(device.pose.landscape ? "landscape" : "portrait");
  const tabs = tabBarRect(threads);
  const wide = threads.viewport.width > threads.viewport.height;
  await capture("threads", threads, [
    check(
      device.pose.landscape ? "in landscape" : "in portrait",
      wide === Boolean(device.pose.landscape),
      `${Math.round(threads.viewport.width)}×${Math.round(threads.viewport.height)}`,
    ),
    check("thread list visible", threadRow(threads) !== undefined, "fixture threads"),
    ...(phone ? [check("tab bar visible", inside(tabs, threads), describeRect(tabs))] : []),
  ]);

  const { path: opening, result: thread } = await device.recorded(
    directory,
    "open-thread",
    async () => {
      await tap(threadRow(await device.snapshot()), "thread row");
      return device.waitFor(
        (snapshot) => composer(snapshot) !== undefined && threadRow(snapshot) !== undefined,
        "the thread screen",
      );
    },
  );
  const pushed = phone || backButton(thread) !== undefined;
  const bottomTabs = pushed && tabs && tabs.width > tabs.height ? tabs : undefined;
  const openLag = bottomTabs
    ? await lagCheck(
        "no tabs over the entering thread (video)",
        {
          video: opening,
          nav: topBand(threads),
          chrome: bottomTabs,
          viewport: threads.viewport,
        },
        NodePath.join(directory, "open-thread-lag.png"),
      )
    : null;
  // The thread can still be animating in when the composer first appears.
  await device.agent(["wait", "stable", "1000", "30000"]);
  const settled = await device.snapshot();
  await capture(
    "thread",
    settled,
    [
      check(
        "composer inside the screen",
        inside(composer(settled)?.rect, settled),
        describeRect(composer(settled)?.rect),
      ),
      ...(phone ? [check("back button visible", backButton(settled) !== undefined, "back")] : []),
      ...(bottomTabs
        ? [
            check(
              "tab bar hidden",
              tabBarRect(settled) === undefined,
              describeRect(tabBarRect(settled)),
            ),
          ]
        : []),
      ...(openLag ? [openLag.check] : []),
    ],
    {
      video: opening,
      ...(openLag?.frame ? { lagFrame: openLag.frame } : {}),
    },
  );

  const input = composer(settled)!;
  const swipeX = Math.round(input.rect!.x + input.rect!.width / 2);
  const swipeTop = Math.round(settled.viewport.height * 0.25);
  const swipeBottom = Math.round(Math.min(input.rect!.y - 30, settled.viewport.height * 0.7));
  await device.agent([
    "swipe",
    String(swipeX),
    String(swipeTop),
    String(swipeX),
    String(swipeBottom),
  ]);
  await delay(800);
  await capture("scrolled up", await device.snapshot());
  await device.agent([
    "swipe",
    String(swipeX),
    String(swipeBottom),
    String(swipeX),
    String(swipeTop),
  ]);
  await delay(800);

  await tap(composer(await device.snapshot()), "composer");
  await device.agent(["type", "Checking the composer above the keyboard"]);
  await delay(1_200);
  const typing = await device.snapshot();
  await capture("typing", typing, [
    check(
      "keyboard visible",
      keyboardRect(typing) !== undefined,
      describeRect(keyboardRect(typing)),
    ),
    check(
      "composer visible while typing",
      inside(composer(typing)?.rect, typing),
      describeRect(composer(typing)?.rect),
    ),
    check(
      "composer above the keyboard",
      keyboardRect(typing) === undefined ||
        (composer(typing)?.rect?.y ?? Infinity) < keyboardRect(typing)!.y,
      `composer ${describeRect(composer(typing)?.rect)}, keyboard ${describeRect(keyboardRect(typing))}`,
    ),
  ]);
  // iOS refuses `keyboard dismiss` while its keyboard is up. iPad keyboards have a Hide keyboard
  // key; on iPhone, dragging the conversation down hides it, as the feed does for a person.
  await device.agent(["keyboard", "dismiss"]).catch(async () => {
    const current = await device.snapshot();
    const hide = findLabel(current, /^Hide keyboard$/);
    if (hide) return tap(hide, "hide keyboard");
    const bottom = keyboardRect(current)?.y ?? current.viewport.height;
    const x = String(Math.round(current.viewport.width / 2));
    await device.agent([
      "swipe",
      x,
      String(Math.round(bottom * 0.35)),
      x,
      String(Math.round(bottom * 0.9)),
    ]);
  });
  await delay(800);

  if (pushed) {
    const { path: back, result: list } = await device.recorded(directory, "back", async () => {
      const current = await device.snapshot();
      const button = backButton(current);
      if (button) await tap(button, "back button");
      else await device.agent(["back"]);
      return device.waitFor(
        (snapshot) => backButton(snapshot) === undefined && threadRow(snapshot) !== undefined,
        "the thread list",
      );
    });
    const backLag = bottomTabs
      ? await lagCheck(
          "tabs return with the list (video)",
          {
            video: back,
            nav: topBand(list),
            chrome: bottomTabs,
            viewport: list.viewport,
          },
          NodePath.join(directory, "back-lag.png"),
          // UIKit's floating tab bar cross-fades in about two frames behind the list it returns with.
          device.pose.platform === "ios" ? 3 : undefined,
        )
      : null;
    await capture(
      "back",
      list,
      [
        check("tab bar back", inside(tabBarRect(list), list), describeRect(tabBarRect(list))),
        ...(backLag ? [backLag.check] : []),
      ],
      {
        video: back,
        ...(backLag?.frame ? { lagFrame: backLag.frame } : {}),
      },
    );
  }
  await tap(findLabel(await device.snapshot(), /^(Settings|Open settings)$/), "settings button");
  const settings = await device.waitFor(
    (snapshot) => findLabel(snapshot, /^Appearance$/) !== undefined,
    "settings",
  );
  await capture("settings", settings);

  // Every screen shows a "Pull requests" tab button; only the Pulls screen titles itself with it.
  const isButton = (node: SnapshotNode) => /Button$/.test(node.type ?? "");
  for (const [name, tab, shown] of [
    [
      "pull requests",
      /^(Pulls|Pull requests)$/,
      (node: SnapshotNode) => node.label === "Pull requests" && !isButton(node),
    ],
    ["usage", /^Usage$/, (node: SnapshotNode) => node.label === "Limits"],
  ] as const) {
    await tap(findLabel(await device.snapshot(), tab), `${name} tab`);
    await device.agent(["wait", "stable", "1000", "30000"]);
    await capture(name, await device.waitFor((snapshot) => snapshot.nodes.some(shown), name));
  }

  if (device.pose.form === "tablet" && !device.pose.fold) {
    await capture("rotated", await device.orient(device.pose.landscape ? "portrait" : "landscape"));
  }
  if (device.pose.fold) {
    const before = await device.snapshot();
    await device.agent(["fold", device.pose.fold === "open" ? "closed" : "open"]);
    await device.waitFor(
      (snapshot) =>
        snapshot.viewport.width * snapshot.viewport.height !==
        before.viewport.width * before.viewport.height,
      "the app window to resize after folding",
      30_000,
    );
    await device.agent(["wait", "stable", "1000", "30000"]);
    await capture(device.pose.fold === "open" ? "folded" : "unfolded", await device.snapshot());
  }
}
