#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Host-side device automation uses Node subprocess and filesystem APIs directly.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeReadline from "node:readline";

import { CASES } from "./mobile-behavior/cases.ts";
import { blockingResults, resultsFor, summarize, type SampleRow } from "./mobile-behavior/grade.ts";
import { prepareClient } from "./mobile-e2e/build.ts";
import { Device, stopDeviceDaemon } from "./mobile-e2e/device.ts";
import type { Pose } from "./mobile-e2e/poses.ts";
import { REPO_ROOT, setRunSignal } from "./mobile-e2e/process.ts";
import { lanIpv4Address } from "./mobile-showcase.ts";

/** The devices the behavior cases run on; each runs in parallel with its own server and Metro. */
const TARGETS = [
  {
    id: "iphone-18-pro",
    device: "iPhone 18 Pro",
    iosDeviceType: "iPhone-18-Pro",
    form: "phone",
    behaviorPose: "phone",
  },
  {
    id: "ipad-pro-13",
    device: "iPad Pro 13-inch (M5)",
    iosDeviceType: "iPad-Pro-13-inch-M5-16GB",
    form: "tablet",
    behaviorPose: "ipad",
  },
] as const;
type Target = (typeof TARGETS)[number];

const log = (scope: string, message: string) => NodeProcess.stderr.write(`[${scope}] ${message}\n`);

/** The per-device runs, which a cancelled run stops; `run()` stops everything else through its signal. */
const children = new Set<NodeChildProcess.ChildProcess>();

interface TargetRun {
  readonly target: Target;
  readonly directory: string;
  readonly error?: string;
}

