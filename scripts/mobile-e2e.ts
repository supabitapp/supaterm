#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- Host CLI for caller-supplied device sessions.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { DeviceError } from "./mobile-behavior/device.ts";
import { startSession } from "./mobile-behavior/session.ts";
import { defaultHost } from "./mobile-behavior/target.ts";
import { readTarget } from "./mobile-e2e/device.ts";
import { runJourney } from "./mobile-e2e/journey.ts";
import { POSES } from "./mobile-e2e/poses.ts";
import { failed, renderReport, review, type Result } from "./mobile-e2e/report.ts";
import { SHOWCASE_THREADS } from "./mobile-showcase-environment.ts";

const usage = `vp run mobile:e2e --device-target <file> [--platform ios|android] [--pose <id>]
vp run mobile:e2e --list [--platform ios|android]

Save device_open's agentDevice object (command and targetArgs) outside the repo.
Use --seed with a dedicated device, or start Supaterm Dev on Threads in a
prepared environment. Use English and a software keyboard. Generic viewport poses
keep existing settings. Named device profiles require --seed and change the
simulator or emulator's appearance, text size, orientation and fold state.
Use a dedicated device for these runs. Repeat --device-target and --pose
in matching order for multiple prepared devices. Platform defaults to the
target's --platform, or to the named pose. A mismatched size fails the run.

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
  const files = values["device-target"];
  if (!files?.length) throw new Error("Pass --device-target <file> from device_open. See --help.");
  const poses = values.pose ?? [];
  if (poses.length && poses.length !== files.length)
    throw new Error("Provide one --pose per --device-target");
  const plans = await Promise.all(
    files.map(async (file, i) => {
      const pose = POSES.find((p) => p.id === poses[i]);
      if (poses.length && !pose) throw new Error("Unknown pose. See --list.");
      if (pose && values.platform && pose.platform !== values.platform)
        throw new Error("Pose does not match --platform");
      if (pose?.profile && !values.seed)
        throw new Error(
          "Named device profiles require --seed on a dedicated simulator or emulator",
        );
      const device = await readTarget(file, pose?.platform ?? values.platform);
      return { id: `${i + 1}-${pose?.id ?? device.platform}`, device, pose };
    }),
  );
  const metro = values["metro-url"];
  if (metro && !/^https?:$/.test(new URL(metro).protocol))
    throw new Error("Expected an HTTP Metro origin");
  const pairingFile = values["pairing-url-file"];
  const abi = values.abi ?? "x86_64";
  if (abi !== "x86_64" && abi !== "arm64-v8a") throw new Error("Unsupported Android ABI");
  if (!values.seed && (values.host || values.abi))
    throw new Error("--host and --abi require --seed");
  if (values.seed && (values["already-open"] || metro || pairingFile || values["thread-title"]))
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
  const results: Result[] = [];
  for (const { device, id, pose } of plans) {
    const path = NodePath.join(directory, id, device.platform);
    await NodeFSP.mkdir(path, { recursive: true });
    const result: Result = { id, steps: [] };
    results.push(result);
    try {
      const run = (thread: string) =>
        runJourney(
          device,
          path,
          {
            title: thread,
            alreadyOpen: !!values.seed || !!values["already-open"],
            ...(pose ? { pose } : {}),
            ...(metro ? { metro } : {}),
            ...(pairingUrl ? { pairingUrl } : {}),
            record: !!values.record,
            strictAudit: !!values["strict-audit"],
          },
          result.steps,
        );
      if (values.seed) {
        if (pose?.profile) await device.prepare(pose.profile);
        await Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const out = yield* fs.makeTempDirectoryScoped();
          const session = yield* startSession({
            out,
            platform: device.platform,
            host: values.host ?? defaultHost(device.platform),
            target: device,
            longTurns: 8,
            abi,
          });
          yield* Effect.tryPromise({
            try: () => run(session.longTitle),
            catch: (cause) =>
              new DeviceError({
                message: cause instanceof Error ? cause.message : "Device journey failed",
                cause,
              }),
          });
        }).pipe(
          Effect.scoped,
          Effect.provide([NodeServices.layer, NodeCrypto.layer]),
          Effect.runPromise,
        );
      } else {
        await run(title);
      }
    } catch (error) {
      result.error = error instanceof Error ? error.message : "Device journey failed";
      if (result.steps.length || (!pairingUrl && !values.seed)) {
        const stopped = NodePath.join(path, "stopped.png");
        if (
          await device.screenshot(stopped).then(
            () => true,
            () => false,
          )
        )
          result.stopped = stopped;
      }
    }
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
      `[${id}] ${[result.error, ...failures].filter(Boolean).join("\n") || "passed"}\n`,
    );
    await NodeFSP.writeFile(
      NodePath.join(directory, "report.json"),
      JSON.stringify(results, null, 2),
    );
    await NodeFSP.writeFile(
      NodePath.join(directory, "index.html"),
      renderReport(results, directory),
    );
  }
  const failures = results.filter(failed).length;
  process.stdout.write(
    `${JSON.stringify({ report: NodePath.join(directory, "index.html"), runs: results.length, failed: failures })}\n`,
  );
  if (failures) process.exitCode = 1;
}

if (import.meta.main)
  await main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Mobile layout run failed"}\n`,
    );
    process.exitCode = 1;
  });
