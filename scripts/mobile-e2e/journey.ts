// oxlint-disable effecttsgo/node-builtin-import -- Stores device captures for offline review.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { AuditPayloadSchema, isPlatformNoise, type AuditCapture } from "../mobile-audit/diff.ts";
import {
  APP_ID,
  check,
  composer,
  composerChecks,
  density,
  describeRect,
  environmentChecks,
  findLabel,
  inside,
  keyboardRect,
  layoutChecks,
  pairingChecks,
  pullRequestsHeading,
  settingsChecks,
  tabBarRect,
  visible,
  type Check,
  type Snapshot,
  type SnapshotNode,
} from "./checks.ts";
import type { Device } from "./device.ts";
import { measure, type Pose } from "./poses.ts";
import { lagCheck } from "./video.ts";

export interface Step {
  readonly name: string;
  readonly checks: Check[];
  readonly viewport: string;
  readonly screenshot: string;
  readonly raw: string;
  readonly audit: string;
  readonly findings: AuditCapture["findings"];
  readonly video?: string;
  readonly lagFrame?: string;
}

export interface Journey {
  readonly title: string;
  readonly alreadyOpen: boolean;
  readonly pose?: Pose;
  readonly metro?: string;
  readonly pairingUrl?: string;
  readonly record: boolean;
  readonly strictAudit: boolean;
}

const decodeAudit = Schema.decodeUnknownSync(AuditPayloadSchema);

const settings = (s: Snapshot) => findLabel(s, /^(Open )?Settings$/i);
const environments = (s: Snapshot) => findLabel(s, /^Environments(?:,|$)/i);
const add = (s: Snapshot) => findLabel(s, /^Connect an environment$/i);
const back = (s: Snapshot) =>
  s.nodes.find((n) => visible(n, s) && n.identifier === "BackButton") ??
  findLabel(s, /^(Back|Navigate up|Go back)$/i);
const tabCheck = (s: Snapshot) =>
  check("workspace tabs visible", inside(tabBarRect(s), s), describeRect(tabBarRect(s)));

