import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NetService from "@supaterm/shared/Net";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import * as Argument from "effect/cli/Argument";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import packageJson from "../package.json" with { type: "json" };
import type { acpMcpBridgeCommand, acpMcpCallCommand } from "./cli/acpMcpBridge.ts";
import type { appCommand } from "./cli/app.ts";
import type { authCommand } from "./cli/auth.ts";
import type { browserCommand } from "./cli/browser.ts";
import type { claudeHistoryCommand } from "./cli/claudeHistory.ts";
import * as CliOutputLive from "./cli/cliOutput.ts";
import { closestCommand } from "./cli/closestCommand.ts";
import type { doctorCommand } from "./cli/doctor.ts";
import type { environmentCommand } from "./cli/environment.ts";
import type { fleetCommand } from "./cli/fleet.ts";
import type { installCommand } from "./cli/install.ts";
import type { mcpCommand } from "./cli/mcp.ts";
import type { pairCommand } from "./cli/pair.ts";
import type { policyCommand } from "./cli/policy.ts";
import type { projectCommand } from "./cli/project.ts";
import type { relayClientCommand } from "./cli/relayClient.ts";
import { reportCliFailure } from "./cli/reportFailure.ts";
import type { serveCommand, startCommand } from "./cli/serverCommand.ts";
import { sharedServerCommandFlags } from "./cli/serverFlags.ts";
import type { serviceCommand } from "./cli/service.ts";
import type { servicePreflightCommand } from "./cli/servicePreflight.ts";
import type { usageCommand } from "./cli/usage.ts";
import type { settingsCommand } from "./cli/settings.ts";
import type { speechWorkerCommand } from "./cli/speechWorker.ts";
import type { sshHelperCommand } from "./cli/sshHelper.ts";
import type { themeCommand } from "./cli/theme.ts";
import type { threadCommand } from "./cli/thread.ts";
import type { traceCommand } from "./cli/trace.ts";
import type { triageCommand } from "./cli/triage.ts";
import type { uninstallCommand } from "./cli/uninstall.ts";
import { statusDescription, upDescription } from "./cli/upHelp.ts";
import type { upCommand, statusCommand } from "./cli/up.ts";
import type { updateCommand } from "./cli/update.ts";
import type { workflowCommand } from "./cli/workflow.ts";
import { isServerRunning } from "./cli/serverStop.ts";
import {
  extendConnectionAttemptTimeout,
  keepOutboundFetchOnHttp1,
  trustSystemCertificates,
} from "./outboundHttp.ts";

export const layerCliRuntime = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
  CliOutputLive.layer,
);

const visibleNames = (commands: ReadonlyArray<Command.Command.Any>) =>
  commands.flatMap((command) => (command.unlisted ? [] : [command.name]));

const makeHelpCommand = (subcommands: ReadonlyArray<Command.Command.Any>) =>
  Command.make("help", {
    path: Argument.String("command").pipe(
      Argument.withDescription("Command to explain, such as `thread start`."),
      Argument.variadic(),
    ),
  }).pipe(
    Command.withDescription("Show help for a command."),
    Command.withHandler(
      Effect.fnUntraced(function* ({ path }) {
        let commands = subcommands;
        const commandPath = ["supaterm"];
        for (const name of path) {
          const command = commands.find(
            (candidate) => candidate.name === name || candidate.alias === name,
          );
          if (command === undefined) {
            const parent = commandPath.join(" ");
            const closest = closestCommand(name, visibleNames(commands));
            return yield* new CliError.UserError({
              cause: name,
              userMessage: [
                `Unknown command \`${parent} ${name}\`.`,
                ...(closest === undefined ? [] : [`Did you mean \`${parent} ${closest}\`?`]),
                `Run \`${parent} --help\` to see what's available.`,
              ].join("\n  "),
            });
          }
          commandPath.push(command.name);
          commands = command.subcommands.flatMap((group) => group.commands);
        }
        return yield* new CliError.ShowHelp({ commandPath, errors: [] });
      }),
    ),
  );

// bin.ts runs the bare service invocation; this keeps flags and help working like other commands.
const serviceLauncherCommand = Command.make("__service-launcher").pipe(
  Command.unlisted,
  // The launcher owns shutdown until its child exits; `runMain` would interrupt that shutdown.
  Command.withHandler(() =>
    Effect.promise(() => import("./cli/serviceLauncher.ts")).pipe(
      Effect.flatMap(({ runServiceLauncherCli }) =>
        Effect.sync(() => void runServiceLauncherCli()),
      ),
    ),
  ),
);

