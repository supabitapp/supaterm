/**
 * `supaterm triage` hands a misbehaving install to the user's own coding agent. It stays thin:
 * machine facts go to `context.md` and the agent starts with the `triagePrompt.ts` playbook,
 * its own permission prompts gating what it runs. Without an agent CLI both are left on disk.
 */
// oxlint-disable effecttsgo/node-builtin-import -- hands the user's terminal to a spawned agent CLI and prompts through readline
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadlinePromises from "node:readline/promises";

import * as HostProcess from "@supaterm/shared/HostProcess";
import {
  isCommandAvailable,
  resolveCommandPath,
  resolveSpawnCommand,
} from "@supaterm/shared/shell";
import { windowsSystem32Path } from "@supaterm/shared/windowsSystem";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import { resolveBaseDir } from "../os-jank.ts";
import { buildTriageLaunchPrompt, buildTriagePrintedPrompt } from "../triage/triagePrompt.ts";
import {
  describeServerProcess,
  describeTriageContext,
  writeTriageSession,
} from "../triage/triageSession.ts";
import { baseDirFlag } from "./config.ts";
import { interactiveStdin } from "./consoleStdin.ts";
import { resolveCliCommand, resolveHostCliHint } from "./invocation.ts";

interface TriageAgent {
  readonly id: "claude" | "codex" | "antigravity";
  readonly command: string;
  readonly label: string;
  readonly stateDirEnv: string;
  readonly defaultStateDir: string;
  readonly promptArgs?: ReadonlyArray<string>;
}

const TRIAGE_AGENTS: ReadonlyArray<TriageAgent> = [
  {
    id: "claude",
    command: "claude",
    label: "Claude Code",
    stateDirEnv: "CLAUDE_CONFIG_DIR",
    defaultStateDir: ".claude",
  },
  {
    id: "codex",
    command: "codex",
    label: "Codex",
    stateDirEnv: "CODEX_HOME",
    defaultStateDir: ".codex",
  },
  {
    id: "antigravity",
    command: "agy",
    label: "Antigravity",
    stateDirEnv: "GEMINI_HOME",
    defaultStateDir: ".gemini",
    promptArgs: ["--prompt-interactive"],
  },
];

const resolveAgentStateDir = (agent: TriageAgent) =>
  process.env[agent.stateDirEnv]?.trim() || NodePath.join(NodeOS.homedir(), agent.defaultStateDir);

export class TriageAgentUnavailableError extends Schema.TaggedError<TriageAgentUnavailableError>()(
  "TriageAgentUnavailableError",
  { agent: Schema.String },
) {
  override get message(): string {
    return `\`${this.agent}\` is not installed or was not found on PATH.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class TriageAgentSpawnError extends Schema.TaggedError<TriageAgentSpawnError>()(
  "TriageAgentSpawnError",
  { command: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not start \`${this.command}\`.`;
  }
}

export const matchAgentAnswer = <Agent extends { readonly id: string }>(
  agents: ReadonlyArray<Agent>,
  answer: string,
) => {
  const trimmed = answer.trim();
  return (
    agents.find((_, index) => String(index + 1) === trimmed) ??
    agents.find((agent) => agent.id === trimmed.toLowerCase())
  );
};

