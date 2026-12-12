// oxlint-disable effecttsgo/node-builtin-import -- Runs the caller's device launcher on the host.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";

import { boundPlatform, DeviceTarget } from "../mobile-behavior/target.ts";
import {
  AgentDeviceEnvelopeSchema,
  AuditPlatformSchema,
  type AuditPlatform,
} from "../mobile-audit/diff.ts";
import { APP_ID, decodeSnapshot, type Snapshot, type SnapshotNode } from "./checks.ts";
import { matchesDevice, type Profile } from "./poses.ts";

const decodeCapabilities = Schema.decodeUnknownSync(
  Schema.Struct({
    device: Schema.Struct({
      name: Schema.String,
      kind: Schema.String,
      model: Schema.optional(Schema.String),
    }),
  }),
);
const decodeTextSize = Schema.decodeUnknownSync(Schema.Struct({ category: Schema.String }));

const decodeTarget = Schema.decodeOption(DeviceTarget);

const isPlatform = Schema.is(AuditPlatformSchema);

const decodeEnvelope = Schema.decodeOption(Schema.fromJsonString(AgentDeviceEnvelopeSchema));
const execute = NodeUtil.promisify(NodeChildProcess.execFile);

export async function run(command: string, args: readonly string[], timeout = 120_000) {
  return execute(command, args, { timeout, maxBuffer: 32 * 1024 * 1024, encoding: "utf8" });
}

export async function readTarget(file: string, requested?: string) {
  const json = await NodeFSP.readFile(file, "utf8");
  const target = decodeTarget(json);
  if (target._tag === "None")
    throw new Error("Expected a device_open agentDevice object with command and targetArgs");
  const { command, targetArgs } = target.value;
  const bound = boundPlatform(target.value);
  if (requested && bound && requested !== bound)
    throw new Error("Device platform does not match the requested platform");
  const platform = requested ?? bound;
  if (!isPlatform(platform))
    throw new Error("Specify --platform ios or android for this device target");
  return new Device(command, targetArgs, platform);
}

export class Device {
  readonly command: string;
  readonly targetArgs: readonly string[];
  readonly platform: AuditPlatform;
  readonly leasedModel: string | undefined;
  constructor(
    command: string,
    targetArgs: readonly string[],
    platform: AuditPlatform,
    leasedModel?: string,
  ) {
    this.leasedModel = leasedModel;
    this.command = command;
    this.targetArgs = targetArgs;
    this.platform = platform;
  }

  async agent(...args: string[]) {
    const operation = `agent-device ${args[0]}`;
    const { stdout, code } = await run(
      this.command,
      [...args, ...this.targetArgs, "--json"],
      args[0] === "open" ? 240_000 : 120_000,
    ).then(
      ({ stdout }) => ({ stdout, code: 0 }),
      (error: NodeJS.ErrnoException & { stdout?: string }) => ({
        stdout: error.stdout ?? "",
        code: error.code ?? "interrupted",
      }),
    );
    const decoded = decodeEnvelope(stdout);
    if (decoded._tag === "None")
      throw new Error(
        `${operation} returned no valid JSON (${code}). Check the device_open session.`,
      );
    const response = decoded.value;
    if (code !== 0 || response.success === false) {
      const reason =
        args[0] === "open"
          ? "Check the development client and device_open session"
          : [response.error?.message, response.error?.hint].filter(Boolean).join(" ");
      throw new Error(`${operation} failed (${code}). ${reason}`);
    }
    return response;
  }

  async prepare(profile: Profile) {
    const { device } = decodeCapabilities((await this.agent("capabilities")).data);
    if (
      !["simulator", "emulator"].includes(device.kind) ||
      !(this.leasedModel ? [this.leasedModel] : [device.name, device.model ?? ""]).some((name) =>
        matchesDevice(name, profile.device),
      )
    ) {
      throw new Error(
        `Expected a dedicated ${profile.device} simulator or emulator, got ${device.name} (${device.kind})`,
      );
    }
    const textSize = profile.textSize ?? "large";
    await this.agent("settings", "appearance", profile.appearance);
    await this.agent("settings", "text-size", textSize);
    const actual = decodeTextSize((await this.agent("settings", "text-size")).data);
    if (actual.category !== textSize)
      throw new Error(`Expected ${textSize} text, got ${actual.category}`);
    if (profile.fold) await this.agent("fold", profile.fold);
  }

  async orient(landscape: boolean) {
    let current = await this.snapshot();
    for (const orientation of ["landscape-left", "portrait", "landscape-right"]) {
      const { width, height } = current.snapshot.viewport;
      if (width > height === landscape) return current;
      await this.agent("orientation", orientation);
      await this.agent("wait", "stable", "1000", "30000");
      current = await this.snapshot();
    }
    const { width, height } = current.snapshot.viewport;
    if (width > height !== landscape)
      throw new Error(`Device did not rotate to ${landscape ? "landscape" : "portrait"}`);
    return current;
  }

  async open(url?: string) {
    await this.agent(
      "open",
      APP_ID,
      ...(url ? [url] : []),
      ...(this.platform === "android" ? ["--no-test-ime"] : []),
    );
  }

  async snapshot() {
    const raw = await this.agent("snapshot", "--raw", "--force-full");
    const snapshot = decodeSnapshot(raw.data);
    return { snapshot, raw };
  }

  async waitFor(ready: (snapshot: Snapshot) => boolean, label: string, timeout = 30_000) {
    const deadline = performance.now() + timeout;
    do {
      const current = await this.snapshot();
      if (current.snapshot.appBundleId && current.snapshot.appBundleId !== APP_ID)
        throw new Error("Supaterm Dev is not in front");
      if (ready(current.snapshot)) return current;
      await NodeTimersPromises.setTimeout(500);
    } while (performance.now() < deadline);
    throw new Error(`Timed out waiting for ${label}`);
  }

  async press(node: SnapshotNode | undefined, name: string) {
    if (!node?.ref) throw new Error(`Missing ${name} reference`);
    await this.agent("press", `@${node.ref}`, "--settle");
  }

  async screenshot(path: string) {
    await this.agent(
      "screenshot",
      path,
      ...(this.platform === "ios" ? ["--pixel-density", "2"] : []),
    );
    if (!(await NodeFSP.stat(path)).size) throw new Error("Empty screenshot");
  }

  async record(path: string, action: () => Promise<void>) {
    await this.agent("record", "start", "--scope", "device", path);
    try {
      await action();
      await NodeTimersPromises.setTimeout(1000);
    } finally {
      await this.agent("record", "stop");
    }
    if (!(await NodeFSP.stat(path)).size) throw new Error("Empty recording");
  }
}
