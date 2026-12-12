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
  settingsChecks,
  tabBarRect,
  visible,
  type Check,
  type Snapshot,
  type SnapshotNode,
} from "./checks.ts";
import type { Device } from "./device.ts";
import { measure } from "./poses.ts";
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
  readonly pose?: string;
  readonly metro?: string;
  readonly pairingUrl?: string;
  readonly record: boolean;
  readonly strictAudit: boolean;
}

const decodeAudit = Schema.decodeUnknownSync(AuditPayloadSchema);

const settings = (s: Snapshot) => findLabel(s, /^(Open )?Settings$/i);
const environments = (s: Snapshot) => findLabel(s, /^Environments(?:,|$)/i);
const add = (s: Snapshot) => findLabel(s, /^Add environment$/i);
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
    if (options.pose)
      checks.push(
        check(`viewport matches ${options.pose}`, measured.id === options.pose, measured.id),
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
  const list = await device.waitFor(
    (s) => !!thread(s),
    "fixture thread in the Threads list",
    120_000,
  );
  const { compact } = measure(list.snapshot, platform);
  const tabs = compact ? tabBarRect(list.snapshot) : undefined;
  await capture("threads", list, [
    check(
      "fixture thread visible",
      inside(thread(list.snapshot)?.rect, list.snapshot),
      describeRect(thread(list.snapshot)?.rect),
    ),
    ...(compact ? [tabCheck(list.snapshot)] : []),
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
    (s) => !!composer(s) && !!thread(s),
    (s) => [
      ...composerChecks(s),
      ...(compact
        ? [
            check("back button visible", !!back(s), describeRect(back(s)?.rect)),
            check("tabs hidden on thread", !tabBarRect(s), describeRect(tabBarRect(s))),
          ]
        : []),
    ],
  );
  await device.agent("scroll", "up", "--settle");
  const scrolled = await device.snapshot();
  await capture("scrolled", scrolled, composerChecks(scrolled.snapshot));
  await device.agent("scroll", "down", "--settle");
  await tap(composer, "composer");
  const focused = await device.snapshot();
  const input = composer(focused.snapshot);
  const marker = "Layout check";
  const canType =
    input &&
    (input.focused || keyboardRect(focused.snapshot)) &&
    (input.hintShowing ||
      !(input.value || input.text) ||
      (input.placeholder && input.value === input.placeholder));
  if (canType) await device.agent("type", marker);
  try {
    const typing = await device.snapshot();
    await capture(canType ? "typing" : "focused", typing, composerChecks(typing.snapshot, true));
  } finally {
    if (canType) {
      const typed = composer((await device.snapshot()).snapshot);
      if (typed?.ref && (typed.value ?? typed.text ?? typed.label) === marker) {
        await device.agent("fill", `@${typed.ref}`, "", "--settle");
      }
    }
  }
  if (keyboardRect(focused.snapshot) && platform === "android")
    await device.agent("keyboard", "dismiss");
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
  const workspace = (await device.snapshot()).snapshot;
  if (!settings(workspace) && findLabel(workspace, /^Show sidebar$/i))
    await tap((s) => findLabel(s, /^Show sidebar$/i), "sidebar");
  await tap(settings, "Settings");
  const preferences = await device.waitFor(
    (s) => !!environments(s) && !!findLabel(s, /^General$/),
    "Settings rows",
  );
  await capture("settings", preferences, settingsChecks(preferences.snapshot));
  await tap(environments, "Environments");
  const connections = await device.waitFor((s) => !!add(s), "Add environment action");
  await capture("environments", connections, environmentChecks(connections.snapshot));
  await tap(add, "Add environment");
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