export const pickAgent = <Agent extends { readonly id: string; readonly label: string }>(
  agents: ReadonlyArray<Agent>,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
) =>
  Effect.promise(async () => {
    const readline = NodeReadlinePromises.createInterface({ input, output });
    // A readline closed by ended input leaves a pending question unsettled, and asking after a
    // close throws, so closing aborts every question.
    const closed = new AbortController();
    readline.once("close", () => closed.abort());
    try {
      const menu = agents
        .map((agent, index) => `  [${String(index + 1)}] ${agent.label}`)
        .join("\n");
      for (;;) {
        const answer = await readline.question(`Run triage with:\n${menu}\n> `, {
          signal: closed.signal,
        });
        const picked = matchAgentAnswer(agents, answer);
        if (picked !== undefined) {
          return picked;
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        return undefined;
      }
      throw error;
    } finally {
      readline.close();
    }
  });

const runInteractiveSession = Effect.fn("triage.runInteractiveSession")(function* (input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly shell: boolean;
  readonly cwd: string;
}) {
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  return yield* Effect.callback<number, TriageAgentSpawnError>((resume) => {
    const child = NodeChildProcess.spawn(input.command, [...input.args], {
      cwd: input.cwd,
      // The agent reads the user's terminal; under the desktop app's Windows
      // launcher that is the reopened console, not the (missing) inherited stdin.
      stdio: [interactiveStdin(), "inherit", "inherit"],
      shell: input.shell,
    });
    child.once("error", (cause) =>
      resume(Effect.fail(new TriageAgentSpawnError({ command: input.command, cause }))),
    );
    // Signal death has no exit code; report failure rather than success.
    child.once("exit", (code, signal) => resume(Effect.succeed(code ?? (signal === null ? 0 : 1))));
    const exited = Effect.callback<void>((done) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        done(Effect.void);
        return;
      }
      child.once("exit", () => done(Effect.void));
      child.once("error", () => done(Effect.void));
    });
    if (child.pid === undefined) return Effect.void;
    const pid = child.pid;
    if (platform === "win32") {
      // .cmd shims run through cmd.exe, which child.kill() would end without its agent.
      return Effect.sync(() => {
        const taskkill = NodeChildProcess.spawn(
          windowsSystem32Path(env, "taskkill.exe"),
          ["/PID", String(pid), "/T", "/F"],
          { stdio: "ignore", windowsHide: true },
        );
        taskkill.once("error", () => child.kill());
        taskkill.once("exit", (code) => code !== 0 && child.kill());
      }).pipe(Effect.andThen(exited));
    }
    return Effect.sync(() => child.kill()).pipe(
      Effect.andThen(exited),
      Effect.timeout("3 seconds"),
      Effect.catch(() => Effect.sync(() => child.kill("SIGKILL")).pipe(Effect.andThen(exited))),
    );
  });
});

const describeTriageFiles = (session: {
  readonly promptFilePath: string;
  readonly contextFilePath: string;
}) => [
  "The triage prompt and machine context were written to:",
  `  ${session.promptFilePath}`,
  `  ${session.contextFilePath}`,
];

const agentFlag = Flag.Literals("agent", ["claude", "codex", "antigravity"]).pipe(
  Flag.withDescription("Agent to use. Asks if you have more than one."),
  Flag.optional,
);

const modelFlag = Flag.String("model").pipe(
  Flag.withDescription("Model for the agent. Defaults to the agent's own choice."),
  Flag.optional,
);

const printFlag = Flag.Boolean("print").pipe(
  Flag.withDescription("Print the prompt instead of starting an agent."),
  Flag.withDefault(false),
);