function makeSubcommandStub({
  name,
  alias,
  description,
  shortDescription,
  unlisted,
}: LazySubcommandDescriptor) {
  const command = Command.make(name);
  const base = alias === undefined ? command : command.pipe(Command.withAlias(alias));
  const described =
    description === undefined ? base : base.pipe(Command.withDescription(description));
  const withShort =
    shortDescription === undefined
      ? described
      : described.pipe(Command.withShortDescription(shortDescription));
  return unlisted ? withShort.pipe(Command.unlisted) : withShort;
}

type LoadedCliSubcommand =
  | typeof acpMcpBridgeCommand
  | typeof acpMcpCallCommand
  | typeof startCommand
  | typeof serveCommand
  | typeof appCommand
  | typeof pairCommand
  | typeof authCommand
  | typeof environmentCommand
  | typeof fleetCommand
  | typeof mcpCommand
  | typeof browserCommand
  | typeof projectCommand
  | typeof threadCommand
  | typeof workflowCommand
  | typeof serviceCommand
  | typeof upCommand
  | typeof statusCommand
  | typeof updateCommand
  | typeof installCommand
  | typeof uninstallCommand
  | typeof serviceLauncherCommand
  | typeof claudeHistoryCommand
  | typeof speechWorkerCommand
  | typeof sshHelperCommand
  | typeof servicePreflightCommand
  | typeof themeCommand
  | typeof traceCommand
  | typeof doctorCommand
  | typeof policyCommand
  | typeof triageCommand
  | typeof relayClientCommand
  | typeof usageCommand
  | typeof settingsCommand;

type CliSubcommand =
  | LoadedCliSubcommand
  | ReturnType<typeof makeHelpCommand>
  | ReturnType<typeof makeSubcommandStub>;

interface LazySubcommandDescriptor {
  readonly name: string;
  readonly alias?: string;
  readonly description?: string;
  readonly shortDescription?: string;
  readonly unlisted?: boolean;
  readonly load: () => Promise<LoadedCliSubcommand>;
}

const subcommandEntries: ReadonlyArray<CliSubcommand | LazySubcommandDescriptor> = [
  {
    name: "workflow",
    description: "Start and manage workflow runs.",
    load: () => import("./cli/workflow.ts").then((m) => m.workflowCommand),
  },
  {
    name: "acp-mcp-bridge",
    description: "Bridge Supaterm's MCP endpoint to stdio for ACP agents.",
    unlisted: true,
    load: () => import("./cli/acpMcpBridge.ts").then((m) => m.acpMcpBridgeCommand),
  },
  {
    name: "acp-mcp-call",
    description: "Call one Supaterm MCP tool from an ACP agent terminal.",
    unlisted: true,
    load: () => import("./cli/acpMcpBridge.ts").then((m) => m.acpMcpCallCommand),
  },
  {
    name: "start",
    description: "Start Supaterm here and open the web app. Same as plain `supaterm`.",
    load: () => import("./cli/serverCommand.ts").then((m) => m.startCommand),
  },
  {
    name: "serve",
    description:
      "Start Supaterm in this terminal and print how to connect. Doesn't open a browser.",
    load: () => import("./cli/serverCommand.ts").then((m) => m.serveCommand),
  },
  {
    name: "app",
    description: "Open a folder in the desktop app, or connect the app to another machine.",
    load: () => import("./cli/app.ts").then((m) => m.appCommand),
  },
  {
    name: "pair",
    description: "Connect another device with a QR code, a link, or four words.",
    load: () => import("./cli/pair.ts").then((m) => m.pairCommand),
  },
  {
    name: "fleet",
    description:
      "Group your computers and phones so each can open every Fleet computer, without an account.",
    load: () => import("./cli/fleet.ts").then((m) => m.fleetCommand),
  },
  {
    name: "auth",
    description: "Manage pairing tokens and access tokens.",
    load: () => import("./cli/auth.ts").then((m) => m.authCommand),
  },
  {
    name: "environment",
    alias: "env",
    description: "Name this environment, or link others so agents here can work there.",
    load: () => import("./cli/environment.ts").then((m) => m.environmentCommand),
  },
  {
    name: "mcp",
    description: "Connect other agents to Supaterm over MCP.",
    load: () => import("./cli/mcp.ts").then((m) => m.mcpCommand),
  },
  {
    name: "browser",
    description: "Open pages in Supaterm's browser, or set it up on this machine.",
    load: () => import("./cli/browser.ts").then((m) => m.browserCommand),
  },
  {
    name: "project",
    description: "List, add, rename, and remove projects.",
    load: () => import("./cli/project.ts").then((m) => m.projectCommand),
  },
  {
    name: "thread",
    description: "Start threads, send messages, and read replies.",
    load: () => import("./cli/thread.ts").then((m) => m.threadCommand),
  },
  {
    name: "up",
    shortDescription: "Set up remote access and keep Supaterm running in the background.",
    description: upDescription,
    load: () => import("./cli/up.ts").then((m) => m.upCommand),
  },
  {
    name: "status",
    shortDescription: "Show remote access and background service settings.",
    description: statusDescription,
    load: () => import("./cli/up.ts").then((m) => m.statusCommand),
  },
  {
    name: "service",
    description: "Manage the background service.",
    load: () => import("./cli/service.ts").then((m) => m.serviceCommand),
  },
  {
    name: "update",
    description: "Update Supaterm and its background service.",
    load: () => import("./cli/update.ts").then((m) => m.updateCommand),
  },
  {
    name: "install",
    description: "Install this version as the `supaterm` command.",
    load: () => import("./cli/install.ts").then((m) => m.installCommand),
  },
  {
    name: "uninstall",
    description: "Remove Supaterm from this machine. Keeps your projects and threads.",
    load: () => import("./cli/uninstall.ts").then((m) => m.uninstallCommand),
  },
  serviceLauncherCommand,
  {
    name: "__claude-history",
    unlisted: true,
    load: () => import("./cli/claudeHistory.ts").then((m) => m.claudeHistoryCommand),
  },
  {
    name: "__ssh-helper",
    unlisted: true,
    load: () => import("./cli/sshHelper.ts").then((m) => m.sshHelperCommand),
  },
  {
    name: "__service-preflight",
    unlisted: true,
    load: () => import("./cli/servicePreflight.ts").then((m) => m.servicePreflightCommand),
  },
  {
    name: "theme",
    description: "Show or set this environment's theme.",
    load: () => import("./cli/theme.ts").then((m) => m.themeCommand),
  },
  {
    name: "trace",
    description: "See how the server is performing.",
    load: () => import("./cli/trace.ts").then((m) => m.traceCommand),
  },
  {
    name: "doctor",
    description: "Check Supaterm's data and repair it. Restarts the background service if needed.",
    load: () => import("./cli/doctor.ts").then((m) => m.doctorCommand),
  },
  {
    name: "policy",
    description: "Show and check your organization's policy.",
    load: () => import("./cli/policy.ts").then((m) => m.policyCommand),
  },
  {
    name: "triage",
    description: "Have an agent look into a Supaterm problem and draft an issue.",
    load: () => import("./cli/triage.ts").then((m) => m.triageCommand),
  },
  {
    name: "__speech-worker",
    unlisted: true,
    load: () => import("./cli/speechWorker.ts").then((m) => m.speechWorkerCommand),
  },
  {
    name: "relay-client",
    description: "Use Supaterm in this computer's browser through Encrypted Relay.",
    load: () => import("./cli/relayClient.ts").then((m) => m.relayClientCommand),
  },
  {
    name: "usage",
    description: "Print token usage, cost, and subscription limits as JSON.",
    load: () => import("./cli/usage.ts").then((m) => m.usageCommand),
  },
  {
    name: "settings",
    description: "Read and change server settings.",
    load: () => import("./cli/settings.ts").then((m) => m.settingsCommand),
  },
];