export async function runJourney(
  device: Device,
  directory: string,
  options: Journey,
  steps: Step[],
) {
  const { platform } = device;
  const profile = options.pose?.profile;
  const thread = (s: Snapshot) =>
    s.nodes.find((node) => visible(node, s) && node.label?.includes(options.title));
  const tap = async (target: (s: Snapshot) => SnapshotNode | undefined, label: string) => {
    const { snapshot } = await device.snapshot();
    await device.press(target(snapshot), label);
  };
  const capture = async (
    name: string,
    current: Awaited<ReturnType<Device["snapshot"]>>,
    expectations: Check[],
    media: { video?: string; lagFrame?: string } = {},
  ) => {
    const { snapshot, raw } = current;

    const screenshot = NodePath.join(directory, `${name}.png`);
    const rawPath = NodePath.join(directory, `${name}.raw.json`);
    const auditPath = NodePath.join(directory, `${name}.audit.json`);
    await NodeFSP.writeFile(rawPath, JSON.stringify(raw));
    await device.screenshot(screenshot);
    const audit = decodeAudit((await device.agent("audit")).data);
    if (!audit.findings) throw new Error("Device audit did not return findings");
    const auditCapture: AuditCapture = {
      ...audit,
      findings: audit.findings,
      platform,
      screen: name,
      viewport: snapshot.viewport,
      pixelDensity: density(snapshot, platform),
    };
    await NodeFSP.writeFile(auditPath, JSON.stringify(auditCapture, null, 2));
    const findings = auditCapture.findings.filter(
      (f) => !isPlatformNoise(f, platform, auditCapture.viewport),
    );
    const measured = measure(snapshot, platform);
    const checks = [...layoutChecks(snapshot, APP_ID), ...expectations];
    if (options.pose && !profile)
      checks.push(
        check(`viewport matches ${options.pose.id}`, measured.id === options.pose.id, measured.id),
      );
    if (options.strictAudit)
      checks.push(
        check("no accessibility findings", findings.length === 0, `${findings.length} findings`),
      );
    steps.push({
      name,
      checks,
      viewport: `${measured.id} · ${measured.dimensions}`,
      screenshot,
      raw: rawPath,
      audit: auditPath,
      findings,
      ...media,
    });
  };

  if (!options.alreadyOpen)
    await device.open(
      options.metro
        ? `supaterm-dev://expo-development-client/?url=${encodeURIComponent(options.metro)}&disableOnboarding=1&disableFab=1&disableAutoLaunch=1`
        : undefined,
    );
  if (options.pairingUrl) {
    await device.waitFor(
      (s) => !!(add(s) || settings(s) || findLabel(s, /^New (chat|thread)$/i)),
      "workspace",
      180_000,
    );
    const query = new URLSearchParams({ pairingUrl: options.pairingUrl, autoConnect: "1" });
    await device.open(`supaterm-dev://connections/new?${query}`);
  }
  let list = await device.waitFor(
    (s) => !!thread(s),
    "fixture thread in the Threads list",
    120_000,
  );
  if (profile) {
    await device.orient(!!profile.landscape);
    list = await device.waitFor((s) => !!thread(s), "thread list after orientation");
  }
  const { compact } = measure(list.snapshot, platform);
  const tabs = compact ? tabBarRect(list.snapshot) : undefined;
  await capture("threads", list, [
    check(
      "fixture thread visible",
      inside(thread(list.snapshot)?.rect, list.snapshot),
      describeRect(thread(list.snapshot)?.rect),
    ),
    ...(compact ? [tabCheck(list.snapshot)] : []),
    ...(profile
      ? [
          check(
            `${profile.form} in ${profile.landscape ? "landscape" : "portrait"}`,
            compact === (profile.form === "phone") &&
              list.snapshot.viewport.width > list.snapshot.viewport.height === !!profile.landscape,
            measure(list.snapshot, platform).dimensions,
          ),
        ]
      : []),
  ]);

  const transition = async (
    name: string,
    action: () => Promise<void>,
    ready: (s: Snapshot) => boolean,
    checks: (s: Snapshot) => Check[],
  ) => {
    const video = NodePath.join(directory, `${name}.mp4`);
    if (options.record) await device.record(video, action);
    else await action();
    const current = await device.waitFor(ready, name);
    const expectations = checks(current.snapshot);
    const { width, height } = current.snapshot.viewport;
    const lag =
      options.record && tabs && tabs.width > tabs.height && inside(tabs, current.snapshot)
        ? await lagCheck(
            "tabs move with navigation",
            {
              video,
              chrome: tabs,
              nav: { x: 0, y: 0, width, height: height * 0.12 },
              viewportWidth: width,
            },
            NodePath.join(directory, `${name}-lag.png`),
          )
        : undefined;
    if (lag) expectations.push(lag.check);
    await capture(name, current, expectations, {
      ...(options.record ? { video } : {}),
      ...(lag?.frame ? { lagFrame: lag.frame } : {}),
    });
  };

  await transition(
    "thread",
    () => tap(thread, "fixture thread"),
    (s) => !!composer(s) && !!thread(s) && (!compact || !findLabel(s, /^Filter threads$/)),
    (s) => [
      ...composerChecks(s),
      ...(compact
        ? [
            check("back button visible", !!back(s), describeRect(back(s)?.rect)),
            ...(tabs && tabs.width > tabs.height
              ? [check("bottom tabs hidden on thread", !tabBarRect(s), describeRect(tabBarRect(s)))]
              : []),
          ]
        : []),
    ],
  );
  await device.agent("scroll", "up", "--settle");
  const scrolled = await device.snapshot();
  await capture("scrolled", scrolled, composerChecks(scrolled.snapshot));
  await device.agent("scroll", "down", "--settle");
  await tap(composer, "composer");
  const focused = await device.waitFor(
    (s) => !!composer(s) && !!keyboardRect(s),
    "composer with a software keyboard",
  );
  const input = composer(focused.snapshot);
  const marker = platform === "ios" ? "7" : "Layout check";
  const empty = (node: SnapshotNode) =>
    node.hintShowing ||
    !(node.value || node.text) ||
    (node.placeholder && node.value === node.placeholder);
  const canType = input?.ref && empty(input);
  if (canType) {
    if (platform === "ios") await device.agent("fill", `@${input.ref}`, marker, "--settle");
    else await device.agent("type", marker);
  }
  try {
    const typing = canType
      ? await device.waitFor((s) => composer(s)?.value === marker, "typed composer marker")
      : focused;
    await capture(canType ? "typing" : "focused", typing, composerChecks(typing.snapshot, true));
  } finally {
    if (canType) {
      const { snapshot } = await device.snapshot();
      const typed = composer(snapshot);
      if (typed?.ref && typed.value === marker) {
        const del = snapshot.nodes.find(
          (n) => n.kind === "key" && n.label?.toLowerCase() === "delete",
        );
        if (platform === "ios" && del) await device.press(del, "keyboard Delete");
        else await device.agent("fill", `@${typed.ref}`, "", "--settle");
        await device.waitFor((s) => {
          const cleared = composer(s);
          return !!cleared && !!empty(cleared);
        }, "cleared composer");
      }
    }
  }
  if (platform === "android") await device.agent("keyboard", "dismiss");
  else {
    const { snapshot } = await device.snapshot();
    const hide = snapshot.nodes.find((n) => n.label === "Hide keyboard" && n.hittable !== false);
    const keyboard = keyboardRect(snapshot);
    if (hide) await device.press(hide, "Hide keyboard");
    else if (keyboard) {
      const field = composer(snapshot)?.rect;
      const x = String(Math.round(field ? field.x + field.width / 2 : snapshot.viewport.width / 2));
      await device.agent(
        "swipe",
        x,
        String(Math.round(keyboard.y * 0.35)),
        x,
        String(Math.round(keyboard.y * 0.9)),
      );
    }
  }
  await device.waitFor((s) => !keyboardRect(s), "keyboard dismissal");
  if (compact) {
    await transition(
      "back",
      async () => {
        const button = back((await device.snapshot()).snapshot);
        if (platform === "android" && button?.label === "Navigate up")
          await device.agent("press", 'role=button label="Navigate up"', "--settle");
        else if (button) await device.press(button, "back");
        else await device.agent("back");
      },
      (s) => !!thread(s) && !composer(s),
      (s) => [tabCheck(s)],
    );
  }
  const openTab = async (tab: (s: Snapshot) => SnapshotNode | undefined, name: string) => {
    const workspace = (await device.snapshot()).snapshot;
    const showSidebar = (s: Snapshot) => findLabel(s, /^Show sidebar$/i);
    if (!tab(workspace) && showSidebar(workspace)) await tap(showSidebar, "sidebar");
    const current = await device.waitFor((s) => !!tab(s), `${name} tab`);
    await device.press(tab(current.snapshot), name);
  };
  const limits = (s: Snapshot) => findLabel(s, /^Limits$/);
  await openTab((s) => findLabel(s, /^(Pulls|Pull requests)$/), "Pull requests");
  const pulls = await device.waitFor((s) => !!pullRequestsHeading(s), "Pull requests heading");
  await capture("pull-requests", pulls, [
    check(
      "Pull requests heading visible",
      inside(pullRequestsHeading(pulls.snapshot)?.rect, pulls.snapshot),
      describeRect(pullRequestsHeading(pulls.snapshot)?.rect),
    ),
  ]);
  await openTab((s) => findLabel(s, /^Usage$/), "Usage");
  const usage = await device.waitFor((s) => !!limits(s), "usage limits");
  const usageChecks = (s: Snapshot) => [
    check("Limits visible", inside(limits(s)?.rect, s), describeRect(limits(s)?.rect)),
  ];
  await capture("usage", usage, usageChecks(usage.snapshot));
  if (profile?.fold) {
    const closing = profile.fold === "open";
    const before = usage.snapshot.viewport;
    await device.agent("fold", closing ? "closed" : "open");
    const resized = await device.waitFor(
      (s) => !!limits(s) && s.viewport.width * s.viewport.height !== before.width * before.height,
      "Usage after folding",
    );
    const size = measure(resized.snapshot, platform);
    await capture(closing ? "folded" : "unfolded", resized, [
      ...usageChecks(resized.snapshot),
      check("fold changed the layout", size.compact === closing, size.dimensions),
    ]);
    await device.agent("fold", profile.fold);
    await device.waitFor(
      (s) => !!limits(s) && measure(s, platform).compact === compact,
      "original fold state",
    );
    await device.orient(!!profile.landscape);
  } else if (profile?.form === "tablet") {
    await device.orient(!profile.landscape);
    const rotated = await device.waitFor((s) => !!limits(s), "Usage after rotating");
    const { width, height } = rotated.snapshot.viewport;
    await capture("rotated", rotated, [
      ...usageChecks(rotated.snapshot),
      check(
        "orientation changed",
        width > height !== !!profile.landscape,
        measure(rotated.snapshot, platform).dimensions,
      ),
    ]);
    await device.orient(!!profile.landscape);
  }
  await openTab(settings, "Settings");
  const preferences = await device.waitFor(
    (s) => !!environments(s) && !!findLabel(s, /^General$/),
    "Settings rows",
  );
  await capture("settings", preferences, settingsChecks(preferences.snapshot));
  await tap(environments, "Environments");
  const connections = await device.waitFor((s) => !!add(s), "Connect an environment action");
  await capture("environments", connections, environmentChecks(connections.snapshot));
  await tap(add, "Connect an environment");
  const address = (s: Snapshot) => findLabel(s, /^Address and code$/i);
  const form = await device.waitFor(
    (s) => !!address(s) || !!findLabel(s, /^Address$/i),
    "pairing form",
  );
  if (address(form.snapshot)) {
    await capture("pairing-options", form, [
      check(
        "pairing methods available",
        !!findLabel(form.snapshot, /^Pairing words$/i),
        "Pairing words and Address and code",
      ),
    ]);
    await tap(address, "Address and code");
  }
  let fields = await device.snapshot();
  if (!inside(findLabel(fields.snapshot, /^Code$/)?.rect, fields.snapshot)) {
    await device.agent("scroll", "down", "--settle");
    fields = await device.snapshot();
  }
  await capture("pairing", fields, pairingChecks(fields.snapshot));
}