export const triageCommand = Command.make("triage", {
  baseDir: baseDirFlag,
  agent: agentFlag,
  model: modelFlag,
  print: printFlag,
}).pipe(
  Command.withDescription("Have an agent look into a Supaterm problem and draft an issue."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      // Triage is a user-facing feature: always the userdata state, never dev.
      const explicitBaseDir = Option.getOrUndefined(flags.baseDir);
      const envHome = yield* Config.String("SUPATERM_HOME").pipe(Config.option);
      const baseDir = yield* resolveBaseDir(explicitBaseDir ?? Option.getOrUndefined(envHome));
      const paths = yield* ServerConfig.deriveServerPaths(baseDir, undefined, {});

      const cliCommand = yield* resolveCliCommand("triage");
      const server = yield* describeServerProcess(paths.serverRuntimeStatePath);

      if (flags.print) {
        const context = yield* describeTriageContext({
          baseDir,
          paths,
          entry: {
            kind: "cli",
            cliVersion: packageJson.version,
            launchedAs: `${cliCommand} --print, run by an agent; ask the user how they installed Supaterm`,
          },
          server,
          now: yield* DateTime.now,
        });
        yield* Console.log(buildTriagePrintedPrompt(context));
        return;
      }

      const session = yield* writeTriageSession({
        baseDir,
        paths,
        entry: { kind: "cli", cliVersion: packageJson.version, launchedAs: cliCommand },
        server,
      });

      const installed: Array<TriageAgent> = [];
      for (const agent of TRIAGE_AGENTS) {
        if (yield* isCommandAvailable(agent.command)) {
          installed.push(agent);
        }
      }

      const requested = Option.getOrUndefined(flags.agent);
      let selected: TriageAgent | undefined;
      if (requested !== undefined) {
        selected = installed.find((agent) => agent.id === requested);
        if (selected === undefined) {
          return yield* new TriageAgentUnavailableError({
            agent: TRIAGE_AGENTS.find((agent) => agent.id === requested)?.command ?? requested,
          });
        }
      } else if (installed.length === 1) {
        selected = installed[0];
      } else if (installed.length > 1) {
        // Both streams must be terminals: with stdout redirected the picker
        // prompt is invisible and the command would hang waiting on it.
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
          const modelArgs = Option.match(flags.model, {
            onNone: () => [],
            onSome: (model) => ["--model", model],
          });
          const rerunCommands = yield* Effect.forEach(installed, (agent) =>
            resolveHostCliHint("triage", flags.baseDir, ["--agent", agent.id, ...modelArgs]),
          );
          process.exitCode = 1;
          yield* Console.error(
            [
              "Multiple supported agent CLIs are installed and this shell is not an interactive terminal.",
              "",
              "Re-run with one of:",
              ...rerunCommands.map((command) => `  ${command}`),
              "",
              ...describeTriageFiles(session),
              "",
              "Or paste the prompt file into any coding agent to run triage by hand.",
            ].join("\n"),
          );
          return;
        }
        const picked = yield* pickAgent(installed);
        if (picked === undefined) {
          yield* Console.log("\nNo agent started.");
          return;
        }
        selected = picked;
      }

      // The agent is launched with a one-line pointer at it: Windows `.cmd`
      // shims run through cmd.exe, which cannot carry the multiline playbook as
      // an argv string, and with no agent installed the same file is the
      // paste-anywhere fallback.
      const { sessionDir, promptFilePath } = session;

      if (selected === undefined) {
        yield* Console.log(
          [
            "No supported agent CLI (claude, codex, agy) was found on this machine.",
            "",
            ...describeTriageFiles(session),
            "",
            "Paste the prompt file into any coding agent to run triage by hand.",
          ].join("\n"),
        );
        return;
      }

      const model = Option.getOrUndefined(flags.model);
      const launchPrompt = buildTriageLaunchPrompt(promptFilePath);
      // The agent starts in the session directory, so a PATH match relative to this one would
      // be searched from there. Windows keeps the bare name for its .cmd shim handling.
      const onPath =
        (yield* HostProcess.Platform) === "win32"
          ? null
          : yield* resolveCommandPath(selected.command);
      const command = onPath === null ? selected.command : NodePath.resolve(onPath);
      const spawnSpec = yield* resolveSpawnCommand(command, [
        ...(model === undefined ? [] : ["--model", model]),
        ...(selected.promptArgs ?? []),
        launchPrompt,
      ]);
      yield* Console.log(`Starting ${selected.label}. It will ask what went wrong.\n`);
      const exitCode = yield* runInteractiveSession({ ...spawnSpec, cwd: sessionDir });
      if (exitCode !== 0) {
        process.exitCode = exitCode;
        yield* Console.log(
          [
            "",
            `${selected.label} exited with code ${String(exitCode)}.`,
            "",
            `${selected.label} keeps its state in ${resolveAgentStateDir(selected)}.`,
            `If that drive is out of space, free some up or set ${selected.stateDirEnv} to a folder on another drive.`,
            "",
            ...describeTriageFiles(session),
            "",
            `To retry, start \`${selected.command}\` yourself with any flags it suggested, or use any coding agent, and give it this prompt:`,
            launchPrompt,
          ].join("\n"),
        );
      }
    }),
  ),
);