const subcommandGroups = [
  ["Run and connect", ["up", "pair", "fleet", "status", "start", "serve", "app", "relay-client"]],
  ["Projects and automation", ["project", "thread", "workflow", "mcp", "browser"]],
  ["Settings and access", ["settings", "theme", "environment", "auth", "policy"]],
  ["Install and update", ["service", "install", "update", "uninstall"]],
  ["Troubleshoot", ["doctor", "trace", "triage", "usage", "help"]],
] as const;

function groupSubcommands(subcommands: ReadonlyArray<CliSubcommand>) {
  const grouped = new Set<string>(subcommandGroups.flatMap(([, names]) => names));
  return [
    ...subcommands.filter(({ name }) => !grouped.has(name)),
    ...subcommandGroups.map(([group, names]) => ({
      group,
      commands: names.flatMap((name) => subcommands.filter((command) => command.name === name)),
    })),
  ];
}

function isLazyDescriptor(
  entry: CliSubcommand | LazySubcommandDescriptor,
): entry is LazySubcommandDescriptor {
  return "load" in entry;
}

// Loading a subcommand whose name only appears as a flag value costs one module; missing one breaks it.
function subcommandsToLoad(args: ReadonlyArray<string>): "all" | ReadonlySet<string> {
  // The wizard and shell completions walk the whole command tree.
  return args.some((arg) => /^--(?:completions|wizard|no-wizard)(?:=|$)/.test(arg))
    ? "all"
    : new Set(args);
}

const printsZshCompletions = (args: ReadonlyArray<string>) =>
  args[0] === "--completions=zsh" || (args[0] === "--completions" && args[1] === "zsh");

const rootDescription = [
  "Run coding agents on this machine and use them from any device.",
  "",
  "  Server options such as --port work here too. See them with `supaterm start --help`.",
  "  Docs: https://supaterm.com/docs/cli",
].join("\n");