async function runTarget(
  target: Target,
  root: string,
  client: string,
  outputDirectory: string,
  passThrough: ReadonlyArray<string>,
  signal: AbortSignal,
): Promise<TargetRun> {
  const directory = NodePath.join(outputDirectory, target.id);
  await NodeFSP.mkdir(directory, { recursive: true });
  const pose: Pose = {
    id: `behavior-${target.id}`,
    platform: "ios",
    device: target.device,
    iosDeviceType: target.iosDeviceType,
    form: target.form,
    appearance: "light",
  };
  let device: Device;
  try {
    log(target.id, `booting ${target.device}`);
    device = await Device.create(pose, root, directory);
  } catch (error) {
    return { target, directory, error: error instanceof Error ? error.message : String(error) };
  }
  try {
    log(target.id, "installing the dev client");
    await device.install(client);
    await device.prepare();
    signal.throwIfAborted();
    log(target.id, "running the behavior cases");
    const child = NodeChildProcess.spawn(
      NodeProcess.execPath,
      [
        "scripts/mobile-behavior/run.ts",
        "--out",
        directory,
        "--label",
        target.id,
        "--pose",
        target.behaviorPose,
        "--device",
        device.deviceId,
        "--device-config",
        NodePath.join(root, "agent-device.json"),
        "--device-session",
        device.session,
        "--host",
        lanIpv4Address(),
        ...passThrough,
      ],
      { cwd: REPO_ROOT, env: device.env, stdio: ["ignore", "pipe", "pipe"] },
    );
    children.add(child);
    const transcript = NodeFS.createWriteStream(NodePath.join(directory, "run.log"));
    // The scoreboard and any fatal error go to stdout, progress to stderr; the transcript keeps both.
    NodeReadline.createInterface({ input: child.stdout }).on("line", (line) =>
      transcript.write(`${line}\n`),
    );
    NodeReadline.createInterface({ input: child.stderr }).on("line", (line) => {
      transcript.write(`${line}\n`);
      if (/#\d+: /.test(line)) log(target.id, line);
    });
    const code = await new Promise<number>((resolve) =>
      child.on("close", (exit) => resolve(exit ?? 1)),
    );
    transcript.end();
    // The child writes its summary only after every sample, so a crash midway counts as stopped.
    const completed = NodeFS.existsSync(NodePath.join(directory, "summary.md"));
    return completed
      ? { target, directory }
      : { target, directory, error: `the cases stopped (exit ${code}); see ${directory}/run.log` };
  } catch (error) {
    return { target, directory, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await device.release().catch((error) => log(target.id, `cleanup failed: ${String(error)}`));
  }
}

async function main() {
  const args = NodeProcess.argv.slice(2);
  const values = (flag: string) =>
    args.flatMap((arg, index) => (args[index - 1] === flag ? [arg] : []));
  if (args.includes("--list")) {
    for (const target of TARGETS) NodeProcess.stdout.write(`${target.id}\t${target.device}\n`);
    for (const testCase of CASES)
      NodeProcess.stdout.write(`${testCase.id}\t${testCase.kind}\t${testCase.source}\n`);
    return;
  }
  const selected = values("--device");
  const unknown = selected.filter((id) => !TARGETS.some((target) => target.id === id));
  if (unknown.length) throw new Error(`Unknown device ${unknown.join(", ")}. Run with --list.`);
  const wanted = values("--case").flatMap((value) => value.split(",").map((id) => id.trim()));
  // A device with no selected case for its pose would boot only to find nothing to run.
  const runsACase = (target: Target) =>
    CASES.some(
      (testCase) =>
        (wanted.length === 0 || wanted.includes(testCase.id)) &&
        (testCase.poses?.includes(target.behaviorPose) ?? true),
    );
  const targets = TARGETS.filter(
    (target) => (selected.length === 0 || selected.includes(target.id)) && runsACase(target),
  );
  if (targets.length === 0) throw new Error("No selected device runs the selected cases.");
  const passThrough = [
    ...values("--samples").flatMap((value) => ["--samples", value]),
    ...values("--case").flatMap((value) => ["--case", value]),
  ];

  const runId = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const outputDirectory = NodePath.join(REPO_ROOT, "artifacts/mobile-behavior", runId);
  await NodeFSP.mkdir(outputDirectory, { recursive: true });
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "supaterm-mobile-behavior-"));
  await NodeFSP.writeFile(
    NodePath.join(root, "agent-device.json"),
    JSON.stringify({ stateDir: NodePath.join(root, "agent-device") }),
  );
  const interruption = new AbortController();
  const interrupt = (signal: NodeJS.Signals) => {
    log("behavior", `stopping on ${signal}`);
    interruption.abort(new Error(`Interrupted by ${signal}`));
    for (const child of children) child.kill("SIGTERM");
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  setRunSignal(interruption.signal);
  try {
    log("behavior", "preparing the ios dev client");
    const client = await prepareClient("ios", outputDirectory);
    const runs = await Promise.all(
      targets.map((target) =>
        runTarget(target, root, client, outputDirectory, passThrough, interruption.signal),
      ),
    );

    const rows = runs.flatMap((entry) => {
      const file = NodePath.join(entry.directory, "results.jsonl");
      if (!NodeFS.existsSync(file)) return [];
      return NodeFS.readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as SampleRow);
    });
    const results = resultsFor(rows, CASES);
    const stopped = runs.filter((entry) => entry.error);
    const summary = summarize({
      cases: CASES,
      results,
      header: [
        `# Mobile behavior · ${runId}`,
        "",
        "Cells show pass or FAIL, passed/samples, and the key metric's median. `bad` cases reproduce known bugs and are expected to fail until they are fixed.",
        ...stopped.map((entry) => `\n**${entry.target.id} did not finish:** ${entry.error}`),
      ].join("\n"),
    });
    const summaryFile = NodePath.join(outputDirectory, "summary.md");
    await NodeFSP.writeFile(summaryFile, summary);
    const blocking = blockingResults(results, CASES);
    for (const result of blocking)
      log(result.device, `${result.id}: ${result.pass === null ? "incomplete" : "FAIL"}`);
    for (const entry of stopped) log(entry.target.id, entry.error!);
    NodeProcess.stdout.write(
      `${JSON.stringify({ summary: summaryFile, cases: results.length, blocking: blocking.length, stopped: stopped.length })}\n`,
    );
    process.exitCode = blocking.length || stopped.length ? 1 : 0;
  } finally {
    await stopDeviceDaemon(root).catch(() => undefined);
    await NodeFSP.rm(root, { recursive: true, force: true });
    if (interruption.signal.aborted) process.exitCode = 130;
  }
}

if (import.meta.main) {
  await main();
}
