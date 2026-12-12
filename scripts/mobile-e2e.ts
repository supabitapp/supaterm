#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- Host CLI for mobile device sessions.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Semaphore from "effect/Semaphore";
import { DeviceError } from "./mobile-behavior/device.ts";
import { leaseDevice, poolHost, requirePool } from "./mobile-behavior/pool.ts";
import { startSession } from "./mobile-behavior/session.ts";
import { androidAbi, defaultHost, prepareDevClient } from "./mobile-behavior/target.ts";
import { Device, readTarget } from "./mobile-e2e/device.ts";
import { runJourney } from "./mobile-e2e/journey.ts";
import { POSES } from "./mobile-e2e/poses.ts";
import { failed, renderReport, review, type Result } from "./mobile-e2e/report.ts";
import { SHOWCASE_THREADS } from "./mobile-showcase-environment.ts";

const usage = `vp run mobile:e2e [--platform ios|android] [--pose <id>] [--concurrency <n>]
vp run mobile:e2e --device-target <file> [--platform ios|android] [--pose <id>] [--seed]
vp run mobile:e2e --list [--platform ios|android]

By default, lease Simlock devices and seed each named profile. Repeat --pose to
select profiles. Pending profiles run only when explicitly selected. Use a local
Simlock profile or set SIMLOCK_AGENT_DEVICE_URL and AGENT_DEVICE_DAEMON_AUTH_TOKEN.
Set SUPATERM_SIMLOCK_HOST or --host for a remote pool.

For a manual target, save device_open's agentDevice object outside the repo.
Use --seed with a dedicated device, or start Supaterm Dev on Threads in a
prepared environment. Use English and a software keyboard. Generic viewport poses
keep existing settings. Named device profiles require --seed and change the
simulator or emulator's appearance, text size, orientation and fold state.
Use a dedicated device for these runs. Repeat --device-target and --pose
in matching order for multiple prepared devices. Platform defaults to the
target's --platform, or to the named pose. A mismatched size fails the run.

  --concurrency <n>          Parallel pool leases per platform (default iOS 2, Android 1)
  --seed                     Install, launch and pair a temporary scripted environment
  --host <address>           Address of this machine from a remote device with --seed
  --abi <abi>                Android emulator ABI with --seed (x86_64 or arm64-v8a)
  --already-open             Use a launched, paired session without issuing open
  --thread-title <title>     Use another disposable thread instead of the showcase thread
  --metro-url <url>          Open a running, device-reachable development bundle
  --pairing-url-file <path>  Open one fresh pairing link read from a private file
  --out <directory>          New report directory (default under .showcase/mobile-e2e)
  --strict-audit             Fail on non-noise accessibility findings
  --record                   Record transitions and analyze bottom tabs with ffmpeg/ffprobe
  --review-command <path>    Opt in to an external reviewer. Receives one JSON argument
                             {prompt,screenshots:[{step,path,viewport}]}, prints JSON
                             {findings:[{step,severity:"low"|"medium"|"high",issue}]}

Captures can contain private app data. Keep reports local to the test environment.
Use vp run mobile:audit report --dir <out>/<run> --out <annotations> for overlays.
`;