async function buildCli({ args }: { readonly args?: ReadonlyArray<string> } = {}) {
  const selection = args === undefined ? "all" : subcommandsToLoad(args);

  const subcommands: ReadonlyArray<CliSubcommand> = await Promise.all(
    subcommandEntries.map((entry) => {
      if (!isLazyDescriptor(entry)) return entry;
      if (
        selection === "all" ||
        selection.has(entry.name) ||
        (entry.alias !== undefined && selection.has(entry.alias))
      ) {
        return entry.load();
      }
      return makeSubcommandStub(entry);
    }),
  );

  const commands: Array<CliSubcommand> = [...subcommands];
  commands.push(makeHelpCommand(commands));

  return Command.make("supaterm", {
    ...sharedServerCommandFlags,
    // Zsh fills in a command only when it knows the path is a folder. Parsing one as a folder
    // makes it absolute, which would hide mistyped commands. Bash would drop the commands.
    ...(printsZshCompletions(args ?? [])
      ? { cwd: Argument.Directory("path").pipe(Argument.optional) }
      : {}),
  }).pipe(
    Command.withDescription(rootDescription),
    Command.withExamples([
      { command: "supaterm", description: "Start here and open the web app" },
      { command: "supaterm up", description: "Reach this machine from your other devices" },
      { command: "supaterm pair", description: "Connect a device" },
      { command: 'supaterm thread start . "Fix the failing tests"', description: "Start an agent" },
    ]),
    Command.withHandler((flags) =>
      Effect.promise(() => import("./cli/serverCommand.ts")).pipe(
        Effect.flatMap(({ runDefaultServerCommand }) =>
          runDefaultServerCommand(flags, visibleNames(commands)),
        ),
      ),
    ),
    Command.withSubcommands(groupSubcommands(commands)),
    // Scripts read a command's result from stdout. runServerCommand switches this back.
    Command.provideSync(References.LogToStderr, true),
  );
}

export const makeCli = (options?: { readonly args?: ReadonlyArray<string> }) =>
  Effect.promise(() => buildCli(options));

export const runCliWith = (args: ReadonlyArray<string>, options?: { readonly version?: string }) =>
  makeCli({ args }).pipe(
    Effect.flatMap((command) =>
      Command.runWith(command, { version: options?.version ?? packageJson.version })(args),
    ),
  );

export function runCli() {
  extendConnectionAttemptTimeout();
  keepOutboundFetchOnHttp1();
  trustSystemCertificates();
  const args = process.argv.slice(2);
  // A child started over IPC (a service launcher) has no one to answer.
  const interactive =
    Boolean(process.stdin.isTTY && process.stdout.isTTY) && process.send === undefined;
  const maybeOfferInstall = !interactive
    ? Effect.succeed(true)
    : Effect.flatMap(HostProcess.Environment, (env) =>
        env.CI || env.SUDO_USER
          ? Effect.succeed(true)
          : Effect.promise(() => import("./cli/install.ts")).pipe(
              Effect.flatMap(({ confirmCliInstall, inTerminalForeground, offerCliInstall }) =>
                offerCliInstall({
                  args,
                  interactive,
                  foreground: inTerminalForeground,
                  confirm: confirmCliInstall,
                }),
              ),
            ),
      );

  // runMain treats SIGTERM like Ctrl-C and exits 130; a supervisor stopping the server is a clean exit.
  let terminated = false;
  const onSigterm = () => {
    terminated = true;
  };
  process.on("SIGTERM", onSigterm);

  maybeOfferInstall.pipe(
    // The offer handles its own errors; even an unexpected defect must not stop the command.
    Effect.catchDefect(() => Effect.succeed(true)),
    Effect.flatMap((proceed) =>
      proceed
        ? makeCli({ args }).pipe(
            Effect.flatMap((command) => Command.run(command, { version: packageJson.version })),
          )
        : Effect.sync(() => {
            process.exitCode = 130;
          }),
    ),
    Effect.scoped,
    Effect.provide(layerCliRuntime),
    // Logs print to stdout by default, where they would break the JSON.
    Effect.provideService(References.LogToStderr, args.includes("--json")),
    Effect.tapCause((cause) =>
      reportCliFailure(cause).pipe(Effect.provideService(References.LogToStderr, true)),
    ),
    NodeRuntime.runMain({
      disableErrorReporting: true,
      teardown: (exit, onExit) => {
        process.removeListener("SIGTERM", onSigterm);
        if (
          terminated &&
          isServerRunning() &&
          Exit.isFailure(exit) &&
          Cause.hasInterruptsOnly(exit.cause)
        ) {
          return onExit(0);
        }
        return Runtime.defaultTeardown(exit, onExit);
      },
    }),
  );
}