async function main() {
  const { values } = NodeUtil.parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      list: { type: "boolean" },
      platform: { type: "string" },
      concurrency: { type: "string" },
      pose: { type: "string", multiple: true },
      "device-target": { type: "string", multiple: true },
      "thread-title": { type: "string" },
      "metro-url": { type: "string" },
      "pairing-url-file": { type: "string" },
      out: { type: "string" },
      record: { type: "boolean" },
      seed: { type: "boolean" },
      host: { type: "string" },
      abi: { type: "string" },
      "already-open": { type: "boolean" },
      "strict-audit": { type: "boolean" },
      "review-command": { type: "string" },
    },
  });
  if (values.help) return process.stdout.write(usage);
  if (values.platform && !["ios", "android"].includes(values.platform))
    throw new Error("Expected --platform ios or android");
  if (values.list) {
    for (const pose of POSES)
      if (!values.platform || values.platform === pose.platform)
        process.stdout.write(`${pose.id}\t${pose.description}\n`);
    return;
  }
  const files = values["device-target"] ?? [];
  const pooled = files.length === 0;
  const seed = pooled || !!values.seed;
  const concurrency = values.concurrency === undefined ? undefined : Number(values.concurrency);
  if (concurrency !== undefined && (!Number.isSafeInteger(concurrency) || concurrency < 1))
    throw new Error("Expected --concurrency to be a positive integer");
  const poses = (values.pose ?? []).map((id) => {
    const pose = POSES.find((p) => p.id === id);
    if (!pose) throw new Error(`Unknown pose ${id}. See --list.`);
    if (pooled && !pose.profile) throw new Error(`${id} requires --device-target`);
    if (!pooled && values.platform && pose.platform !== values.platform)
      throw new Error("Pose does not match --platform");
    if (pose.profile && !seed)
      throw new Error("Named device profiles require --seed on a dedicated simulator or emulator");
    return pose;
  });
  if (!pooled && poses.length && poses.length !== files.length)
    throw new Error("Provide one --pose per --device-target");
  const plans = pooled
    ? POSES.flatMap((pose) => {
        const { profile, platform, id } = pose;
        if (!profile || (values.platform && platform !== values.platform)) return [];
        if (poses.length ? !poses.includes(pose) : profile.pending) return [];
        return [
          {
            id,
            platform,
            pose,
            host: values.host ?? poolHost(platform),
            acquire: Console.error(`[${id}] leasing ${profile.device}`).pipe(
              Effect.andThen(leaseDevice(platform, profile.device)),
              Effect.map(
                (target) => new Device(target.command, target.targetArgs, platform, target.model),
              ),
            ),
          },
        ];
      })
    : await Promise.all(
        files.map(async (file, i) => {
          const pose = poses[i];
          const device = await readTarget(file, pose?.platform ?? values.platform);
          return {
            id: `${i + 1}-${pose?.id ?? device.platform}`,
            platform: device.platform,
            pose,
            host: values.host ?? defaultHost(device.platform),
            acquire: Effect.succeed(device),
          };
        }),
      );
  if (!plans.length) throw new Error("No device profiles match. See --list.");
  const metro = values["metro-url"];
  if (metro && !/^https?:$/.test(new URL(metro).protocol))
    throw new Error("Expected an HTTP Metro origin");
  const pairingFile = values["pairing-url-file"];
  const abi = values.abi ?? (pooled ? Effect.runSync(androidAbi) : "x86_64");
  if (abi !== "x86_64" && abi !== "arm64-v8a") throw new Error("Unsupported Android ABI");
  if (!seed && (values.host || values.abi)) throw new Error("--host and --abi require --seed");
  if (seed && (values["already-open"] || metro || pairingFile || values["thread-title"]))
    throw new Error("--seed supplies its own app, Metro, pairing link and thread");
  if (values["already-open"] && (metro || pairingFile))
    throw new Error("--already-open cannot be combined with --metro-url or --pairing-url-file");
  if (pairingFile && files.length > 1) throw new Error("A pairing link can only be used once");
  const pairingUrl = pairingFile ? (await NodeFSP.readFile(pairingFile, "utf8")).trim() : undefined;
  if (pairingFile && !pairingUrl) throw new Error("Empty pairing URL file");
  const title = values["thread-title"]?.trim() ?? SHOWCASE_THREADS[0].title;
  if (!title) throw new Error("Empty thread title");
  const root = NodePath.resolve(".showcase/mobile-e2e");
  if (!values.out) await NodeFSP.mkdir(root, { recursive: true });
  const directory = values.out
    ? NodePath.resolve(values.out)
    : await NodeFSP.mkdtemp(NodePath.join(root, "run-"));
  if (values.out) await NodeFSP.mkdir(directory, { mode: 0o700 });
  const completed = new Map<string, Result>();
  const reportLock = Semaphore.makeUnsafe(1);
  const runOne = Effect.fn("mobileE2e.runOne")(function* ({
    id,
    platform,
    pose,
    host,
    acquire,
  }: (typeof plans)[number]) {
    const path = NodePath.join(directory, id, platform);
    const result: Result = { id, steps: [] };
    const attempt = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(path, { recursive: true });
      const device = yield* acquire;
      let thread = title;
      if (seed) {
        const profile = pose?.profile;
        if (profile)
          yield* Effect.tryPromise({ try: () => device.prepare(profile), catch: deviceError });
        const session = yield* startSession({
          out: yield* fs.makeTempDirectoryScoped(),
          platform,
          host,
          target: device,
          longTurns: 8,
          abi,
        });
        thread = session.longTitle;
      }
      yield* Effect.tryPromise({
        try: () =>
          runJourney(
            device,
            path,
            {
              title: thread,
              alreadyOpen: seed || !!values["already-open"],
              ...(pose ? { pose } : {}),
              ...(metro ? { metro } : {}),
              ...(pairingUrl ? { pairingUrl } : {}),
              record: !!values.record,
              strictAudit: !!values["strict-audit"],
            },
            result.steps,
          ),
        catch: deviceError,
      }).pipe(
        Effect.tapError(() =>
          Effect.promise(async () => {
            if (!result.steps.length && !pooled && (pairingUrl || seed)) return;
            const stopped = NodePath.join(path, "stopped.png");
            if (
              await device.screenshot(stopped).then(
                () => true,
                () => false,
              )
            )
              result.stopped = stopped;
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.exit);
    if (attempt._tag === "Failure") {
      const error = Cause.squash(attempt.cause);
      result.error =
        (error instanceof Error ? error.message : String(error)) || "Device journey failed";
    }
    yield* Effect.promise(() => finish(result));
    completed.set(id, result);
    yield* Effect.tryPromise({
      try: () => writeReport(plans.flatMap((plan) => completed.get(plan.id) ?? [])),
      catch: deviceError,
    }).pipe(reportLock.withPermits(1));
  });

  async function finish(result: Result) {
    if (values["review-command"] && result.steps.length) {
      try {
        result.review = await review(values["review-command"], result.steps);
      } catch {
        result.error = [result.error, "External screenshot review failed"]
          .filter(Boolean)
          .join(". ");
      }
    }
    const failures = result.steps.flatMap((step) =>
      step.checks.filter((c) => !c.pass).map((c) => `${step.name} · ${c.name} · ${c.detail}`),
    );
    process.stderr.write(
      `[${result.id}] ${[result.error, ...failures].filter(Boolean).join("\n") || "passed"}\n`,
    );
  }

  async function writeReport(results: Result[]) {
    await NodeFSP.writeFile(
      NodePath.join(directory, "report.json"),
      JSON.stringify(results, null, 2),
    );
    await NodeFSP.writeFile(
      NodePath.join(directory, "index.html"),
      renderReport(results, directory),
    );
    if (results.length !== plans.length) return;
    const failures = results.filter(failed).length;
    process.stdout.write(
      `${JSON.stringify({ report: NodePath.join(directory, "index.html"), runs: results.length, failed: failures })}\n`,
    );
    if (failures) process.exitCode = 1;
  }

  Effect.gen(function* () {
    if (!pooled) return yield* Effect.forEach(plans, runOne, { discard: true });
    const platforms = new Set(plans.map((plan) => plan.platform));
    yield* requirePool;
    for (const platform of platforms) yield* prepareDevClient(platform, undefined, abi);
    yield* Effect.forEach(
      platforms,
      (platform) =>
        Effect.forEach(
          plans.filter((plan) => plan.platform === platform),
          runOne,
          { concurrency: concurrency ?? (platform === "ios" ? 2 : 1) },
        ),
      { concurrency: 2 },
    );
  }).pipe(Effect.provide([NodeServices.layer, NodeCrypto.layer]), NodeRuntime.runMain);
}

function deviceError(cause: unknown) {
  return new DeviceError({
    message: cause instanceof Error ? cause.message : "Device journey failed",
    cause,
  });
}

if (import.meta.main)
  await main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Mobile layout run failed"}\n`,
    );
    process.exitCode = 1;
  });
